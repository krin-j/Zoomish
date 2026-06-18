import { createRoute, redirect, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { roomActions, roomStore } from '@/stores/room-store';
import { rootRoute } from './root-route';

type Mode = 'landing' | 'create' | 'join';

function LandingPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>('landing');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  function resetTo(next: Mode) {
    setMode(next);
    setPassword('');
    setError('');
  }

  async function handleCreate(event: { preventDefault(): void }) {
    event.preventDefault();
    setError('');
    const trimmed = password.trim();
    if (!trimmed) {
      setError('Enter a password for the room.');
      return;
    }
    setPending(true);
    const result = await roomActions.createRoom(trimmed);
    if (!result.success) {
      setError(result.error);
      setPending(false);
      return;
    }
    void navigate({ to: '/room' });
  }

  async function handleJoin(event: { preventDefault(): void }) {
    event.preventDefault();
    setError('');
    const trimmed = password.trim();
    if (!trimmed) {
      setError('Enter the room password.');
      return;
    }
    setPending(true);
    const result = await roomActions.joinRoom(trimmed);
    if (!result.success) {
      setError(result.error);
      setPending(false);
      return;
    }
    void navigate({ to: '/room' });
  }

  if (mode === 'landing') {
    return (
      <section
        className="grid min-h-screen place-items-center bg-[radial-gradient(circle_at_top_left,#124e52_0,#0f172a_34%,#020617_78%)] p-5"
        aria-labelledby="landing-title"
      >
        <div className="grid w-full max-w-sm gap-10 text-center">
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-widest text-teal-400">
              Private room
            </p>
            <h1 className="text-4xl font-semibold tracking-tight text-white" id="landing-title">
              Chat Room
            </h1>
          </div>
          <div className="grid gap-3">
            <Button className="h-12 text-base" onClick={() => resetTo('create')} type="button">
              Create Room
            </Button>
            <Button
              className="h-12 text-base"
              onClick={() => resetTo('join')}
              type="button"
              variant="secondary"
            >
              Join Room
            </Button>
          </div>
        </div>
      </section>
    );
  }

  const isCreate = mode === 'create';

  return (
    <section
      className="grid min-h-screen place-items-center bg-[radial-gradient(circle_at_top_left,#124e52_0,#0f172a_34%,#020617_78%)] p-5"
      aria-labelledby="form-title"
    >
      <form
        className="grid w-full max-w-md gap-6 rounded-lg border border-white/10 bg-white/95 p-7 text-slate-950 shadow-2xl shadow-black/35 backdrop-blur"
        onSubmit={(e) => void (isCreate ? handleCreate(e) : handleJoin(e))}
      >
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase text-teal-700">Private room</p>
          <h1 className="text-3xl font-semibold tracking-tight" id="form-title">
            {isCreate ? 'Create a room' : 'Join a room'}
          </h1>
          <p className="text-sm text-slate-600">
            {isCreate
              ? 'Set a password. Share it with anyone you want to invite.'
              : 'Enter the room password to join.'}
          </p>
        </div>

        <label className="grid gap-2 text-sm font-medium">
          <span>Password</span>
          <Input
            autoComplete={isCreate ? 'new-password' : 'current-password'}
            autoFocus
            disabled={pending}
            onChange={(e) => setPassword(e.target.value)}
            type="password"
            value={password}
          />
        </label>

        {error ? (
          <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
            {error}
          </p>
        ) : null}

        <div className="flex gap-3">
          <Button
            className="flex-1 border-slate-300 text-slate-950 hover:bg-slate-100"
            disabled={pending}
            onClick={() => resetTo('landing')}
            type="button"
            variant="outline"
          >
            Back
          </Button>
          <Button className="h-11 flex-1 text-base" disabled={pending} type="submit">
            {pending ? 'Please wait…' : isCreate ? 'Create' : 'Join'}
          </Button>
        </div>
      </form>
    </section>
  );
}

export const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => {
    if (roomStore.state.isInRoom) {
      throw redirect({ to: '/room' });
    }
  },
  component: LandingPage,
});
