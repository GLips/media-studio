// host-placeholder.ts: what every `@host/…` import is when Node loads a video (tsx-test-hooks.ts). A host's files
// resolve only in its bundle (host-module-resolution.ts), and Node reads a video for what it states (its timeline,
// format, sounds), never drawing a host component. So each import is this one inert value: any property, call or
// `new` of it gives it back, and it reads as '' in a string.

/** A host import as Node sees it: called, constructed or read, it gives itself back. */
export type HostPlaceholder = (() => HostPlaceholder) & (new () => HostPlaceholder) & { readonly [key: string]: HostPlaceholder };

/** `key` of the placeholder: itself, but a string's primitive and no `then`. */
function readHostPlaceholder(key: string | symbol): HostPlaceholder | (() => string) | undefined {
  if (key === Symbol.toPrimitive) return () => '';
  // `then` stays undefined: a thenable would hang whatever awaits it.
  if (key === 'then') return undefined;
  return hostPlaceholder;
}

// SAFETY: the target is only what the proxy wraps: a function, so calls and `new` reach the handler, which answers
// every get, call and construct as HostPlaceholder says (but a primitive and `then`, which no host import is read for).
const hostPlaceholderTarget = function hostPlaceholder() {} as HostPlaceholder;

export const hostPlaceholder: HostPlaceholder = new Proxy(hostPlaceholderTarget, {
  get: (_, key) => readHostPlaceholder(key),
  apply: () => hostPlaceholder,
  construct: () => hostPlaceholder,
});
