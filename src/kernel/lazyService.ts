/**
 * A service whose code downloads on its first call instead of with the signed-in app. Every member must be an
 * async method: a call waits for the code, then runs on the real service.
 */
export function lazyService<Service extends object>(load: () => Promise<Service>): Service {
  let ready: Promise<Service> | undefined;
  return new Proxy({} as Service, {
    get: (_, key) => (...args: unknown[]) => (ready ??= load()).then(service => {
      const member = (service as Record<PropertyKey, unknown>)[key];
      if (typeof member !== "function") throw new Error(`${String(key)} is not a method`);
      return member.apply(service, args);
    }),
  });
}
