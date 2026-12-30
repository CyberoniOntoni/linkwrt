// "Try a connection" on the Firewall page: choose one, and see where it gets.
import { type ReactElement, useId, useState } from 'react';
import { LivePicture } from '@/components/live-picture/scene';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Segmented } from '@/components/ui/segmented';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { FirewallData } from './api';
import { type Packet, ROUTER } from './decide';
import { isInternetZone, lanZone, wanZone, zoneTitle } from './model';
import { packetScene } from './picture';

export function TryCard({ data }: { data: FirewallData }): ReactElement | null {
  const id = useId();
  const { cfg } = data;
  const wan = wanZone(cfg)?.name;
  const [from, setFrom] = useState(wan ?? lanZone(cfg)?.name ?? '');
  const [to, setTo] = useState(ROUTER);
  const [proto, setProto] = useState<Packet['proto']>('tcp');
  const [port, setPort] = useState('22');
  const title = (name: string): string =>
    cfg.zones.some((z) => z.name === name && isInternetZone(z)) ? 'Internet' : zoneTitle(name, cfg);
  const number = Number(port);
  const good = /^\d+$/.test(port) && number >= 1 && number <= 65535;
  const known = cfg.zones.some((z) => z.name === from) && (to === ROUTER || cfg.zones.some((z) => z.name === to));
  if (!known) return null;
  const scene = packetScene(
    cfg,
    { from, to, proto, port: good ? number : 443, family: from === wan && to !== ROUTER ? 'ipv6' : 'ipv4' },
    data.names,
  );
  return (
    <div className="flex flex-col gap-3">
      <LivePicture title="Try a connection" now={scene} next={scene}>
        <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-[1fr_1fr_auto_7rem]">
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-from`}>From</Label>
            <Select value={from} onValueChange={setFrom}>
              <SelectTrigger id={`${id}-from`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {cfg.zones.map((z) => (
                  <SelectItem key={z.section} value={z.name}>
                    {title(z.name)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-to`}>To</Label>
            <Select value={to} onValueChange={setTo}>
              <SelectTrigger id={`${id}-to`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ROUTER}>This router</SelectItem>
                {cfg.zones.map((z) => (
                  <SelectItem key={z.section} value={z.name}>
                    {title(z.name)}
                    {from === wan && z.name !== wan ? ' (IPv6)' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Segmented
            label="Protocol"
            value={proto}
            options={[
              { value: 'tcp', label: 'TCP' },
              { value: 'udp', label: 'UDP' },
            ]}
            onChange={setProto}
          />
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-port`}>Port</Label>
            <Input
              id={`${id}-port`}
              inputMode="numeric"
              value={port}
              aria-invalid={!good}
              onChange={(e) => {
                setPort(e.target.value.trim());
              }}
            />
          </div>
        </div>
      </LivePicture>
    </div>
  );
}
