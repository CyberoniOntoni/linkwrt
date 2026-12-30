// The picture of a guest or IoT network: a room of its own, with the doors that are open and those that
// are closed.
import type { Scene, SceneLink, SceneNode } from '@/components/live-picture/model';
import type { Guest } from './api';
import { type Access, labelOf, type NetForm, type Radio, radioLabel } from './model';

interface Around {
  radios: readonly Radio[];
  /** the devices on it now */
  guests: readonly Guest[] | undefined;
  others: readonly NetForm[];
}

/** Other guest networks with a place of their own. */
const OTHERS = 2;

/** `f`: the network's settings, or nothing while it isn't on the router yet; `named`: what to call it. */
export function guestScene(f: NetForm | undefined, named: NetForm, access: Access, a: Around): Scene {
  const label = labelOf(named);
  const on = f?.enabled === true;
  const [one, two] = a.guests ?? [];
  const nodes: SceneNode[] = [
    { id: 'one', col: 0, icon: 'phone', label: one?.name ?? 'A device', tone: on ? 'info' : 'muted' },
    { id: 'two', col: 0, icon: 'laptop', label: two?.name ?? 'Another device', tone: on ? 'info' : 'muted' },
  ];
  const links: SceneLink[] = [];
  const targets: { id: string; open: boolean; node: Omit<SceneNode, 'id' | 'col'> }[] = [
    { id: 'internet', open: access.internet, node: { icon: 'internet', label: 'Internet', tone: 'primary' } },
    { id: 'home', open: access.lan, node: { icon: 'home', label: 'Your devices', tone: 'info' } },
    { id: 'router', open: access.router, node: { icon: 'settings', label: 'Router settings', tone: 'info' } },
    ...a.others.slice(0, OTHERS).map((o) => ({
      id: `net:${o.id}`,
      open: access.guests.includes(o.id),
      node: { icon: 'users' as const, label: labelOf(o), tone: 'info' as const },
    })),
  ];
  nodes.push(...targets.map((t): SceneNode => ({ ...t.node, id: t.id, col: 2 })));
  if (f !== undefined) {
    const bands = a.radios.filter((r) => f.bands[r.name] === true).map((r) => radioLabel(r));
    nodes.push({ id: 'net', col: 1, icon: 'wifi', label, sub: on ? bands.join(' + ') : 'off', tone: on ? 'success' : 'muted' });
  }
  if (on) {
    links.push(
      { id: 'one>net', from: 'one', to: 'net', tone: 'info', flow: 'calm', back: true },
      { id: 'two>net', from: 'two', to: 'net', tone: 'info', flow: 'calm', back: true },
      { id: 'one>two', from: 'one', to: 'two', tone: 'success', flow: 'calm', back: true, blocked: f.isolate },
    );
    const speed = [f.downMbit === '' ? undefined : `↓ ${f.downMbit}`, f.upMbit === '' ? undefined : `↑ ${f.upMbit}`]
      .filter((x) => x !== undefined)
      .join(' ');
    for (const t of targets)
      links.push({
        id: `net>${t.id}`,
        from: 'net',
        to: t.id,
        tone: 'success',
        flow: t.open ? 'calm' : 'none',
        back: true,
        blocked: !t.open,
        label: t.id === 'internet' && speed !== '' ? `${speed} Mbit/s` : undefined,
      });
  }
  const list = (open: boolean): string =>
    new Intl.ListFormat('en', { type: open ? 'conjunction' : 'disjunction' }).format(
      targets
        .filter((t) => t.open === open)
        .map((t) =>
          t.id === 'internet'
            ? 'the internet'
            : t.id === 'home'
              ? 'your devices'
              : t.id === 'router'
                ? 'the router’s settings'
                : t.node.label,
        ),
    );
  const text = !on
    ? f === undefined
      ? `${label} isn’t on the router yet.`
      : `${label} is off: nobody can join it.`
    : [
        targets.some((t) => t.open) ? `A device on ${label} reaches ${list(true)}.` : `A device on ${label} reaches nothing.`,
        targets.some((t) => !t.open) ? `It can’t reach ${list(false)}.` : '',
        f.isolate ? 'Devices on it can’t see each other.' : 'Devices on it can see each other.',
      ]
        .filter((t) => t !== '')
        .join(' ');
  return { nodes, links, text };
}
