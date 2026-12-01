// host-placeholder.ts: what every `@host/…` import is when Node loads a video (tsx-test-hooks.ts). A host's files
// resolve only in its bundle (host-module-resolution.ts), and Node reads a video for what it states (its timeline,
// format, sounds), never drawing a host component. So each import is this one inert value: any property, call or
// `new` of it gives it back, and it reads as '' in a string.

const hostPlaceholderTarget = function hostPlaceholder() {};

function readHostPlaceholder(key: string | symbol): unknown {
  if (key === Symbol.toPrimitive) return () => '';
  // `then` stays undefined: a thenable would hang whatever awaits it.
  if (key === 'then') return undefined;
  return hostPlaceholder;
}

export const hostPlaceholder: object = new Proxy(hostPlaceholderTarget, {
  get: (_, key) => readHostPlaceholder(key),
  apply: () => hostPlaceholder,
  construct: () => hostPlaceholder,
});
