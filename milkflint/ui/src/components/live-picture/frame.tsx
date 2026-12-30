// The card around a live picture: its title, whether it shows the router now or your changes, the
// switch between the two, and the picture in words. What moves in it stands still while nobody sees it.
import { type ReactElement, type ReactNode, useCallback, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Segmented } from '@/components/ui/segmented';
import { useOnScreen } from '@/hooks/use-on-screen';
import { cn } from '@/lib/utils';

export type View = 'now' | 'after';

export function PictureFrame({
  title,
  changed,
  text,
  action,
  bare = false,
  children,
}: {
  title: string;
  /** There are changes that the picture can show: it shows them at once. */
  changed: boolean;
  text: (view: View) => ReactNode;
  action?: ReactNode;
  /** Without a card of its own, inside one or in a sheet. */
  bare?: boolean;
  children: (view: View) => ReactNode;
}): ReactElement {
  const [chosen, setChosen] = useState<View>();
  // the next change is shown at once again
  if (!changed && chosen !== undefined) setChosen(undefined);
  const view: View = changed ? (chosen ?? 'after') : 'now';
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(true);
  useOnScreen(
    ref,
    useCallback((visible: boolean) => {
      setSeen(visible);
    }, []),
  );
  const inside = (
    <div
      ref={ref}
      data-still={seen ? undefined : ''}
      className={cn('live-picture flex min-w-0 flex-col gap-3', bare ? 'rounded-lg border bg-card p-4' : 'p-5')}
    >
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="text-sm font-medium">{title}</h3>
          {view === 'after' && <Badge variant="info">Preview</Badge>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {action}
          {changed && (
            <Segmented
              label={`${title}: what it shows`}
              value={view}
              options={[
                { value: 'now', label: 'Now' },
                { value: 'after', label: 'After you save' },
              ]}
              onChange={setChosen}
            />
          )}
        </div>
      </div>
      {children(view)}
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {text(view)}
      </p>
    </div>
  );
  return bare ? (
    <section aria-label={title}>{inside}</section>
  ) : (
    <Card className="gap-0 overflow-hidden py-0" role="region" aria-label={title}>
      {inside}
    </Card>
  );
}
