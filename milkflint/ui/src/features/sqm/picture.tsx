// The picture of Smart Queue: a big download on the internet line, and a small game packet that either
// waits behind it or passes it. The boxes show how it works; the figures below them are the router's own.
import { GlobeIcon, HouseIcon } from 'lucide-react';
import type { CSSProperties, ReactElement } from 'react';
import { PictureFrame } from '@/components/live-picture/frame';
import { usePoll } from '@/hooks/use-poll';
import { cn } from '@/lib/utils';
import { getNewest } from '../network-quality/newest';
import { delayMs } from './cake';
import type { SqmLive } from './live';
import { mbit, type Queue, queueText } from './picture-text';

const moving = (at: number, seconds: number): CSSProperties =>
  ({ '--at': String(at), '--time': `${String(seconds)}s` }) as CSSProperties;

const Big = ({ at }: { at: number }): ReactElement => (
  <span className="live-packet top-1 h-8 w-14 rounded-md border border-info/50 bg-info/25" style={moving(at, 7)} />
);
const Small = ({ at, seconds, stuck }: { at: number; seconds: number; stuck: boolean }): ReactElement => (
  <span
    className={cn('live-packet top-3 size-4 rounded-full', stuck ? 'bg-warning' : 'bg-success')}
    style={moving(at, seconds)}
  />
);

function Lane({ children, label }: { children: React.ReactNode; label: string }): ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="live-lane relative h-10 overflow-hidden rounded-lg border bg-muted/40" aria-hidden="true">
        {children}
      </div>
      <span className="text-xs text-muted-foreground">{label}</span>
    </div>
  );
}

function Line({ on }: { on: boolean }): ReactElement {
  return (
    <div className="flex items-center gap-3">
      <GlobeIcon className="size-6 shrink-0 text-primary" aria-label="Internet" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {on ? (
          <>
            <Lane label="Your game, call or web page has a lane of its own">
              {[0, 0.33, 0.66].map((at) => (
                <Small key={at} at={at} seconds={2.4} stuck={false} />
              ))}
            </Lane>
            <Lane label="The big download uses the rest">
              {[0.02, 0.18, 0.34, 0.5, 0.66, 0.82].map((at) => (
                <Big key={at} at={at} />
              ))}
            </Lane>
          </>
        ) : (
          <Lane label="One lane for all: the game waits behind the download">
            {[0.02, 0.18, 0.34, 0.5, 0.66, 0.82].map((at) => (
              <Big key={at} at={at} />
            ))}
            {/* between two boxes, at their speed */}
            <Small at={0.45} seconds={7} stuck />
          </Lane>
        )}
      </div>
      <HouseIcon className="size-6 shrink-0 text-success" aria-label="Your home" />
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }): ReactElement {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate text-base font-semibold tabular">{value}</dd>
    </div>
  );
}

export function QueuePicture({ saved, form, live }: { saved: Queue; form: Queue; live: SqmLive | undefined }): ReactElement {
  const quality = usePoll(getNewest, 5000).data;
  const ping = quality?.samples.findLast((s) => s.internet !== null)?.internet;
  const down = live?.directions.find((d) => d.download);
  const changed =
    saved.enabled !== form.enabled ||
    (form.enabled && (saved.downloadMbit !== form.downloadMbit || saved.uploadMbit !== form.uploadMbit));
  return (
    <PictureFrame title="A big download and a game" changed={changed} text={(view) => queueText(saved, form, view === 'after')}>
      {(view) => {
        const q = view === 'after' ? form : saved;
        return (
          <>
            <Line on={q.enabled} />
            <dl className="grid grid-cols-2 gap-3 border-t pt-3 sm:grid-cols-4">
              <Fact label="Download limit" value={q.enabled ? mbit(q.downloadMbit) : 'Off'} />
              <Fact label="Upload limit" value={q.enabled ? mbit(q.uploadMbit) : 'Off'} />
              {/* measured now: nobody knows them before a save */}
              {view === 'now' && saved.enabled && down !== undefined && (
                <Fact label="Wait in the queue now" value={delayMs(down.summary.avgDelayUs)} />
              )}
              {view === 'now' && typeof ping === 'number' && <Fact label="Ping now" value={`${ping.toFixed(0)} ms`} />}
            </dl>
          </>
        );
      }}
    </PictureFrame>
  );
}
