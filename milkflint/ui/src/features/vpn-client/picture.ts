// The picture of Send Through a VPN: which devices go into the tunnel, which go straight out, and what
// the kill switch does to them when the tunnel drops.
import type { Scene, SceneLink, SceneNode } from '@/components/live-picture/model';
import { type ClientData, type ClientForm, pickerLabel } from './model';

/** Devices with a name of their own in the picture; the rest share one place. */
const NAMED = 3;

type Data = Pick<ClientData, 'devices' | 'guestZones' | 'vlanZones'>;

interface Group {
  node: Omit<SceneNode, 'col'>;
  tunnel: boolean;
}

function groups(f: ClientForm, d: Data): Group[] {
  const out: Group[] = [];
  const inside = (who: boolean): boolean => f.enabled && who;
  const picked = f.who === 'only' || f.who === 'except' ? f.macs : [];
  const shown = picked.length > NAMED ? picked.slice(0, NAMED - 1) : picked;
  for (const mac of shown) {
    const device = d.devices.find((x) => x.mac === mac);
    out.push({
      node: { id: mac, icon: 'device', label: device === undefined ? mac : pickerLabel(device, d.devices) },
      tunnel: inside(f.who === 'only'),
    });
  }
  const more = picked.length - shown.length;
  if (more > 0)
    out.push({ node: { id: 'more', icon: 'device', label: `${String(more)} more devices` }, tunnel: inside(f.who === 'only') });
  out.push({
    node: { id: 'home', icon: 'home', label: picked.length === 0 ? 'Your devices' : 'All other devices' },
    tunnel: inside(f.who === 'all' || f.who === 'except'),
  });
  for (const g of d.guestZones)
    out.push({ node: { id: g.id, icon: 'users', label: g.label }, tunnel: inside(f.guests.includes(g.id)) });
  for (const v of d.vlanZones ?? [])
    if (f.vlans?.includes(v.id) === true) out.push({ node: { id: v.id, icon: 'users', label: v.label }, tunnel: inside(true) });
  return out;
}

export function vpnScene(f: ClientForm, d: Data, dropped: boolean): Scene {
  const all = groups(f, d);
  const tunnel = all.filter((g) => g.tunnel);
  const direct = all.filter((g) => !g.tunnel);
  const down = dropped && f.enabled;
  // without the kill switch they go straight out until the tunnel is back
  const spill = down && !f.killSwitch;
  const nodes: SceneNode[] = [
    ...all.map((g): SceneNode => ({
      ...g.node,
      col: 0,
      tone: g.tunnel ? (down ? (spill ? 'warning' : 'destructive') : 'success') : 'info',
    })),
    {
      id: 'vpn',
      col: 1,
      icon: 'vpn',
      label: 'VPN tunnel',
      sub: f.enabled ? (down ? 'not answering' : f.endpointHost) : 'off',
      tone: f.enabled ? (down ? 'destructive' : 'success') : 'muted',
    },
    { id: 'direct', col: 1, icon: 'router', label: 'Straight out', sub: 'your own address', tone: 'info' },
    { id: 'internet', col: 2, icon: 'internet', label: 'Internet', tone: 'primary' },
  ];
  const links: SceneLink[] = all.map((g): SceneLink => {
    const to = g.tunnel && !spill ? 'vpn' : 'direct';
    return {
      id: `${g.node.id}>${to}`,
      from: g.node.id,
      to,
      tone: g.tunnel ? (spill ? 'warning' : 'success') : 'info',
      flow: 'calm',
      back: !(g.tunnel && down && !spill),
    };
  });
  if (tunnel.length > 0 && !spill)
    links.push({ id: 'vpn>internet', from: 'vpn', to: 'internet', tone: 'success', flow: 'calm', back: true, blocked: down });
  if (direct.length > 0 || spill)
    links.push({ id: 'direct>internet', from: 'direct', to: 'internet', tone: 'info', flow: 'calm', back: true });
  const names = (list: readonly Group[]): string =>
    new Intl.ListFormat('en').format(list.map((g) => (g.node.id === 'home' ? g.node.label.toLowerCase() : g.node.label)));
  const text = !f.enabled
    ? 'The VPN is off, so every device goes straight out.'
    : tunnel.length === 0
      ? 'The VPN is on, but no device uses it yet.'
      : down
        ? spill
          ? `The tunnel is down and the kill switch is off: ${names(tunnel)} go straight out, with your own address, until it is back.`
          : `The tunnel is down and the kill switch is on: no internet for ${names(tunnel)} until it is back. They take no other way.`
        : `Through the VPN: ${names(tunnel)}.${direct.length > 0 ? ` Straight out: ${names(direct)}.` : ''}`;
  return { nodes, links, text };
}
