// What a port forward may hold: the same for the editor and for a file that is imported.
import { type FirewallData, zoneForIp } from '../firewall/api';
import { splitList } from '../firewall/forms';
import { isAddress, isDmz, isIpv4, isShortName, portError, portsOverlap, protosOverlap, type Redirect } from '../firewall/model';
import { type ForwardForm, ROUTER } from './forward-form';

/** The router's own services: a forward to the router on these ports opens them, its login among them. */
const routerServices: readonly { port: string; label: string }[] = [
  { port: '22', label: 'SSH' },
  { port: '53', label: 'DNS' },
  { port: '80', label: 'web interface' },
  { port: '443', label: 'web interface' },
];

/** Which of the router's services a forward reaches: none for a device, or while its port isn't valid yet. */
export function servicesReached(f: ForwardForm): string[] {
  const port = f.intPort === '' ? f.extPort : f.intPort;
  if (f.ip !== ROUTER || f.dmz || portError(port) !== undefined) return [];
  return [...new Set(routerServices.filter((s) => portsOverlap(s.port, port)).map((s) => s.label))];
}

export function validate(
  f: ForwardForm,
  original: Redirect | undefined,
  data: FirewallData,
): Partial<Record<keyof ForwardForm, string>> {
  const e: Partial<Record<keyof ForwardForm, string>> = {};
  if (!isShortName(f.name)) e.name = 'A short name, e.g. Minecraft server.';
  if (f.ip === '') e.ip = 'Choose the device it goes to.';
  else if (f.ip !== ROUTER && (!isIpv4(f.ip) || zoneForIp(data, f.ip) === undefined))
    e.ip = 'An IPv4 address on one of your networks, e.g. 192.168.1.20.';
  else if (f.ip === data.routerIp || data.networks.some((n) => n.ipv4?.address === f.ip))
    e.ip = 'That’s the router. Choose “This router” instead.';
  // every port to the router: its login, DNS and the rest, accepted from wherever the forward comes from
  if (f.dmz && f.ip === ROUTER) e.dmz = 'The router can’t be the DMZ.';
  if (servicesReached(f).length > 0 && !f.routerConfirmed) e.routerConfirmed = 'Check to confirm.';
  if (!f.dmz) {
    const ext = portError(f.extPort);
    if (ext !== undefined) e.extPort = ext;
    const int = f.intPort === '' ? undefined : portError(f.intPort);
    if (int !== undefined) e.intPort = int;
    if (ext === undefined) {
      const clash = data.cfg.redirects.find(
        (o) =>
          o.section !== original?.section &&
          o.enabled &&
          o.src === f.src &&
          o.target === 'DNAT' &&
          (isDmz(o)
            ? false
            : o.srcDport !== undefined && portsOverlap(o.srcDport, f.extPort) && protosOverlap(o.proto, f.proto.split(' '))),
      );
      if (clash !== undefined) e.extPort = `Already forwarded by “${clash.name ?? clash.label}”.`;
    }
  } else if (!f.dmzConfirmed) {
    e.dmzConfirmed = 'Check to confirm.';
  }
  const from = splitList(f.srcIp);
  if (from.length > 1) e.srcIp = 'One address or network. For several, add a firewall rule.';
  else if (from[0] !== undefined && !isAddress(from[0]))
    e.srcIp = `“${from[0]}” isn’t an address or network like 203.0.113.7 or 203.0.113.0/24.`;
  return e;
}
