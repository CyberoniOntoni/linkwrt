export interface Reading {
  /** the access point, or the generation of a modem: another one starts ten new readings */
  peer: string;
  dbm: number;
  /** seconds since the router started, and how old the sample was when it answered */
  time?: number;
  age?: number;
  generation?: string;
  sinr?: number | null | undefined;
}

export interface Place {
  history: (number | undefined)[];
  reading?: Reading;
  count?: number;
  at?: number;
  start?: number;
  expires?: number;
  left?: number;
  average?: number;
  best?: number | undefined;
  result?: 'best' | 'close' | 'weaker';
}

export function place(previous: Place, reading: Reading | undefined, now = (previous.at ?? -1) + 1): Place {
  // 3G and 2G measure something else, so only 4G counts.
  const other = reading?.generation !== undefined && reading.generation !== '4G';
  const elapsed = Math.min(60, Math.floor(now) - Math.floor(previous.at ?? now - 1));
  const history = [...previous.history, ...Array<undefined>(elapsed).fill(undefined)].slice(-60);
  const { best } = previous;
  if (reading === undefined) return { history, best, at: now };

  const age = reading.age ?? 0;
  const expires = now + 3 - age;
  const same = reading.time !== undefined && reading.time === previous.reading?.time;
  if (same) {
    if (now >= (previous.expires ?? expires)) return { history, best, at: now };
    const left = Math.max(0, Math.ceil(10 - (now - (previous.start ?? now))));
    return { ...previous, history, at: now, left };
  }
  if (other) return { history, reading, best, at: now, expires };
  const slot = history.length - 1 - age;
  if (slot >= 0) history[slot] = reading.dbm;
  const continuous = reading.peer === previous.reading?.peer && now - age < (previous.expires ?? now);
  const count = continuous ? Math.min(10, (previous.count ?? 0) + 1) : 1;
  const start = continuous ? (previous.start ?? now) : now - age;
  const left = Math.max(0, Math.ceil(10 - (now - start)));
  const next = { history, reading, count, best, at: now, start, expires, left };
  // An answer can take longer than a second, so a few seconds may have none.
  const recent = history.slice(-10).filter((v) => v !== undefined);
  if (count < 10 || recent.length < 6) return next;

  const mean = (values: number[]): number => values.reduce((n, v) => n + v, 0) / values.length;
  const average = Math.round(mean(recent));
  // While the router is carried around, one half of the readings is stronger than the other.
  if (Math.abs(mean(recent.slice(0, -3)) - mean(recent.slice(-3))) > 3) return { ...next, average };
  if (best === undefined || average >= best) return { ...next, average, best: average, result: 'best' };
  return { ...next, average, result: best - average > 2 ? 'weaker' : 'close' };
}
