import { CircleCheckIcon, InfoIcon } from 'lucide-react';
import { type ReactElement, useEffect, useState } from 'react';
import { Note } from '@/components/note';
import { Button } from '@/components/ui/button';
import { usePoll } from '@/hooks/use-poll';
import { type Place, place, type Reading } from './place';
import { Sparkline } from './sparkline';

interface Props {
  read: () => Promise<Reading | undefined>;
  /** the weakest signal on the chart */
  floor: number;
  describe: (dbm: number, generation?: string) => { word: string; bars: ReactElement };
  lost: string;
  onStop: () => void;
}

const OFFLINE = 'Can’t reach the router. Check its power and reconnect to its Wi-Fi.';

export function Verdict({ place, strong }: { place: Place; strong: boolean }): ReactElement {
  const { average, best, left, result, reading } = place;
  if (reading?.generation !== undefined && reading.generation !== '4G')
    return <Note tone="info" icon={<InfoIcon />} title={`Now on ${reading.generation}. Look for a spot with 4G.`} />;
  if (average === undefined && left !== 0)
    return <Note tone="info" icon={<InfoIcon />} title={`Measuring… ${String(left ?? 10)} seconds left.`} />;
  if (average === undefined || result === undefined)
    return <Note tone="info" icon={<InfoIcon />} title="Stay here for 10 seconds." />;
  if (!strong && result === 'weaker' && best !== undefined) {
    const title = `Weaker here by ${String(best - average)} dB. Try another spot or go back.`;
    return <Note tone="warning" icon={<InfoIcon />} title={title} />;
  }
  const title = strong
    ? 'Strong signal. You can stop here.'
    : result === 'best'
      ? 'Best spot so far. You can leave the router here.'
      : 'About as good as the best spot.';
  return <Note tone="success" icon={<CircleCheckIcon />} title={title} />;
}

export function FindPlace({ read, floor, describe, lost, onStop }: Props): ReactElement {
  const [view, setView] = useState<Place>({ history: [] });
  const { error } = usePoll(async () => {
    const reading = await read().catch(() => null);
    const now = performance.now() / 1000;
    if (reading) setView((s) => place(s, reading, now));
    if (reading === null || reading === undefined) throw new Error(reading === null ? OFFLINE : lost);
    return reading;
  }, 1000);
  useEffect(() => {
    if (view.expires === undefined) return;
    const timer = window.setTimeout(
      () => {
        const now = performance.now() / 1000;
        setView((s) => (s.expires === view.expires ? place(s, undefined, now) : s));
      },
      view.expires * 1000 - performance.now(),
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [view.expires]);

  const { dbm: now, generation, sinr } = view.reading ?? {};
  const live = now === undefined ? undefined : describe(now, generation);
  return (
    <section className="flex flex-col gap-4" aria-label="Find a better place">
      <div className="flex items-center justify-between gap-3">
        <p className="font-medium">Find a better place</p>
        <Button type="button" size="sm" variant="outline" onClick={onStop}>
          Stop
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">Keep the router powered. Connect your phone to its Wi-Fi.</p>
      {view.reading === undefined && (error !== undefined || view.at !== undefined) ? (
        <Note tone="warning" icon={<InfoIcon />} title={error instanceof Error ? error.message : lost} />
      ) : (
        <Verdict place={view} strong={view.average !== undefined && describe(view.average).word === 'Strong'} />
      )}
      <div className="grid items-center gap-x-8 gap-y-3 sm:grid-cols-[auto_1fr]">
        <div className="flex items-center gap-3">
          <span className="text-4xl font-semibold tabular">{now ?? '—'}</span>
          <span className="flex flex-col text-sm">
            <span className="text-muted-foreground">
              Live · dBm{generation !== undefined && `, ${generation}`}
              {typeof sinr === 'number' && `, SINR ${String(sinr)}`}
            </span>
            {live !== undefined && (
              <span className="flex items-center gap-2 font-medium">
                {live.word} {live.bars}
              </span>
            )}
          </span>
        </div>
        <div className="min-w-0">
          <Sparkline
            // an answer takes a little longer than a second: only a longer gap is a lost signal
            values={view.history.map((v, i, all) => v ?? all[i - 1] ?? all[i - 2]).map((v) => (v === undefined ? v : v - floor))}
            max={50}
            slots={60}
            dots
            className="h-14"
          />
          <p className="flex justify-between text-xs text-muted-foreground">
            <span>1 minute ago</span>
            <span>now</span>
          </p>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        10-second average {view.average ?? '—'} · Best {view.best ?? '—'} dBm
      </p>
    </section>
  );
}
