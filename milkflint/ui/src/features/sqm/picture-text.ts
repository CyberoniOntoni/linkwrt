// The words of Smart Queue's picture (picture.tsx).
import { formatBitrate } from '@/lib/format';
import type { SqmForm } from './model';

export type Queue = Pick<SqmForm, 'enabled' | 'downloadMbit' | 'uploadMbit'>;

export const mbit = (v: string): string => (Number(v) > 0 ? formatBitrate(Number(v) * 1e6) : 'No limit');

export function queueText(now: Queue, next: Queue, after: boolean): string {
  const q = after ? next : now;
  if (q.enabled)
    return after && now.enabled
      ? `Smart Queue keeps the line just under full at ${mbit(next.downloadMbit)} down and ${mbit(next.uploadMbit)} up, so small packets never wait long.`
      : 'With Smart Queue, a big download can fill the line and small packets still get through at once.';
  return 'Without Smart Queue, a big download fills the line and everything else waits behind it. That is what makes games lag and calls stutter.';
}
