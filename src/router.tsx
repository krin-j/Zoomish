import {
  Outlet,
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
  useNavigate,
} from '@tanstack/react-router';
import { useStore } from '@tanstack/react-store';
import { Camera, CameraOff, LogOut, Mic, MicOff, Send } from 'lucide-react';
import { CSSProperties, FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { authActions, authStore } from './stores/auth-store';

const rootRoute = createRootRoute({
  component: AppLayout,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => {
    if (authStore.state.isUnlocked) {
      throw redirect({ to: '/room' });
    }
  },
  component: PasswordPage,
});

const roomRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/room',
  beforeLoad: () => {
    if (!authStore.state.isUnlocked || !authStore.state.username) {
      throw redirect({ to: '/' });
    }
  },
  component: RoomPage,
});

const routeTree = rootRoute.addChildren([indexRoute, roomRoute]);

export const router = createRouter({
  routeTree,
  history: createHashHistory(),
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

function AppLayout() {
  return (
    <main className="min-h-screen bg-slate-950 text-slate-50">
      <Outlet />
    </main>
  );
}

function PasswordPage() {
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const configuredPassword = import.meta.env.VITE_ROOM_PASSWORD;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');

    if (!configuredPassword) {
      setError('Room password is not configured yet.');
      return;
    }

    if (password !== configuredPassword) {
      setError('That password does not match.');
      return;
    }

    const trimmedUsername = username.trim();

    if (!trimmedUsername) {
      setError('Choose a username before joining.');
      return;
    }

    const usernameWasReserved = authActions.unlock(trimmedUsername);

    if (!usernameWasReserved) {
      setError('That username is already in the room.');
      return;
    }

    void navigate({ to: '/room' });
  }

  return (
    <section
      className="grid min-h-screen place-items-center bg-[radial-gradient(circle_at_top_left,#124e52_0,#0f172a_34%,#020617_78%)] p-5"
      aria-labelledby="login-title"
    >
      <form
        className="grid w-full max-w-md gap-6 rounded-lg border border-white/10 bg-white/95 p-7 text-slate-950 shadow-2xl shadow-black/35 backdrop-blur"
        onSubmit={handleSubmit}
      >
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase text-teal-700">Private room</p>
          <h1 className="text-3xl font-semibold tracking-tight" id="login-title">
            Enter the room
          </h1>
          <p className="text-sm text-slate-600">
            Pick a visible name and use the shared room password.
          </p>
        </div>

        <label className="grid gap-2 text-sm font-medium">
          <span>Username</span>
          <Input
            autoComplete="nickname"
            autoFocus
            maxLength={32}
            onChange={(event) => setUsername(event.target.value)}
            type="text"
            value={username}
          />
        </label>

        <label className="grid gap-2 text-sm font-medium">
          <span>Password</span>
          <Input
            autoComplete="current-password"
            onChange={(event) => setPassword(event.target.value)}
            type="password"
            value={password}
          />
        </label>

        {error ? (
          <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
            {error}
          </p>
        ) : null}

        <Button className="h-11 text-base" type="submit">
          Continue
        </Button>
      </form>
    </section>
  );
}

type ChatMessage = {
  id: string;
  author: string;
  body: string;
  sentAt: string;
};

function RoomPage() {
  const username = useStore(authStore, (state) => state.username);
  const navigate = useNavigate();
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [isMicOn, setIsMicOn] = useState(true);
  const [isCameraOn, setIsCameraOn] = useState(true);
  const [mediaError, setMediaError] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draftMessage, setDraftMessage] = useState('');

  useEffect(() => {
    let mounted = true;

    async function startMedia() {
      try {
        const mediaStream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: true,
        });

        if (!mounted) {
          mediaStream.getTracks().forEach((track) => track.stop());
          return;
        }

        setStream(mediaStream);
      } catch {
        setMediaError('Camera or microphone access is blocked.');
      }
    }

    void startMedia();

    return () => {
      mounted = false;
      setStream((currentStream) => {
        currentStream?.getTracks().forEach((track) => track.stop());
        return null;
      });
    };
  }, []);

  const participants = useMemo(
    () => [
      {
        id: 'local',
        name: username || 'You',
        stream,
        isCameraOn,
        isMicOn,
      },
    ],
    [isCameraOn, isMicOn, stream, username],
  );

  const gridColumns = getGridColumns(participants.length);

  function leaveRoom() {
    authActions.lock();
    void navigate({ to: '/' });
  }

  function toggleMic() {
    const nextMicState = !isMicOn;
    stream?.getAudioTracks().forEach((track) => {
      track.enabled = nextMicState;
    });
    setIsMicOn(nextMicState);
  }

  function toggleCamera() {
    const nextCameraState = !isCameraOn;
    stream?.getVideoTracks().forEach((track) => {
      track.enabled = nextCameraState;
    });
    setIsCameraOn(nextCameraState);
  }

  function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const trimmedMessage = draftMessage.trim();

    if (!trimmedMessage) {
      return;
    }

    setMessages((currentMessages) => [
      ...currentMessages,
      {
        id: crypto.randomUUID(),
        author: username,
        body: trimmedMessage,
        sentAt: new Date().toLocaleTimeString([], {
          hour: 'numeric',
          minute: '2-digit',
        }),
      },
    ]);
    setDraftMessage('');
  }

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
          <Button variant="destructive" onClick={leaveRoom} type="button">
            <LogOut aria-hidden="true" className="size-4" />
            Leave
          </Button>
        </header>

        <div
          className="grid min-h-0 auto-rows-fr gap-3 grid-cols-[repeat(var(--grid-columns),minmax(0,1fr))] max-lg:grid-cols-[repeat(var(--mobile-grid-columns),minmax(0,1fr))] max-sm:grid-cols-1"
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
              mediaError={mediaError}
              name={participant.name}
              onToggleCamera={toggleCamera}
              onToggleMic={toggleMic}
              stream={participant.stream}
              isCameraOn={participant.isCameraOn}
              isMicOn={participant.isMicOn}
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
                <div className="flex items-center justify-between gap-3 text-xs text-slate-400">
                  <strong>{message.author}</strong>
                  <span>{message.sentAt}</span>
                </div>
                <p className="mt-2 text-sm leading-6 text-slate-100">{message.body}</p>
              </article>
            ))
          ) : (
            <p className="text-sm font-medium text-slate-400">No messages yet.</p>
          )}
        </div>

        <form className="grid gap-3 border-t border-white/10 p-3" onSubmit={sendMessage}>
          <Textarea
            aria-label="Message"
            className="min-h-20 border-white/10 bg-slate-950/70 text-slate-50 placeholder:text-slate-500"
            onChange={(event) => setDraftMessage(event.target.value)}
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

type ParticipantTileProps = {
  isCameraOn: boolean;
  isMicOn: boolean;
  mediaError: string;
  name: string;
  onToggleCamera: () => void;
  onToggleMic: () => void;
  stream: MediaStream | null;
};

function ParticipantTile({
  isCameraOn,
  isMicOn,
  mediaError,
  name,
  onToggleCamera,
  onToggleMic,
  stream,
}: ParticipantTileProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!videoRef.current) {
      return;
    }

    videoRef.current.srcObject = stream;
  }, [stream]);

  return (
    <section
      className="relative min-h-0 overflow-hidden rounded-lg border border-white/10 bg-slate-900 shadow-2xl shadow-black/25"
      aria-label={`${name} video`}
    >
      {stream && isCameraOn ? (
        <video
          autoPlay
          className="h-full w-full scale-x-[-1] object-cover"
          muted
          playsInline
          ref={videoRef}
        />
      ) : (
        <div className="grid h-full min-h-56 place-items-center p-6 text-center">
          <div className="grid gap-3 justify-items-center">
            <span className="grid size-24 place-items-center rounded-full border border-teal-300/30 bg-teal-400/20 text-3xl font-bold text-teal-100">
              {getInitials(name)}
            </span>
            <p className="font-medium text-slate-300">{mediaError || 'Camera off'}</p>
          </div>
        </div>
      )}

      <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 bg-gradient-to-t from-black/80 via-black/35 to-transparent p-4 max-sm:flex-col max-sm:items-stretch">
        <span className="min-w-0 truncate font-semibold text-white">{name}</span>
        <div className="flex flex-wrap justify-end gap-2 max-sm:justify-start">
          <Button
            aria-label={isMicOn ? 'Mute microphone' : 'Unmute microphone'}
            onClick={onToggleMic}
            size="sm"
            type="button"
            variant="secondary"
          >
            {isMicOn ? (
              <Mic aria-hidden="true" className="size-4" />
            ) : (
              <MicOff aria-hidden="true" className="size-4" />
            )}
            {isMicOn ? 'Mute' : 'Unmute'}
          </Button>
          <Button
            aria-label={isCameraOn ? 'Turn camera off' : 'Turn camera on'}
            onClick={onToggleCamera}
            size="sm"
            type="button"
            variant="secondary"
          >
            {isCameraOn ? (
              <CameraOff aria-hidden="true" className="size-4" />
            ) : (
              <Camera aria-hidden="true" className="size-4" />
            )}
            {isCameraOn ? 'Camera off' : 'Camera on'}
          </Button>
        </div>
      </div>
    </section>
  );
}

function getGridColumns(participantCount: number) {
  if (participantCount <= 3) {
    return participantCount;
  }

  return Math.ceil(Math.sqrt(participantCount));
}

function getInitials(name: string) {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');
}
