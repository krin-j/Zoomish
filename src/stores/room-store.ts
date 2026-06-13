import { Store } from '@tanstack/react-store';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { sessionId } from '@/lib/session';

type RoomStoreState = {
  isInRoom: boolean;
};

export const roomStore = new Store<RoomStoreState>({ isInRoom: false });

const roomDoc = () => doc(db, 'rooms', 'current');
const participantsCol = () => collection(db, 'rooms', 'current', 'participants');
const participantDoc = (sid: string) => doc(db, 'rooms', 'current', 'participants', sid);

// Participants that haven't sent a heartbeat in 60 s are considered gone.
const STALE_MS = 60_000;

async function purgeStaleParticipants(): Promise<number> {
  const snap = await getDocs(participantsCol());
  const now = Date.now();
  const batch = writeBatch(db);
  let purged = 0;

  for (const d of snap.docs) {
    const lastSeen: number = d.data().lastSeen?.toMillis?.() ?? 0;
    if (now - lastSeen > STALE_MS) {
      batch.delete(d.ref);
      purged++;
    }
  }

  if (purged > 0) {
    await batch.commit();
    if (snap.docs.length - purged === 0) {
      await deleteDoc(roomDoc());
    }
  }

  return snap.docs.length - purged;
}

export const roomActions = {
  async createRoom(password: string): Promise<{ success: true } | { success: false; error: string }> {
    const active = await purgeStaleParticipants();
    const existing = await getDoc(roomDoc());

    if (existing.exists() && active > 0) {
      return { success: false, error: 'A room already exists. Join it instead.' };
    }

    await setDoc(roomDoc(), { password, createdAt: serverTimestamp() });
    await setDoc(participantDoc(sessionId), {
      joinedAt: serverTimestamp(),
      lastSeen: serverTimestamp(),
    });

    roomStore.setState(() => ({ isInRoom: true }));
    return { success: true };
  },

  async joinRoom(password: string): Promise<{ success: true } | { success: false; error: string }> {
    await purgeStaleParticipants();
    const snap = await getDoc(roomDoc());

    if (!snap.exists()) {
      return { success: false, error: 'No room exists yet. Create one instead.' };
    }

    if (snap.data().password !== password) {
      return { success: false, error: 'Incorrect password.' };
    }

    await setDoc(participantDoc(sessionId), {
      joinedAt: serverTimestamp(),
      lastSeen: serverTimestamp(),
    });

    roomStore.setState(() => ({ isInRoom: true }));
    return { success: true };
  },

  async leaveRoom(): Promise<void> {
    await deleteDoc(participantDoc(sessionId));
    const remaining = await getDocs(participantsCol());
    if (remaining.empty) {
      await deleteDoc(roomDoc());
    }
    roomStore.setState(() => ({ isInRoom: false }));
  },
};

// ── Heartbeat ─────────────────────────────────────────────────────────────────

let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

export function startHeartbeat() {
  if (heartbeatTimer) return;
  heartbeatTimer = setInterval(() => {
    if (!roomStore.state.isInRoom) return;
    setDoc(participantDoc(sessionId), { lastSeen: serverTimestamp() }, { merge: true }).catch(
      () => {},
    );
  }, 20_000);
}

export function stopHeartbeat() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}
