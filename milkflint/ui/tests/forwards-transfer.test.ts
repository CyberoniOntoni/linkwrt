// Port forwards as a file: out, back in, and what a file may not do (issue 108).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FirewallData } from '@/features/firewall/api';
import { exportForwards, importChanges, parseForwards, planForwards } from '@/features/port-forwards/transfer';

const forward = (over: object): object => ({
  section: 'a',
  label: 'Plex',
  name: 'Plex',
  enabled: true,
  target: 'DNAT',
  src: 'wan',
  dest: 'lan',
  srcIp: [],
  srcDport: '32400',
  destIp: '192.168.1.20',
  destPort: '32400',
  proto: ['tcp'],
  reflection: true,
  family: 'any',
  extra: [],
  ...over,
});
const data = (redirects: object[]): FirewallData =>
  ({
    cfg: {
      zones: [
        { name: 'lan', networks: ['lan'], masq: false },
        { name: 'wan', networks: ['wan'], masq: true },
      ],
      redirects,
    },
    routerIp: '192.168.1.1',
    networks: [{ name: 'lan', zone: 'lan', ipv4: { address: '192.168.1.1', prefix: 24 } }],
    devices: [],
    sections: [],
  }) as unknown as FirewallData;
const entries = (list: object[]): NonNullable<ReturnType<typeof parseForwards>> => {
  const got = parseForwards(JSON.stringify({ port_forwards: list }));
  assert.ok(got);
  return got;
};

test('what goes out comes back the same on an empty router, and is not added twice', () => {
  const game = { section: 'b', name: 'Game', srcDport: '27015-27030', destPort: undefined, proto: ['udp'], enabled: false };
  const full = data([forward({}), forward(game)]);
  const file = parseForwards(exportForwards(full));
  assert.ok(file);
  const rows = planForwards(file, data([]));
  assert.deepEqual(
    rows.map((r) => r.why ?? r.kind),
    ['new', 'new'],
  );
  const changes = importChanges(rows, data([]));
  assert.equal(changes.length, 2);
  const [first, second] = changes.map((c) => (c.op === 'add' ? c.values : {}));
  assert.deepEqual([first?.['src_dport'], first?.['dest_ip'], first?.['enabled']], ['32400', '192.168.1.20', undefined]);
  assert.equal(second?.['enabled'], '0');
  assert.deepEqual(
    planForwards(file, full).map((r) => r.kind),
    ['same', 'same'],
  );
});

test('a file cannot open every port, the router itself, or an address elsewhere', () => {
  const rows = planForwards(
    entries([
      { name: 'dmz', to: '192.168.1.20', every_port: true },
      { name: 'login', port: '443', to: 'router' },
      { name: 'router', port: '443', to: '192.168.1.1' },
      { name: 'elsewhere', port: '80', to: '10.9.9.9' },
      { name: 'odd', port: '80; reboot', to: '192.168.1.20' },
      { name: 'two\nlines', port: '81', to: '192.168.1.20' },
      { name: 'from', port: '82', to: '192.168.1.20', from: 'nonsense' },
    ]),
    data([]),
  );
  assert.deepEqual(
    rows.map((r) => r.kind),
    Array(7).fill('left'),
  );
  assert.deepEqual(importChanges(rows, data([])), []);
});

test('two that want the same port: the first one gets it', () => {
  const rows = planForwards(
    entries([
      { name: 'one', port: '8080', to: '192.168.1.20' },
      { name: 'two', port: '8000-9000', to: '192.168.1.21', proto: 'tcp' },
    ]),
    data([forward({})]),
  );
  assert.deepEqual(
    rows.map((r) => r.kind),
    ['new', 'left'],
  );
});

test('another file is refused', () => {
  for (const raw of ['', '[]', '{"port_forwards":"x"}', '{"port_forwards":[{"port":80}]}', 'config redirect'])
    assert.equal(parseForwards(raw), undefined);
});
