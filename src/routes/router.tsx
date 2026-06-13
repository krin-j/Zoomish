import { createHashHistory, createRouter } from '@tanstack/react-router';
import { indexRoute } from './index-route';
import { roomRoute } from './room-route';
import { rootRoute } from './root-route';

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
