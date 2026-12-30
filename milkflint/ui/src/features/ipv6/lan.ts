// What devices at home get of IPv6. The switch on the Internet page and Off on the IPv6 page
// both use it: with only the internet port off, devices would keep local IPv6 addresses.
import { z } from 'zod';
import { type Change, list, type Section, str } from '@/lib/api/uci';
import { call } from '@/lib/ubus';

/** The router gives out IPv6 on the LAN, or passes on the provider's. Without the options, OpenWrt does not. */
export function lanGivesIpv6(dhcp: readonly Section[]): boolean {
  const lan = lanSection(dhcp);
  const on = (option: string): boolean => ['server', 'relay', 'hybrid'].includes(str(lan, option) ?? '');
  return on('ra') || on('dhcpv6');
}

function lanSection(dhcp: readonly Section[]): Section | undefined {
  return dhcp.find((s) => s['.type'] === 'dhcp' && str(s, 'interface') === 'lan');
}

/** For the LAN when the IPv6 switch turns: nothing when it already is that way, or when there is no DHCP for the LAN. */
export function lanIpv6Changes(on: boolean, dhcp: readonly Section[]): Change[] {
  const lan = lanSection(dhcp);
  if (lan === undefined || lanGivesIpv6(dhcp) === on) return [];
  const values = on
    ? { ra: 'server', dhcpv6: list(lan, 'ra_flags').includes('none') ? 'disabled' : 'server', ndp: 'disabled' }
    : { ra: 'disabled', dhcpv6: 'disabled', ndp: 'disabled' };
  const changes: Change[] = [{ op: 'set', config: 'dhcp', section: lan['.name'], values }];
  // the other end of Pass-through
  if (!on && dhcp.some((s) => s['.name'] === 'wan6')) changes.push({ op: 'delete', config: 'dhcp', section: 'wan6' });
  return changes;
}

/** The service that gives out IPv6 follows the settings. */
export async function syncIpv6(): Promise<void> {
  const r = await call('milkflint.ipv6', 'sync', {}, z.object({ ok: z.boolean(), error: z.string().optional() }));
  if (!r.ok) throw new Error(r.error ?? 'Could not apply IPv6 on the LAN.');
}
