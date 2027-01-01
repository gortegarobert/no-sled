import { createApp, type Env } from './app.ts';
const app = createApp({ fetch: (input, init) => fetch(input, init), now: () => Date.now() });
export default { fetch: (request: Request, env: Env) => app(request, env) };
