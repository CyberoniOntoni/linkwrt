// The order of All devices, and which of them it shows by their connection.
// A device without the value (no signal on a cable, no address) comes last,
// whichever way the list goes.
import { ipToInt } from '@/lib/api/network';
import { LOCALE } from '@/lib/locale';
import type { Device } from './api';
import { connectionText, deviceLabel } from './model';

export type SortKey = 'name' | 'address' | 'connection' | 'signal' | 'speed' | 'connected';
export interface Sort {
  key: SortKey;
  desc: boolean;
}
type Facts = Pick<Device, 'mac' | 'name' | 'ip' | 'online' | 'wifi' | 'wired' | 'network' | 'down' | 'up'>;
type Labels = Readonly<Record<string, string>>;

export const FIRST_SORT: Sort = { key: 'address', desc: false };

/** The sorts of the phone's menu; on a wide screen the column heads do it, both ways. */
export const SORTS: readonly { label: string; sort: Sort }[] = [
  { label: 'IP address', sort: FIRST_SORT },
  { label: 'Name', sort: { key: 'name', desc: false } },
  { label: 'Connection', sort: { key: 'connection', desc: false } },
  { label: 'Best signal', sort: { key: 'signal', desc: true } },
  { label: 'Fastest now', sort: { key: 'speed', desc: true } },
  { label: 'Longest connected', sort: { key: 'connected', desc: true } },
];

/** A column's sort after a click on its head: the other way round, or from its useful end. */
export function nextSort(now: Sort, key: SortKey): Sort {
  if (now.key === key) return { key, desc: !now.desc };
  return { key, desc: key === 'signal' || key === 'speed' || key === 'connected' };
}

const text = (a: string, b: string): number => a.localeCompare(b, LOCALE, { numeric: true, sensitivity: 'base' });

/** What a device is sorted by: numbers, the first that differs counts. Undefined when it has none. */
function numbers(d: Facts, key: SortKey): number[] | undefined {
  switch (key) {
    case 'address': {
      const ip = d.ip === undefined ? undefined : ipToInt(d.ip);
      return ip === undefined ? undefined : [ip];
    }
    case 'signal':
      return d.wifi?.signal === undefined ? undefined : [d.wifi.signal];
    case 'connected':
      return d.wifi?.connected === undefined ? undefined : [d.wifi.connected];
    case 'speed': {
      const link = d.wifi?.rate ?? d.wired?.rate;
      const now = d.down === undefined && d.up === undefined ? undefined : (d.down ?? 0) + (d.up ?? 0);
      return link === undefined && now === undefined ? undefined : [now ?? 0, link ?? 0];
    }
    case 'name':
    case 'connection':
      return undefined;
  }
}

export function sortDevices<D extends Facts>(devices: readonly D[], { key, desc }: Sort, vlanLabels?: Labels): D[] {
  const dir = desc ? -1 : 1;
  const byName = (a: Facts, b: Facts): number => {
    if ((a.name === undefined) !== (b.name === undefined)) return a.name === undefined ? 1 : -1;
    return text(deviceLabel(a.name), deviceLabel(b.name)) * (key === 'name' ? dir : 1);
  };
  const byKey = (a: Facts, b: Facts): number => {
    if (key === 'name') return 0;
    if (key === 'connection') return dir * text(connectionText(a, vlanLabels), connectionText(b, vlanLabels));
    const x = numbers(a, key);
    const y = numbers(b, key);
    if (x === undefined || y === undefined) return (x === undefined ? 1 : 0) - (y === undefined ? 1 : 0);
    for (const [i, v] of x.entries()) {
      const other = y[i] ?? 0;
      if (v !== other) return dir * (v - other);
    }
    return 0;
  };
  return [...devices].sort((a, b) => [byKey(a, b), byName(a, b)].find((n) => n !== 0) ?? a.mac.localeCompare(b.mac));
}

/** How it is connected, as the filter names it: its band, "Wired", or none while it is offline. */
export function connectionKind(d: Pick<Device, 'online' | 'wifi'>): string | undefined {
  if (!d.online) return undefined;
  return d.wifi === undefined ? 'Wired' : (d.wifi.band ?? 'Wi-Fi');
}

/** The kinds to choose from, the bands from low to high and then the cable; the chosen one stays while no device has it. */
export function connectionKinds(devices: readonly Pick<Device, 'online' | 'wifi'>[], chosen?: string): string[] {
  const kinds = new Set(devices.map(connectionKind).filter((k) => k !== undefined));
  if (chosen !== undefined) kinds.add(chosen);
  return [...kinds].sort(text);
}
