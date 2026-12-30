// Port forwards as a file, and back. A file can come from anywhere, so each forward in it has
// to pass the checks of the editor. Every port (DMZ), and the router itself, are left to a person.
import { z } from 'zod';
import type { Change } from '@/lib/api/uci';
import type { FirewallData } from '../firewall/api';
import { isDmz, isInternetForward, type Redirect, wanZone } from '../firewall/model';
import { type ForwardForm, forwardChanges, formOf, ROUTER, toProto } from './forward-form';
import { validate } from './validate';

const MOST = 500;
const text = z.string().max(200);
const entry = z.object({
  name: text.default(''),
  proto: z.enum(['tcp', 'udp', 'tcp udp']).default('tcp udp'),
  port: text.default(''),
  to: text.default('router'),
  to_port: text.default(''),
  from: text.default(''),
  loopback: z.boolean().default(true),
  enabled: z.boolean().default(true),
  every_port: z.boolean().default(false),
});
export type Entry = z.output<typeof entry>;
const file = z.object({ port_forwards: z.array(entry).max(MOST) });

export function exportForwards(data: FirewallData): string {
  const list = data.cfg.redirects
    .filter((r) => isInternetForward(r, data.cfg))
    .map((r): Entry => ({
      name: r.name ?? '',
      proto: toProto(r.proto),
      port: r.srcDport ?? '',
      to: r.destIp ?? 'router',
      to_port: r.destPort ?? '',
      from: r.srcIp.join(' '),
      loopback: r.reflection,
      enabled: r.enabled,
      every_port: isDmz(r),
    }));
  return `${JSON.stringify({ port_forwards: list }, null, 2)}\n`;
}

export function parseForwards(raw: string): Entry[] | undefined {
  try {
    const got = file.safeParse(JSON.parse(raw));
    return got.success ? got.data.port_forwards : undefined;
  } catch {
    return undefined;
  }
}

export interface PlanRow {
  entry: Entry;
  kind: 'new' | 'same' | 'left';
  /** why it is left out */
  why?: string;
  form: ForwardForm;
}

function sameAs(r: Redirect, f: ForwardForm): boolean {
  return (
    r.target === 'DNAT' &&
    r.src === f.src &&
    r.srcDport === f.extPort &&
    (r.destIp ?? ROUTER) === f.ip &&
    (r.destPort ?? r.srcDport) === (f.intPort === '' ? f.extPort : f.intPort) &&
    toProto(r.proto) === f.proto &&
    r.srcIp.join(' ') === f.srcIp
  );
}

export function planForwards(entries: readonly Entry[], data: FirewallData): PlanRow[] {
  // the ones before it in the file count too: two can want the same port
  const redirects = [...data.cfg.redirects];
  return entries.map((e, i) => {
    const form: ForwardForm = {
      ...formOf(undefined, data),
      name: e.name.trim(),
      proto: e.proto,
      extPort: e.port.trim(),
      ip: e.to === 'router' ? ROUTER : e.to.trim(),
      intPort: e.to_port.trim(),
      srcIp: e.from.trim(),
      reflection: e.loopback,
      src: wanZone(data.cfg)?.name ?? 'wan',
      reserve: false,
    };
    if (e.every_port) return { entry: e, kind: 'left', why: 'Opens every port. Add it by hand.', form };
    if (redirects.some((r) => sameAs(r, form))) return { entry: e, kind: 'same', form };
    const errors = validate(form, undefined, { ...data, cfg: { ...data.cfg, redirects } });
    if (errors.routerConfirmed !== undefined)
      return { entry: e, kind: 'left', why: 'Opens a service of the router. Add it by hand.', form };
    const why = Object.values(errors)[0];
    if (why !== undefined) return { entry: e, kind: 'left', why, form };
    redirects.push({
      section: `import-${String(i)}`,
      label: form.name,
      name: form.name,
      enabled: e.enabled,
      target: 'DNAT',
      src: form.src,
      dest: undefined,
      srcIp: form.srcIp === '' ? [] : [form.srcIp],
      srcDport: form.extPort,
      destIp: form.ip === ROUTER ? undefined : form.ip,
      destPort: form.intPort === '' ? undefined : form.intPort,
      proto: form.proto.split(' '),
      reflection: form.reflection,
      family: 'any',
      extra: [],
    });
    return { entry: e, kind: 'new', form };
  });
}

export function importChanges(rows: readonly PlanRow[], data: FirewallData): Change[] {
  return rows
    .filter((r) => r.kind === 'new')
    .flatMap((r) =>
      forwardChanges(r.form, undefined, data).map((c) =>
        c.op === 'add' && !r.entry.enabled ? { ...c, values: { ...c.values, enabled: '0' } } : c,
      ),
    );
}
