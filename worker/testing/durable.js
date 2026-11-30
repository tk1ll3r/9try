import { DatabaseSync } from "node:sqlite";

// A Durable Object namespace for tests: each named instance is the real class over an in-memory
// SQLite database, so the guard's and the log's SQL runs as written.

function sqlOver(db) {
  return {
    exec(query, ...params) {
      const statement = db.prepare(query);
      const reads = /^\s*(select|pragma)/i.test(query) || /\breturning\b/i.test(query);
      const rows = reads ? statement.all(...params) : (statement.run(...params), []);
      return { toArray: () => rows.map(row => ({ ...row })) };
    },
  };
}

export function namespace(Class, env = {}) {
  const instances = new Map();
  return {
    idFromName: name => name,
    get(id) {
      if (!instances.has(id)) instances.set(id, new Class({ storage: { sql: sqlOver(new DatabaseSync(":memory:")) } }, env));
      return { fetch: (url, init) => instances.get(id).fetch(new Request(url, init)) };
    },
  };
}

/** A stand-in for the Worker's execution context that lets a test wait for background work. */
export function execution() {
  const pending = [];
  return { waitUntil: promise => { pending.push(promise); }, settle: () => Promise.allSettled(pending.splice(0)) };
}
