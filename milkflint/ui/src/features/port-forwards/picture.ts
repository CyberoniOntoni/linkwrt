// The picture of Port Forwards: what comes in from the internet, on which port, and to which device.
import type { Scene, SceneLink, SceneNode } from '@/components/live-picture/model';
import type { FirewallConfig, Redirect } from '../firewall/model';
import { type ForwardForm, ROUTER } from './forward-form';
import type { ForwardsSummary } from './summary';

const MOST = 4;

export function forwardsScene(s: ForwardsSummary, name: (ip: string) => string): Scene {
  const shown = s.destinations.length > MOST ? s.destinations.slice(0, MOST - 1) : s.destinations;
  const more = s.destinations.length - shown.length;
  const reached = s.reach === 'public';
  const nodes: SceneNode[] = [
    { id: 'internet', col: 0, icon: 'internet', label: 'Internet', tone: 'primary' },
    { id: 'router', col: 1, icon: 'router', label: 'This router', tone: 'primary' },
  ];
  const links: SceneLink[] = [
    { id: 'in', from: 'internet', to: 'router', tone: 'info', flow: 'calm', back: reached, blocked: !reached },
  ];
  for (const d of shown) {
    const id = d.ip ?? ROUTER;
    nodes.push({
      id,
      col: 2,
      icon: d.ip === undefined ? 'settings' : 'device',
      label: d.ip === undefined ? 'The router’s own services' : name(d.ip),
      tone: d.dmz ? 'warning' : 'success',
    });
    const [first] = d.ports;
    links.push({
      id: `>${id}`,
      from: 'router',
      to: id,
      tone: d.dmz ? 'warning' : 'success',
      flow: reached ? 'calm' : 'none',
      back: true,
      label: d.dmz ? 'every port' : d.ports.length === 1 ? first?.text : `${String(d.ports.length)} ports`,
    });
  }
  if (more > 0) {
    nodes.push({ id: 'more', col: 2, icon: 'device', label: `${String(more)} more`, tone: 'success' });
    links.push({ id: '>more', from: 'router', to: 'more', tone: 'success', flow: reached ? 'calm' : 'none', back: true });
  }
  const dmz = s.destinations.find((d) => d.dmz);
  if (dmz === undefined) {
    nodes.push({
      id: 'closed',
      col: 2,
      icon: 'home',
      label: s.destinations.length === 0 ? 'Your devices' : 'All other ports',
      tone: 'muted',
    });
    links.push({ id: '>closed', from: 'router', to: 'closed', flow: reached ? 'calm' : 'none', blocked: true });
  }
  const list = shown.map((d) => (d.ip === undefined ? 'the router itself' : name(d.ip)));
  if (more > 0) list.push(`${String(more)} more`);
  const open =
    s.destinations.length > 0
      ? `Open to the internet: ${new Intl.ListFormat('en').format(list)}.`
      : 'Nothing from the internet gets in by itself.';
  return {
    nodes,
    links,
    text: `${open} ${dmz !== undefined ? `Every port that nothing else takes goes to ${dmz.ip === undefined ? 'the router' : name(dmz.ip)}.` : s.destinations.length > 0 ? 'Every other port stays closed.' : 'Answers to what your devices ask for always come back.'}${reached ? '' : ' Right now the internet can’t reach this router’s address.'}`,
  };
}

/** The firewall with this forward as the form has it; undefined while the form isn't complete. */
export function withForward(cfg: FirewallConfig, f: ForwardForm, original: Redirect | undefined): FirewallConfig | undefined {
  if (f.ip === '' || (!f.dmz && f.extPort.trim() === '')) return undefined;
  const next: Redirect = {
    section: original?.section ?? 'new',
    label: f.name,
    name: f.name,
    enabled: original?.enabled ?? true,
    target: 'DNAT',
    src: f.src,
    dest: undefined,
    srcIp: f.srcIp.trim() === '' ? [] : [f.srcIp.trim()],
    srcDport: f.dmz ? undefined : f.extPort,
    destIp: f.ip === ROUTER ? undefined : f.ip,
    destPort: f.dmz ? undefined : f.intPort === '' ? f.extPort : f.intPort,
    proto: f.dmz ? ['all'] : f.proto.split(' '),
    reflection: f.reflection,
    family: original?.family ?? 'any',
    extra: original?.extra ?? [],
  };
  return {
    ...cfg,
    redirects:
      original === undefined ? [...cfg.redirects, next] : cfg.redirects.map((r) => (r.section === original.section ? next : r)),
  };
}
