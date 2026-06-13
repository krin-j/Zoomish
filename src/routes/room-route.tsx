import { createRoute, redirect, useNavigate } from '@tanstack/react-router';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { Camera, CameraOff, LogOut, Mic, MicOff, Send } from 'lucide-react';
import { CSSProperties, useEffect, useRef, useState } from 'react';
import { db } from '@/lib/firebase';
import { sessionId } from '@/lib/session';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { roomActions, roomStore, startHeartbeat, stopHeartbeat } from '@/stores/room-store';
import { rootRoute } from './root-route';

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

type ChatMessage = {
  id: string;
  body: string;
  sentAt: string;
};

type RemoteParticipant = {
  peerId: string;
  stream: MediaStream | null;
};

function RoomPage() {
  const navigate = useNavigate();
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [isMicOn, setIsMicOn] = useState(true);
  const [isCameraOn, setIsCameraOn] = useState(true);
  const [mediaError, setMediaError] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draftMessage, setDraftMessage] = useState('');
  const [remoteParticipants, setRemoteParticipants] = useState<RemoteParticipant[]>([]);

  const peerConnections = useRef<Map<string, RTCPeerConnection>>(new Map());
  const localStreamRef = useRef<MediaStream | null>(null);

  // ── Local media ─────────────────────────────────────────────────────────────
  useEffect(() => {
    let mounted = true;
    async function startMedia() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
        if (!mounted) { stream.getTracks().forEach((t) => t.stop()); return; }
        localStreamRef.current = stream;
        setLocalStream(stream);
      } catch {
        setMediaError('Camera or microphone access is blocked.');
      }
    }
    void startMedia();
    return () => {
      mounted = false;
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
      setLocalStream(null);
    };
  }, []);

  // ── Heartbeat ────────────────────────────────────────────────────────────────
  useEffect(() => {
    startHeartbeat();
    return () => stopHeartbeat();
  }, []);

  // ── Participants → trigger WebRTC offers ─────────────────────────────────────
  useEffect(() => {
    if (!localStream) return;

    const unsubscribe = onSnapshot(
      collection(db, 'rooms', 'current', 'participants'),
      (snapshot) => {
        for (const change of snapshot.docChanges()) {
          const peerId = change.doc.id;
          if (peerId === sessionId) continue;

          if (change.type === 'added') {
            setRemoteParticipants((prev) =>
              prev.some((p) => p.peerId === peerId)
                ? prev
                : [...prev, { peerId, stream: null }],
            );
            // Lexicographically smaller session ID initiates — avoids both sides offering
            if (sessionId < peerId) void createOffer(peerId);
          }

          if (change.type === 'removed') cleanupPeer(peerId);
        }
      },
    );

    return unsubscribe;
  }, [localStream]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Signals → handle offers / answers / ICE ──────────────────────────────────
  useEffect(() => {
    if (!localStream) return;

    const unsubscribe = onSnapshot(
      query(
        collection(db, 'rooms', 'current', 'signals'),
        where('to', '==', sessionId),
      ),
      (snapshot) => {
        for (const change of snapshot.docChanges()) {
          if (change.type !== 'added') continue;
          const { from, type, payload } = change.doc.data() as {
            from: string;
            type: string;
            payload: string;
          };
          void handleSignal(from, type, JSON.parse(payload), change.doc.id);
        }
      },
    );

    return unsubscribe;
  }, [localStream]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Room deletion → redirect everyone out ────────────────────────────────────
  useEffect(() => {
    const unsubscribe = onSnapshot(doc(db, 'rooms', 'current'), (snapshot) => {
      if (!snapshot.exists() && roomStore.state.isInRoom) {
        roomStore.setState(() => ({ isInRoom: false }));
        void navigate({ to: '/' });
      }
    });
    return unsubscribe;
  }, [navigate]);

  // ── Chat messages ─────────────────────────────────────────────────────────────
  useEffect(() => {
    const unsubscribe = onSnapshot(
      query(
        collection(db, 'rooms', 'current', 'messages'),
        orderBy('sentAt', 'asc'),
      ),
      (snapshot) => {
        setMessages(
          snapshot.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              body: data.body as string,
              sentAt: data.sentAt
                ? new Date((data.sentAt as { toDate(): Date }).toDate()).toLocaleTimeString([], {
                    hour: 'numeric',
                    minute: '2-digit',
                  })
                : '',
            };
          }),
        );
      },
    );
    return unsubscribe;
  }, []);

  // ── Cleanup peers on unmount ──────────────────────────────────────────────────
  useEffect(() => {
    return () => {
      peerConnections.current.forEach((pc) => pc.close());
      peerConnections.current.clear();
    };
  }, []);

  // ── WebRTC helpers ────────────────────────────────────────────────────────────

  function getPeerConnection(peerId: string): RTCPeerConnection {
    const existing = peerConnections.current.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });

    localStreamRef.current?.getTracks().forEach((track) => {
      pc.addTrack(track, localStreamRef.current!);
    });

    pc.onicecandidate = ({ candidate }) => {
      if (!candidate) return;
      void addDoc(collection(db, 'rooms', 'current', 'signals'), {
        from: sessionId,
        to: peerId,
        type: 'ice-candidate',
        payload: JSON.stringify(candidate),
        createdAt: serverTimestamp(),
      });
    };

    pc.ontrack = ({ streams }) => {
      const stream = streams[0];
      setRemoteParticipants((prev) =>
        prev.map((p) => (p.peerId === peerId ? { ...p, stream } : p)),
      );
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        cleanupPeer(peerId);
      }
    };

    peerConnections.current.set(peerId, pc);
    return pc;
  }

  async function createOffer(peerId: string) {
    const pc = getPeerConnection(peerId);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await addDoc(collection(db, 'rooms', 'current', 'signals'), {
      from: sessionId,
      to: peerId,
      type: 'offer',
      payload: JSON.stringify(offer),
      createdAt: serverTimestamp(),
    });
  }

  async function handleSignal(
    from: string,
    type: string,
    payload: RTCSessionDescriptionInit | RTCIceCandidateInit,
    signalDocId: string,
  ) {
    await deleteDoc(doc(db, 'rooms', 'current', 'signals', signalDocId));

    if (type === 'offer') {
      const pc = getPeerConnection(from);
      await pc.setRemoteDescription(payload as RTCSessionDescriptionInit);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await addDoc(collection(db, 'rooms', 'current', 'signals'), {
        from: sessionId,
        to: from,
        type: 'answer',
        payload: JSON.stringify(answer),
        createdAt: serverTimestamp(),
      });
    } else if (type === 'answer') {
      const pc = peerConnections.current.get(from);
      if (pc?.signalingState !== 'stable') {
        await pc?.setRemoteDescription(payload as RTCSessionDescriptionInit);
      }
    } else if (type === 'ice-candidate') {
      await peerConnections.current.get(from)?.addIceCandidate(payload as RTCIceCandidateInit);
    }
  }

  function cleanupPeer(peerId: string) {
    peerConnections.current.get(peerId)?.close();
    peerConnections.current.delete(peerId);
    setRemoteParticipants((prev) => prev.filter((p) => p.peerId !== peerId));
  }

  // ── Controls ──────────────────────────────────────────────────────────────────

  async function leaveRoom() {
    peerConnections.current.forEach((pc) => pc.close());
    peerConnections.current.clear();
    await roomActions.leaveRoom();
    void navigate({ to: '/' });
  }

  function toggleMic() {
    const next = !isMicOn;
    localStream?.getAudioTracks().forEach((t) => { t.enabled = next; });
    setIsMicOn(next);
  }

  function toggleCamera() {
    const next = !isCameraOn;
    localStream?.getVideoTracks().forEach((t) => { t.enabled = next; });
    setIsCameraOn(next);
  }

  async function sendMessage(event: { preventDefault(): void }) {
    event.preventDefault();
    const trimmed = draftMessage.trim();
    if (!trimmed) return;
    setDraftMessage('');
    await addDoc(collection(db, 'rooms', 'current', 'messages'), {
      body: trimmed,
      sentAt: serverTimestamp(),
    });
  }

  // ── Render ────────────────────────────────────────────────────────────────────

  const participants = [
    { id: 'local', stream: localStream, isLocal: true },
    ...remoteParticipants.map((p) => ({ id: p.peerId, stream: p.stream, isLocal: false })),
  ];

  const gridColumns = getGridColumns(participants.length);

  return (
    <section
      className="grid h-screen min-h-[620px] gap-4 bg-slate-950 p-4 text-slate-50 lg:grid-cols-[minmax(0,1fr)_360px]"
      aria-labelledby="room-title"
    >
      <div className="grid min-w-0 grid-rows-[auto_minmax(0,1fr)] gap-4">
        <header className="flex items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase text-teal-300">Call room</p>
            <h1 className="text-2xl font-semibold tracking-tight" id="room-title">
              Main room
            </h1>
          </div>
          <Button variant="destructive" onClick={() => void leaveRoom()} type="button">
            <LogOut aria-hidden="true" className="size-4" />
            Leave
          </Button>
        </header>

        <div
          className="grid min-h-0 auto-rows-fr gap-3 [grid-template-columns:repeat(var(--grid-columns),minmax(0,1fr))] max-lg:[grid-template-columns:repeat(var(--mobile-grid-columns),minmax(0,1fr))] max-sm:grid-cols-1"
          style={
            {
              '--grid-columns': gridColumns,
              '--mobile-grid-columns': Math.min(gridColumns, 2),
            } as CSSProperties
          }
        >
          {participants.map((participant) => (
            <ParticipantTile
              key={participant.id}
              isCameraOn={participant.isLocal ? isCameraOn : true}
              isMicOn={participant.isLocal ? isMicOn : true}
              isLocal={participant.isLocal}
              mediaError={participant.isLocal ? mediaError : ''}
              onToggleCamera={participant.isLocal ? toggleCamera : undefined}
              onToggleMic={participant.isLocal ? toggleMic : undefined}
              stream={participant.stream}
            />
          ))}
        </div>
      </div>

      <aside
        className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-lg border border-white/10 bg-slate-900/85 shadow-2xl shadow-black/25"
        aria-label="Room chat"
      >
        <header className="border-b border-white/10 p-4">
          <h2 className="text-lg font-semibold">Chat</h2>
        </header>

        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-4">
          {messages.length ? (
            messages.map((message) => (
              <article
                className="rounded-lg border border-white/10 bg-white/[0.06] p-3"
                key={message.id}
              >
                <p className="text-sm leading-6 text-slate-100">{message.body}</p>
                <p className="mt-1 text-right text-xs text-slate-400">{message.sentAt}</p>
              </article>
            ))
          ) : (
            <p className="text-sm font-medium text-slate-400">No messages yet.</p>
          )}
        </div>

        <form
          className="grid gap-3 border-t border-white/10 p-3"
          onSubmit={(e) => void sendMessage(e)}
        >
          <Textarea
            aria-label="Message"
            className="min-h-20 border-white/10 bg-slate-950/70 text-slate-50 placeholder:text-slate-500"
            onChange={(e) => setDraftMessage(e.target.value)}
            placeholder="Message"
            value={draftMessage}
          />
          <Button className="justify-self-end" type="submit">
            <Send aria-hidden="true" className="size-4" />
            Send
          </Button>
        </form>
      </aside>
    </section>
  );
}

// ── ParticipantTile ─────────────────────────────────────────────────────────────

type ParticipantTileProps = {
  isCameraOn: boolean;
  isMicOn: boolean;
  isLocal: boolean;
  mediaError: string;
  onToggleCamera?: () => void;
  onToggleMic?: () => void;
  stream: MediaStream | null;
};

function ParticipantTile({
  isCameraOn,
  isMicOn,
  isLocal,
  mediaError,
  onToggleCamera,
  onToggleMic,
  stream,
}: ParticipantTileProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!videoRef.current) return;
    videoRef.current.srcObject = stream;
  }, [stream]);

  return (
    <section
      className="relative min-h-0 overflow-hidden rounded-lg border border-white/10 bg-slate-900 shadow-2xl shadow-black/25"
      aria-label={isLocal ? 'Your video' : 'Remote video'}
    >
      {stream && isCameraOn ? (
        <video
          autoPlay
          className={`h-full w-full object-cover ${isLocal ? 'scale-x-[-1]' : ''}`}
          muted={isLocal}
          playsInline
          ref={videoRef}
        />
      ) : (
        <div className="grid h-full min-h-56 place-items-center p-6 text-center">
          <div className="grid gap-3 justify-items-center">
            <span className="grid size-24 place-items-center rounded-full border border-teal-300/30 bg-teal-400/20 text-lg font-bold text-teal-100">
              {isLocal ? 'You' : '···'}
            </span>
            <p className="font-medium text-slate-300">
              {isLocal ? (mediaError || 'Camera off') : 'Connecting…'}
            </p>
          </div>
        </div>
      )}

      {isLocal && (
        <div className="absolute inset-x-0 bottom-0 flex justify-end gap-2 bg-gradient-to-t from-black/80 via-black/35 to-transparent p-4">
          <Button
            aria-label={isMicOn ? 'Mute microphone' : 'Unmute microphone'}
            onClick={onToggleMic}
            size="sm"
            type="button"
            variant="secondary"
          >
            {isMicOn ? <Mic aria-hidden="true" className="size-4" /> : <MicOff aria-hidden="true" className="size-4" />}
            {isMicOn ? 'Mute' : 'Unmute'}
          </Button>
          <Button
            aria-label={isCameraOn ? 'Turn camera off' : 'Turn camera on'}
            onClick={onToggleCamera}
            size="sm"
            type="button"
            variant="secondary"
          >
            {isCameraOn ? <CameraOff aria-hidden="true" className="size-4" /> : <Camera aria-hidden="true" className="size-4" />}
            {isCameraOn ? 'Camera off' : 'Camera on'}
          </Button>
        </div>
      )}
    </section>
  );
}

function getGridColumns(count: number) {
  if (count <= 3) return count;
  return Math.ceil(Math.sqrt(count));
}

export const roomRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/room',
  beforeLoad: () => {
    if (!roomStore.state.isInRoom) {
      throw redirect({ to: '/' });
    }
  },
  component: RoomPage,
});
