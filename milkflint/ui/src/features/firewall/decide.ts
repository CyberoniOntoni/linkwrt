// Which rule decides about a connection, in the order in which fw4 asks (its ruleset template): the
// rules from any zone, then the zone's own rules in file order, then the zones' forwardings, then the
// port forwards, then the policy. A rule that also looks at something this test does not know (an
// address, a time) is not taken as the answer: it is named beside it.
import { isInternetZone, portError, portsOverlap, type Family, type FirewallConfig, type Redirect, type Rule } from './model';

export const ROUTER = '@router';

export interface Packet {
  /** the zone it comes from */
  from: string;
  /** ROUTER, or the zone it wants to reach */
  to: string;
  proto: 'tcp' | 'udp';
  port: number;
  family: Exclude<Family, 'any'>;
}

export interface Verdict {
  allowed: boolean;
  by: 'rule' | 'zones' | 'forward' | 'policy';
  /** the rule's or the port forward's name */
  name: string | undefined;
  /** a port forward: where it goes; undefined address is the router itself */
  redirect?: Redirect;
  /** rules that may decide first, for some addresses or at some times */
  maybe: string[];
}

const familyFits = (f: Family, p: Packet): boolean => f === 'any' || f === p.family;
const protoFits = (protos: readonly string[], p: Packet): boolean =>
  protos.length === 0 || protos.includes('all') || protos.includes(p.proto);

function portFits(ports: readonly string[], port: number): boolean {
  const not = ports.filter((x) => x.startsWith('!')).map((x) => x.replace(/^!\s*/, ''));
  const yes = ports.filter((x) => !x.startsWith('!'));
  const hits = (x: string): boolean => portError(x) === undefined && portsOverlap(x, String(port));
  return !not.some(hits) && (yes.length === 0 || yes.some(hits));
}

/** What a rule looks at that this test cannot know. */
const narrowed = (r: Rule): boolean =>
  r.srcIp.length + r.srcMac.length + r.srcPort.length + r.destIp.length + r.icmpTypes.length > 0 ||
  r.limit !== undefined ||
  r.schedule !== undefined ||
  r.extra.some((o) => !['log', 'log_limit', 'limit_burst', 'counter', 'comment', '_name'].includes(o));

function askRules(rules: readonly Rule[], p: Packet, port: number, maybe: string[]): Rule | undefined {
  for (const r of rules) {
    if (!r.enabled || !['ACCEPT', 'REJECT', 'DROP'].includes(r.target)) continue;
    if (!familyFits(r.family, p) || !protoFits(r.proto, p) || !portFits(r.destPort, port)) continue;
    if (narrowed(r)) maybe.push(r.name ?? r.label);
    else return r;
  }
  return undefined;
}

/** The port forward that takes it, before any rule is asked (IPv4 only: a device's IPv6 address is reached as it is). */
function redirectOf(cfg: FirewallConfig, p: Packet): Redirect | undefined {
  if (p.family !== 'ipv4' || p.to !== ROUTER) return undefined;
  return cfg.redirects.find(
    (r) =>
      r.enabled &&
      r.target === 'DNAT' &&
      r.src === p.from &&
      r.srcIp.length === 0 &&
      r.extra.length === 0 &&
      protoFits(r.proto, p) &&
      (r.srcDport === undefined || portFits([r.srcDport], p.port)),
  );
}

export function decide(cfg: FirewallConfig, p: Packet): Verdict {
  const maybe: string[] = [];
  const redirect = redirectOf(cfg, p);
  // behind a port forward the rules see the device's port
  const inner = redirect?.destPort === undefined ? NaN : Number(redirect.destPort);
  const port = Number.isInteger(inner) ? inner : p.port;
  const to = redirect === undefined ? p.to : redirect.destIp === undefined ? ROUTER : (redirect.dest ?? p.to);
  const here = (r: Rule): boolean => (to === ROUTER ? r.dest === undefined : r.dest === to || r.dest === '*');
  const rule =
    askRules(
      cfg.rules.filter((r) => r.src === '*' && here(r)),
      p,
      port,
      maybe,
    ) ??
    askRules(
      cfg.rules.filter((r) => r.src === p.from && here(r)),
      p,
      port,
      maybe,
    );
  if (rule !== undefined) return { allowed: rule.target === 'ACCEPT', by: 'rule', name: rule.name ?? rule.label, maybe };
  const accepted =
    to !== ROUTER &&
    cfg.forwardings.some(
      (f) => f.enabled && (f.src === p.from || f.src === '*') && (f.dest === to || f.dest === '*') && familyFits(f.family, p),
    );
  if (accepted && redirect === undefined) return { allowed: true, by: 'zones', name: undefined, maybe };
  if (redirect !== undefined) return { allowed: true, by: 'forward', name: redirect.name ?? redirect.label, redirect, maybe };
  const zone = cfg.zones.find((z) => z.name === p.from && z.enabled);
  const policy =
    to === ROUTER
      ? (zone?.input ?? cfg.defaults.input)
      : to === p.from && zone !== undefined
        ? zone.forward
        : cfg.defaults.forward;
  return { allowed: policy === 'ACCEPT', by: 'policy', name: undefined, maybe };
}

/** One connection that a rule is about, to try it with; none where a port says nothing about it. */
export function packetOf(r: Rule, cfg: FirewallConfig): Packet | undefined {
  const proto =
    r.proto.length === 0 || r.proto.includes('all') || r.proto.includes('tcp')
      ? 'tcp'
      : r.proto.includes('udp')
        ? 'udp'
        : undefined;
  if (proto === undefined || r.src === undefined) return undefined;
  const wan = cfg.zones.find(isInternetZone)?.name;
  const lan = cfg.zones.find((z) => !isInternetZone(z))?.name;
  const from = r.src === '*' ? wan : r.src;
  const to = r.dest === undefined ? ROUTER : r.dest === '*' ? (from === wan ? lan : wan) : r.dest;
  if (from === undefined || to === undefined) return undefined;
  const first = r.destPort.find((x) => portError(x) === undefined);
  return {
    from,
    to,
    proto,
    port: first === undefined ? 443 : Number(first.split(/[-:]/)[0]),
    // from the internet, only IPv6 has the address of a device at home
    family: r.family !== 'any' ? r.family : from === wan && to !== ROUTER ? 'ipv6' : 'ipv4',
  };
}
