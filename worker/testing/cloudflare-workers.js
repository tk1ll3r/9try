// Stand-in for the `cloudflare:workers` module when the Worker's code runs under Vitest.
export class DurableObject {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }
}
