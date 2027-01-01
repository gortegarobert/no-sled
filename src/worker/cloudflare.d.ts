// The one class this project uses from the Workers runtime. The full types clash with the DOM ones.
declare module 'cloudflare:workers' {
  export class DurableObject {
    constructor(ctx: unknown, env: unknown);
    fetch?(request: Request): Promise<Response>;
    alarm?(): Promise<void>;
  }
}
