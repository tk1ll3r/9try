/**
 * A service whose code downloads on its first call instead of with the signed-in app. Every member must be an
 * async method: a call waits for the code, then runs on the real service.
 */
const unforwarded = new Set(["then", "catch", "finally", "dispose", "toJSON", "constructor", "$$typeof"]);

export function lazyService<Service extends object>(load: () => Promise<Service>): Service {
  let ready: Promise<Service> | undefined;
  return new Proxy({} as Service, {
    // Names that ask what the object is rather than call it: a promise asks for `then`, the session for `dispose`.
    get: (_, key) => typeof key === "symbol" || unforwarded.has(key) ? undefined : (...args: unknown[]) => (ready ??= load()).then(service => {
      const member = (service as Record<PropertyKey, unknown>)[key];
      if (typeof member !== "function") throw new Error(`${String(key)} is not a method`);
      return member.apply(service, args);
    }),
  });
}
