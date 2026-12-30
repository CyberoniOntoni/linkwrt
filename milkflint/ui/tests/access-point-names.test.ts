// In access point mode the names and addresses come from the main router's
// network (features/clients/bin/lan-names): how they join what the router has.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hintName, withFound } from '../src/lib/api/network.ts';

test('a device that the router knows nothing of gets its name and address', () => {
  const out = withFound({}, { 'bc:24:11:00:00:01': { ips: ['192.168.1.3'], name: 'technitium.home.arpa' } });
  assert.deepEqual(out, { 'BC:24:11:00:00:01': { name: 'technitium.home.arpa', ipaddrs: ['192.168.1.3'] } });
  assert.equal(hintName(out['BC:24:11:00:00:01']), 'technitium');
});

test('what the router has itself goes first, and nothing is there twice', () => {
  const out = withFound(
    { 'BC:24:11:00:00:01': { name: 'mine', ipaddrs: ['192.168.1.3'], ip6addrs: ['fd00::3'] } },
    { 'bc:24:11:00:00:01': { ips: ['192.168.1.3', '192.168.1.4'], name: 'theirs.lan' } },
  );
  assert.deepEqual(out['BC:24:11:00:00:01'], { name: 'mine', ipaddrs: ['192.168.1.3', '192.168.1.4'], ip6addrs: ['fd00::3'] });
});

test('a device on a VLAN that passes through keeps the name of its network', () => {
  const out = withFound({}, { 'bc:24:11:00:00:02': { ips: ['192.168.20.9'], name: 'lamp.lan', network: 'iot' } });
  assert.equal(out['BC:24:11:00:00:02']?.network, 'iot');
});

test('without a name there is only the address', () => {
  assert.deepEqual(withFound({}, { 'bc:24:11:00:00:01': { ips: ['192.168.1.9'], name: null } }), {
    'BC:24:11:00:00:01': { ipaddrs: ['192.168.1.9'] },
  });
});
