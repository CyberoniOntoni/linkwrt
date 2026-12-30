// Send Through a VPN, with the kill switch: does one packet get past the tunnel while a line drops, the
// router moves to another line, a service restarts, or the power goes? A phone and a laptop never stop
// sending. The internet counts what comes from the phone and not out of the tunnel: that has to be 0. The
// laptop is not in the VPN, and shows that the line and the counting work. milkflint/router-tests/leak-network
// has the map.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { secondPortChanges } from '@/features/internet/second-port';
import { ensureMwan3Running } from '@/features/modem/api';
import { loadClient } from '@/features/vpn-client/api';
import { type ClientForm, fromConf, toChanges } from '@/features/vpn-client/model';
import { getBuiltinPorts } from '@/lib/api/network';
import { getConfig } from '@/lib/api/uci';
import { newKeys, parseConf } from '@/lib/api/wireguard';
import { MAC, startRouter, until } from './router.ts';

const THROUGH_VPN = '10.64.0.2';
const router = await startRouter();
const { sh, addressOf } = router;
const client = await newKeys();

sh(`mkdir -p /etc/leak && umask 077 && wg genkey >/etc/leak/server.key
  echo '${client.publicKey}' >/etc/leak/client.pub
  cp /repo/milkflint/router-tests/leak-send /etc/leak/send
  cp /repo/milkflint/router-tests/leak-network /etc/init.d/leak-network
  chmod 755 /etc/init.d/leak-network
  echo '{"model":{"id":"test","name":"Test"},"network":{"lan":{"ports":["lan1","lan2","lan3"],"protocol":"static"},"wan":{"device":"wan0","protocol":"dhcp"}}}' >/etc/board.json
  section=$(uci show network | sed -n "s/^network\\.\\(.*\\)\\.name='br-lan'$/\\1/p")
  uci add_list network.$section.ports=lan3
  uci add_list network.lan.ip6addr=2001:db8:5::1/64
  uci add_list network.wan.ip6addr=2001:db8:1::2/64
  uci set network.wan.ip6gw=2001:db8:1::1
  uci add_list network.wan.dns=203.0.113.1
  uci set network.wan.force_link=0 # as with an automatic address: no cable, no line
  uci commit network
  uci set firewall.@defaults[0].flow_offloading=1 # as on a new router; Docker's kernel on a Mac has none
  fw4 check >/dev/null 2>&1 || uci set firewall.@defaults[0].flow_offloading=0
  uci commit firewall
  fw4 reload 2>/dev/null
  /etc/init.d/leak-network enable
  /etc/init.d/leak-network start
  ubus call network reload`);

const conf = parseConf(`[Interface]
PrivateKey = ${client.privateKey}
Address = ${THROUGH_VPN}/32
DNS = 10.64.0.1

[Peer]
PublicKey = ${sh('wg pubkey </etc/leak/server.key').trim()}
AllowedIPs = 0.0.0.0/0
PersistentKeepalive = 5
Endpoint = 203.0.113.1:51820`);
assert.ok(!('error' in conf));

async function save(edit: (form: ClientForm) => ClientForm): Promise<void> {
  const data = await loadClient();
  await router.save(toChanges(edit(data.form), data));
}

interface Seen {
  /** What the phone sent and the internet saw outside the tunnel, a line for each kind. */
  leaks: string[];
  tunnel: number;
  laptop: number;
}
function seen(): Seen {
  const out: Seen = { leaks: [], tunnel: 0, laptop: 0 };
  for (const provider of ['internet', 'second']) {
    const sets = sh(`ip netns exec ${provider} nft list table inet watch`);
    for (const [, way = '', from = '', to = '', proto = '', packets = ''] of sets.matchAll(
      /"(\w+)" \. ([\da-f.:]+) \. ([\da-f.:]+)(?: \. ([\w-]+))? counter packets (\d+)/g,
    )) {
      if (to === '198.51.100.98') out.laptop += Number(packets);
      else if (way === 'wg0') out.tunnel += Number(packets);
      else out.leaks.push(`${packets} ${proto === '' ? 'IPv6' : proto} packets to ${to} from ${from}, at the ${provider} side`);
    }
  }
  const lookups = sh(`grep -c 'query.*phone\\.example' /tmp/leak/provider-dns || true`).trim();
  if (lookups !== '0' && lookups !== '') out.leaks.push(`${lookups} lookups at the DNS server of the provider`);
  return out;
}
/** Forgets what the internet saw. */
const forget = (): string =>
  sh(`for net in internet second; do for set in packets packets6; do ip netns exec $net nft flush set inet watch $set; done; done
    : >/tmp/leak/provider-dns`);
const sent = (): number => Number(sh('cat /tmp/leak/sent-phone'));
const inTunnel = (): boolean => addressOf('phone') === THROUGH_VPN;

/** Runs it while the devices send, waits until the phone has the VPN again, and looks at what the internet saw. */
async function noLeak(what: () => unknown, seconds = 60): Promise<void> {
  forget();
  const before = sent();
  await what();
  await until('the phone goes through the VPN again', inTunnel, seconds);
  await sleep(1000);
  const { leaks, tunnel, laptop } = seen();
  assert.deepEqual(leaks, []);
  assert.ok(sent() > before, 'the phone sent all the time');
  assert.ok(tunnel > 0, 'the VPN server got packets of the phone');
  assert.ok(laptop > 0, 'the internet got packets of the laptop');
}

test('the phone goes through the VPN, and the laptop does not', async () => {
  // before there is a VPN, the watch has to see the phone
  await until('the watch sees the phone', () => seen().leaks.length >= 5, 30);
  await save((form) => ({ ...fromConf(form, conf), enabled: true, who: 'only', macs: [MAC.phone], killSwitch: true }));
  await until('the phone goes through the VPN', inTunnel, 60);
  await noLeak(() => sleep(3000));
});

test('the tunnel stops and starts', () =>
  noLeak(async () => {
    sh('ifdown wg_out');
    await sleep(3000);
    sh('ifup wg_out');
  }));

test('the VPN server is gone for a while', () =>
  noLeak(async () => {
    sh('ip -n internet link set wg0 down');
    sh('ifup wg_out');
    await sleep(35_000); // the router looks every 30 seconds
    sh('ip -n internet link set wg0 up');
  }, 90));

test('the cable of the internet port is out for a while', () =>
  noLeak(async () => {
    sh('ip -n internet link set eth0 down');
    await sleep(4000);
    sh('ip -n internet link set eth0 up; ip -n internet addr replace 2001:db8:1::1/64 dev eth0 nodad');
  }));

test('the cable is loose: ten times out and in', () =>
  noLeak(async () => {
    for (let i = 0; i < 10; i++) {
      sh('ip -n internet link set eth0 down');
      await sleep(300);
      sh('ip -n internet link set eth0 up; ip -n internet addr replace 2001:db8:1::1/64 dev eth0 nodad');
      await sleep(500);
    }
  }));

test('the internet connection starts again', () => noLeak(() => sh('ifdown wan; sleep 1; ifup wan')));
test('the firewall reloads', () => noLeak(() => sh('for i in 1 2 3; do fw4 reload; done')));
test('the firewall restarts', () => noLeak(() => sh('for i in 1 2 3; do /etc/init.d/firewall restart; done')));
test('the network restarts', () => noLeak(() => sh('/etc/init.d/network restart')));
test('the VPN service and the DNS server restart', () =>
  noLeak(() => sh('/etc/init.d/milkflint-vpn restart; /etc/init.d/dnsmasq restart')));
test('a save of the VPN page', () => noLeak(() => save((form) => ({ ...form, keepalive: form.keepalive === '5' ? '6' : '5' }))));

const status = (line: string): string => sh(`cat /var/run/mwan3track/${line}/STATUS 2>/dev/null || true`).trim();
test('a second line is added with Multi-WAN', () =>
  noLeak(async () => {
    const [network, firewall, mwan3] = await Promise.all([getConfig('network'), getConfig('firewall'), getConfig('mwan3')]);
    const ports = (await getBuiltinPorts()).map((p) => p.device);
    const result = secondPortChanges({ network, firewall, mwan3 }, ports, 'lan3');
    assert.ok(result.ok, result.ok ? '' : result.error);
    await router.save(result.changes);
    await ensureMwan3Running();
    await until('both lines are up', () => status('wan') === 'online' && status('wan2') === 'online', 90);
  }));

test('the router moves to the second line, and back', async () => {
  await noLeak(async () => {
    sh('ip -n internet link set eth0 down');
    await until('the laptop uses the second line', () => addressOf('laptop')?.startsWith('10.99.') === true, 60);
  }, 200);
  await noLeak(async () => {
    sh('ip -n internet link set eth0 up; ip -n internet addr replace 2001:db8:1::1/64 dev eth0 nodad');
    await until('the laptop uses the main line', () => addressOf('laptop') === '203.0.113.2', 120);
  }, 200);
});

test('a power cut: nothing of the phone leaves while the router starts', async () => {
  await router.restart();
  await until('the phone goes through the VPN again', inTunnel, 120);
  const { leaks, laptop } = seen();
  assert.deepEqual(leaks, []);
  assert.ok(laptop > 0);
});

test('without the kill switch, the watch does see the phone', async () => {
  await save((form) => ({ ...form, killSwitch: false }));
  await until('the phone goes through the VPN', inTunnel, 60);
  forget();
  sh('ifdown wg_out');
  await until('the watch sees the phone', () => seen().leaks.length > 0, 60);
});
