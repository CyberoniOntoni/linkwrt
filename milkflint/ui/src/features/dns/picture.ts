// The DNS page's picture: a lookup on its way from a device to the server that answers it.
import type { Scene, SceneLink, SceneNode } from '@/components/live-picture/model';
import { routerFirst, splitAddresses } from './device-dns';
import { backupPick, type DnsForm, mainPick } from './model';
import { shortName } from './upstreams';

interface Around {
  /** AdGuard Home filters first; the share of lookups it blocks, when it has counted them */
  adguard: { blocked: string | undefined } | undefined;
  routerIp: string;
  /** ms, the main server first */
  times: readonly number[];
  /** the times were measured with these servers */
  saved: DnsForm;
}

export function blockedShare(stats: { queries: number; blocked: number } | null | undefined): string | undefined {
  if (stats === null || stats === undefined || stats.queries === 0) return undefined;
  return `${((stats.blocked / stats.queries) * 100).toFixed(0)}% blocked`;
}

/** The servers' names, the main one first. */
function serversOf(f: DnsForm): string[] {
  if (f.mode === 'auto') return ['Your provider’s DNS'];
  const main = shortName(mainPick(f));
  const second = backupPick(f);
  const names = second === undefined ? [main] : [main, shortName(second)];
  const more = second === undefined ? 0 : splitAddresses(f.backupMore).length;
  if (more > 0) names.push(`${String(more)} more`);
  return names.map((s) => s.charAt(0).toUpperCase() + s.slice(1));
}

export function dnsScene(f: DnsForm, a: Around): Scene {
  const servers = serversOf(f);
  const measured = JSON.stringify(serversOf(a.saved)) === JSON.stringify(servers) && f.mode === a.saved.mode;
  const elsewhere = f.devices.own && !routerFirst(f.devices, a.routerIp);
  const entry = a.adguard === undefined ? 'router' : 'adguard';
  const encrypted = f.mode === 'encrypted';
  const nodes: SceneNode[] = [{ id: 'devices', col: 0, icon: 'device', label: 'Your devices', tone: 'info' }];
  const links: SceneLink[] = [];
  if (a.adguard !== undefined) {
    nodes.push(
      { id: 'adguard', col: 1, icon: 'shield', label: 'AdGuard Home', sub: a.adguard.blocked, tone: 'success' },
      { id: 'ads', col: 2, icon: 'server', label: 'Ads and trackers', sub: 'no answer', tone: 'muted' },
    );
    links.push(
      { id: 'adguard>router', from: 'adguard', to: 'router', tone: 'info', flow: elsewhere ? 'none' : 'calm', back: true },
      { id: 'adguard>ads', from: 'adguard', to: 'ads', flow: elsewhere ? 'none' : 'calm', blocked: true },
    );
  }
  nodes.push({
    id: 'router',
    col: a.adguard === undefined ? 1 : 2,
    icon: 'router',
    label: 'This router',
    sub: f.cacheOn ? 'remembers answers' : 'no cache',
    tone: 'primary',
  });
  if (elsewhere) {
    const own = splitAddresses(f.devices.ipv4)[0] ?? splitAddresses(f.devices.ipv6)[0] ?? 'Your own server';
    nodes.push({ id: `own:${own}`, col: 3, icon: 'server', label: 'Your own server', sub: own, tone: 'success' });
    links.push({ id: `devices>own:${own}`, from: 'devices', to: `own:${own}`, tone: 'success', flow: 'calm', back: true });
  } else {
    links.push({ id: `devices>${entry}`, from: 'devices', to: entry, tone: 'info', flow: 'calm', back: true });
  }
  servers.forEach((name, i) => {
    const id = `server:${name}`;
    const ms = measured ? a.times[i] : undefined;
    nodes.push({
      id,
      col: 3,
      icon: 'server',
      label: name,
      sub: ms === undefined ? (i > 0 && f.pair === 'fallback' ? 'backup' : undefined) : `${ms < 1 ? '<1' : ms.toFixed(0)} ms`,
      tone: encrypted ? 'success' : 'warning',
    });
    links.push({
      id: `router>${id}:${encrypted ? 'encrypted' : 'plain'}`,
      from: 'router',
      to: id,
      tone: encrypted ? 'success' : 'warning',
      // a backup is asked only when the first one fails
      flow: elsewhere || (i > 0 && f.pair === 'fallback') ? 'none' : 'calm',
      back: true,
      label: i > 0 ? undefined : encrypted ? 'encrypted' : 'readable',
    });
  });
  // a device that has its own DNS server set, like many TVs
  if (!f.devices.own) {
    nodes.push({ id: 'stubborn', col: 0, icon: 'plug', label: 'Has its own DNS', tone: 'warning' });
    if (f.intercept) {
      links.push({
        id: `stubborn>${entry}`,
        from: 'stubborn',
        to: entry,
        tone: 'warning',
        flow: 'calm',
        back: true,
        label: 'caught',
      });
    } else {
      nodes.push({ id: 'theirs', col: 3, icon: 'server', label: 'Its own server', sub: 'you can’t see it', tone: 'muted' });
      links.push({ id: 'stubborn>theirs', from: 'stubborn', to: 'theirs', tone: 'warning', flow: 'calm', back: true });
    }
  }
  const list = new Intl.ListFormat('en', { type: 'disjunction' }).format(
    servers.map((s) => (f.mode === 'auto' ? 'your provider’s DNS' : s)),
  );
  const text = [
    elsewhere
      ? 'Your devices ask your own server and not this router.'
      : `${a.adguard === undefined ? 'The router answers what it remembers' : 'AdGuard Home stops the names on its lists, and the router answers what it remembers'}. It asks ${list} for the rest.`,
    encrypted ? 'Your internet provider can’t read those lookups.' : 'Your internet provider can read those lookups.',
    f.devices.own
      ? ''
      : f.intercept
        ? 'A device with its own DNS server is caught and answered here too.'
        : 'A device with its own DNS server goes around the router.',
  ];
  return { nodes, links, text: text.filter((t) => t !== '').join(' ') };
}
