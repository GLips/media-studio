/** A source owns one property of a camera or named painted node. */
export type PaintChannel = 'place' | 'deform' | 'camera';
export type PaintChannelWriter = { readonly channel: PaintChannel; readonly target: string; readonly origin: string };

/** Two sources bound to one property would give it two poses at the same exposure. */
export function paintChannelConflicts(writers: readonly PaintChannelWriter[]): string[] {
  const owners = new Map<string, string>(), errors: string[] = [];
  for (const {channel, target, origin} of writers) {
    const key = channel + ' ' + target;
    const first = owners.get(key);
    if (first !== undefined) errors.push(`${origin} writes ${channel} on ${target}, already bound by ${first}`);
    else owners.set(key, origin);
  }
  return errors;
}
