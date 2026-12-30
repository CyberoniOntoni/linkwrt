import { lazy, type ReactElement, Suspense } from 'react';
import { href } from '@/lib/router';
import { Widget, WidgetLink } from './widget';

const TrafficMap = lazy(() => import('./traffic-map').then((m) => ({ default: m.TrafficMap })));

/** Where the connections go now, on a flat map; its page has the rest. */
export function TrafficMapCard(): ReactElement {
  return (
    <Widget aside={<WidgetLink href={href('traffic-flow')}>Live Traffic</WidgetLink>}>
      <Suspense fallback={<div className="flex-1" />}>
        <TrafficMap />
      </Suspense>
    </Widget>
  );
}
