// The flat map of Live Traffic, small. In a file of its own: the world and its countries load only
// for a Home that has this widget.
import type { ReactElement } from 'react';
import { usePoll } from '@/hooks/use-poll';
import { formatNumber } from '@/lib/format';
import { getTrafficSnapshot, type TrafficSnapshot } from '../traffic-flow/api';
import { MapCanvas } from '../traffic-flow/map-canvas';

const load = (): Promise<TrafficSnapshot> => getTrafficSnapshot({});
const nothing = (): void => undefined;

export function TrafficMap(): ReactElement {
  const { data, error } = usePoll(load, 5000);
  if (data === undefined)
    return (
      <p className="m-auto px-5 text-sm text-muted-foreground">
        {error === undefined ? 'Reading the connections…' : 'The router did not answer.'}
      </p>
    );
  return (
    <>
      {/* a picture: the wheel and a finger scroll Home, and the page itself has the zoom */}
      <div className="pointer-events-none min-h-0 flex-1">
        <MapCanvas
          compact
          homeCc={data.homeCc}
          flows={data.flows}
          probes={data.probes}
          selectedCc={undefined}
          filtered={false}
          paused={false}
          onSelectCc={nothing}
          onClearFilters={nothing}
        />
      </div>
      <p data-fit="1" className="px-5 text-xs text-muted-foreground tabular">
        {formatNumber(data.totalFlows)}
        {data.truncated ? '+' : ''} connections · {formatNumber(data.totalCountries)}{' '}
        {data.totalCountries === 1 ? 'country' : 'countries'}
        {data.probes.length > 0 && ` · ${formatNumber(data.probes.length)} blocked probes`}
      </p>
    </>
  );
}
