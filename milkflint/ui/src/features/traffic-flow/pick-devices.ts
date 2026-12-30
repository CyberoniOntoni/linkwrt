/** The busiest devices, and at least one of each band: a circle without a line looks empty. */
export function pickDevices<T>(devices: readonly T[], bandOf: (d: T) => string, most: number): T[] {
  const first = new Map<string, T>();
  for (const d of devices) if (!first.has(bandOf(d))) first.set(bandOf(d), d);
  const must = new Set(first.values());
  let room = Math.max(0, most - must.size);
  return devices.filter((d) => must.has(d) || room-- > 0);
}
