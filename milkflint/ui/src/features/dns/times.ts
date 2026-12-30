// How long the DNS servers take to answer, as the quality probe measures it (Network Quality).
import { usePoll } from '@/hooks/use-poll';
import { getNewest } from '../network-quality/newest';

/** The newest times in ms, the main server first; none while the probe is off. */
export function useDnsTimes(): number[] {
  const status = usePoll(getNewest, 10_000).data;
  const last = status?.samples.findLast((s) => s.dns !== null);
  if (last?.dns === null || last?.dns === undefined) return [];
  const [, second] = status?.targets?.dns_servers ?? [];
  const other = second === undefined ? undefined : last.dns_servers?.[second.key];
  return typeof other === 'number' ? [last.dns, other] : [last.dns];
}
