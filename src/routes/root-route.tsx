import { Outlet, createRootRoute } from '@tanstack/react-router';

function AppLayout() {
  return (
    <main className="min-h-screen bg-slate-950 text-slate-50">
      <Outlet />
    </main>
  );
}

export const rootRoute = createRootRoute({
  component: AppLayout,
});
