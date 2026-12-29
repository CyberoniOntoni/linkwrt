// Firewall Log on LinkUI, whose OpenWrt has no log program of the images: what the firewall drops
// from the internet is logged and what it lets in is not, a mistake never takes the firewall down,
// and off leaves nothing behind.
//
// Not tested here: that the kernel writes the line. It does not for a container, so a line is put
// in the log by hand, and the counters of the rules say which packets they saw.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadLogEvents, loadLogSettings, loadLogStatus, syncLog, toChanges } from '@/features/firewall-log/api';
import { startRouter, until } from './router.ts';

const router = await startRouter();
// as LinkUI's first start does
router.sh(
  'uci set milkflint.firewalllog=firewalllog; uci set milkflint.firewalllog.enabled=0; uci set milkflint.geoip=geoip; uci set milkflint.geoip.auto=0; uci commit milkflint',
);
router.sh('touch /usr/share/milkflint/addon; /etc/init.d/rpcd reload; sleep 2; mkdir -p /usr/share/nftables.d/chain-post');

const chain = (name: string): string => router.sh(`nft list chain inet fw4 ${name}`);
const rules = (): number => Number(router.sh('nft list table inet fw4 | grep -c INFRA_PORT || true'));
/** How many packets the log rules saw. */
const seen = (): number =>
  [...router.sh('nft list table inet fw4').matchAll(/counter packets (\d+) bytes \d+ log prefix "INFRA/g)].reduce(
    (sum, [, n]) => sum + Number(n),
    0,
  );
const knock = (port: number): void => {
  router.sh(`ip netns exec internet uclient-fetch -q -T 1 -O /dev/null http://203.0.113.2:${String(port)}/ || true`);
};
const query = { verdict: 'blocked', protocol: 'all', search: '' } as const;

async function save(change: { enabled?: boolean; other?: boolean; ipv6?: boolean }): Promise<void> {
  const now = await loadLogSettings(true);
  assert.ok(now);
  await router.save(toChanges({ ...now, ...change }));
  await syncLog();
}

test('it is off until one turns it on', async () => {
  assert.deepEqual(await loadLogSettings(true), {
    own: true,
    enabled: false,
    mode: 'verdict',
    ipv6: true,
    other: false,
    geoAuto: false,
  });
  assert.equal(rules(), 0);
});

test('on: a packet from the internet that the firewall drops is seen, and one that it lets in is not', async () => {
  await save({ enabled: true });
  assert.equal(rules(), 8);
  assert.match(chain('input_wan'), /INFRA_PORT_BLOCK[^]*jump (reject|drop)_from_wan/);
  assert.equal((await loadLogStatus()).rules, true);
  const before = seen();
  knock(8080);
  assert.ok(seen() > before, 'a dropped packet is counted');
  router.sh(
    "uci batch >/dev/null <<'U'\nadd firewall rule\nset firewall.@rule[-1].name='open'\nset firewall.@rule[-1].src='wan'\nset firewall.@rule[-1].proto='tcp'\nset firewall.@rule[-1].dest_port='8080'\nset firewall.@rule[-1].target='ACCEPT'\ncommit firewall\nU\nfw4 -q reload",
  );
  assert.equal(rules(), 8);
  const open = seen();
  knock(8080);
  assert.equal(seen(), open, 'a packet that is let in is not');
  assert.ok(router.online('laptop'));
});

test('UDP to the router is seen, and what goes to its whole network is not', () => {
  router.sh('ip -n internet route replace 224.0.0.0/4 dev eth0');
  const ask = (address: string): number => {
    const before = seen();
    router.sh(`ip netns exec internet nslookup -timeout=1 -retry=1 example.com ${address} >/dev/null 2>&1 || true`);
    return seen() - before;
  };
  assert.ok(ask('203.0.113.2') > 0, 'to the router');
  // all devices of the network, the router too
  assert.equal(ask('224.0.0.1'), 0, 'to everybody');
});

test('the page shows the line', async () => {
  router.sh(
    "logger -p kern.info -t kernel 'INFRA_PORT_BLOCK: IN=wan0 OUT= SRC=198.51.100.80 DST=203.0.113.2 LEN=60 PROTO=TCP SPT=4242 DPT=3389 SYN'",
  );
  await until('the line is in the log', () => router.sh('cat /tmp/milkflint-firewall.log').includes('DPT=3389'));
  const { rows, total } = await loadLogEvents(query);
  assert.equal(total, 1);
  assert.equal(rows[0]?.source, '198.51.100.80');
  assert.equal(rows[0].port, 3389);
  assert.equal(rows[0].verdict, 'blocked');
  assert.notEqual(rows[0].time, '');
  assert.equal((await loadLogEvents({ ...query, search: '3390' })).total, 0);
  assert.equal((await loadLogEvents({ ...query, protocol: 'udp' })).total, 0);
});

test('other ports only when one asks for them', async () => {
  const before = seen();
  knock(12345);
  assert.equal(seen(), before);
  await save({ other: true, ipv6: false });
  assert.equal(rules(), 8);
  assert.doesNotMatch(router.sh('cat /usr/share/nftables.d/chain-post/input_wan/20-milkflint-log.nft'), /ip6/);
  knock(12345);
  assert.ok(seen() > 0);
});

test('a firewall that has a mistake of somebody else is not reloaded, and the log rules go out again', async () => {
  router.sh(
    'mkdir -p /usr/share/nftables.d/chain-post/input_lan; echo "this is no rule" >/usr/share/nftables.d/chain-post/input_lan/99-bad.nft',
  );
  await assert.rejects(save({ ipv6: true }), /did not accept/);
  assert.ok(router.online('laptop'));
  router.sh('rm -r /usr/share/nftables.d/chain-post/input_lan');
  await syncLog();
  assert.equal(rules(), 16);
});

test('it is there after a power cut', async () => {
  await router.restart();
  await until('the rules are there', () => rules() === 16);
  await until('the collector runs', () => router.sh('pgrep -f "[l]ogread.*INFRA_PORT_" || true').trim() !== '');
});

test('off leaves nothing behind', async () => {
  await save({ enabled: false, other: false });
  assert.equal(rules(), 0);
  assert.equal(router.sh('find /usr/share/nftables.d -name "*milkflint-log*"').trim(), '');
  await until('the collector stops', () => router.sh('pgrep -f "[l]ogread.*INFRA_PORT_" || true').trim() === '');
  assert.ok(router.online('laptop'));
});
