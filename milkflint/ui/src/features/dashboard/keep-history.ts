// The points of Home's charts while another page is open. The counters of the
// router go on, so the first sample after it says how much went by in between:
// the average of that time takes the place of the points that nobody took.
import type { Sample } from './use-dashboard';

/** `now` after `before`, in at most `most` points, `step` seconds apart. */
export function continued(before: readonly Sample[], now: Sample, step: number, most: number): Sample[] {
  const last = before[before.length - 1];
  if (last === undefined) return [now];
  const away = now.t - last.t;
  // nothing of it is on the chart any more, or the clock was set back
  if (away < 0 || away >= step * most) return [now];
  const missed = Math.max(0, Math.round(away / step) - 1);
  // the devices and the memory have no average: they stay as they were until the new sample
  const between = Array.from({ length: missed }, (_, i): Sample => ({
    ...now,
    t: last.t + ((i + 1) * away) / (missed + 1),
    memory: last.memory,
    devices: last.devices,
  }));
  return [...before, ...between, now].slice(-most);
}
