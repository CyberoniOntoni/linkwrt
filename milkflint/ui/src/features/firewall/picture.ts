// The Firewall page's picture: one connection on its way, and the place that lets it in or stops it.
import type { Scene, SceneNode } from '@/components/live-picture/model';
import { decide, type Packet, ROUTER, type Verdict } from './decide';
import { type FirewallConfig, isInternetZone, type Names, zoneTitle } from './model';

const isInternet = (name: string, cfg: FirewallConfig): boolean => cfg.zones.some((z) => z.name === name && isInternetZone(z));

export function why(v: Verdict): string {
  switch (v.by) {
    case 'rule':
      return `the rule “${v.name ?? ''}”`;
    case 'forward':
      return `the port forward “${v.name ?? ''}”`;
    case 'zones':
      return 'the zones: one may forward to the other';
    case 'policy':
      return 'the zone’s policy, as no rule is about it';
  }
}

export function packetScene(cfg: FirewallConfig, p: Packet, names?: Names): Scene {
  const v = decide(cfg, p);
  const place = (name: string, col: number): SceneNode =>
    name === ROUTER
      ? { id: `to:${ROUTER}`, col, icon: 'router', label: 'This router', tone: 'primary' }
      : {
          id: `${col === 0 ? 'from' : 'to'}:${name}`,
          col,
          icon: isInternet(name, cfg) ? 'internet' : name.startsWith('guest') ? 'users' : 'home',
          label: isInternet(name, cfg) ? 'Internet' : zoneTitle(name, cfg),
          tone: isInternet(name, cfg) ? 'primary' : 'info',
        };
  const ip = v.redirect?.destIp;
  const target: SceneNode =
    ip === undefined
      ? place(p.to, 2)
      : { id: `to:${ip}`, col: 2, icon: 'device', label: names?.byIp.get(ip) ?? ip, tone: 'success' };
  const port = `${p.proto.toUpperCase()} ${String(p.port)}`;
  const from = place(p.from, 0);
  const verdict = v.allowed ? 'goes through' : 'is stopped';
  return {
    nodes: [
      from,
      {
        id: 'gate',
        col: 1,
        icon: 'shield',
        label: 'Firewall',
        sub: v.name ?? (v.by === 'zones' ? 'zones' : 'policy'),
        tone: v.allowed ? 'success' : 'destructive',
      },
      { ...target, tone: v.allowed ? target.tone : 'muted' },
    ],
    links: [
      {
        id: 'in',
        from: from.id,
        to: 'gate',
        tone: v.allowed ? 'success' : 'warning',
        flow: 'calm',
        back: v.allowed,
        label: port,
      },
      {
        id: `out>${target.id}`,
        from: 'gate',
        to: target.id,
        tone: 'success',
        flow: v.allowed ? 'calm' : 'none',
        back: true,
        blocked: !v.allowed,
      },
    ],
    text:
      `A connection from ${from.label === 'Internet' ? 'the internet' : from.label} to ${target.label === 'This router' ? 'this router' : target.label} on ${port} ${verdict}. That is decided by ${why(v)}.` +
      (v.maybe.length > 0 ? ` For some addresses or times, ${v.maybe.map((m) => `“${m}”`).join(' or ')} decides first.` : ''),
  };
}
