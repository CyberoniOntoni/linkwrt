// Send Through a VPN: which way the packets of a device go, with a real WireGuard server on the internet.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadClient } from '@/features/vpn-client/api';
import { type ClientForm, fromConf, removal, toChanges } from '@/features/vpn-client/model';
import { checkProfile, saveProfiles } from '@/features/vpn-client/profiles-api';
import { syncActiveProfile, type VpnProfile } from '@/features/vpn-client/profiles';
import { CLIENT } from '@/features/vpn-client/sections';
import { newKeys, parseConf, renewInterface } from '@/lib/api/wireguard';
import { type Device, MAC, startRouter, until } from './router.ts';

// What the web server on the internet sees.
const THROUGH_VPN = '10.64.0.2';
const DIRECTLY = '203.0.113.2';
// Each DNS server gives its own answer for every name. The router drops an answer from a reserved range.
const VPN_DNS = '11.0.0.1';
const NORMAL_DNS = '11.0.0.2';
// The router looks every 30 seconds if the server answers.
const NEXT_CHECK = 45;

const router = await startRouter();
const { sh, addressOf } = router;
const client = await newKeys();

sh(`cd /tmp && umask 077 && wg genkey >server.key
  ip -n internet link add wg0 type wireguard
  ip netns exec internet wg set wg0 listen-port 51820 private-key server.key peer '${client.publicKey}' allowed-ips ${THROUGH_VPN}
  rm server.key
  ip -n internet addr add 10.64.0.1/24 dev wg0
  ip -n internet link set wg0 up
  # The addresses in the VPN answer only in the tunnel.
  ip netns exec internet nft 'table inet vpn { chain in { type filter hook input priority 0; iifname eth0 ip daddr 10.64.0.0/24 counter drop; }; }'
  dns() { ip netns exec internet dnsmasq -C /dev/null -R -h -u root -z -a $1 -A /missing.invalid/ -A /#/$2 -q -8 $3 -x $3.pid; }
  dns 10.64.0.1 ${VPN_DNS} /tmp/vpn-dns
  dns 198.51.100.80 ${VPN_DNS} /tmp/public-dns
  dns 203.0.113.1 ${NORMAL_DNS} /tmp/normal-dns
  uci add_list network.wan.dns=203.0.113.1 && uci commit network && ubus call network reload`);

const conf = parseConf(`[Interface]
PrivateKey = ${client.privateKey}
Address = ${THROUGH_VPN}/32
DNS = 10.64.0.1

[Peer]
PublicKey = ${sh('ip netns exec internet wg show wg0 public-key').trim()}
AllowedIPs = 0.0.0.0/0
Endpoint = 203.0.113.1:51820`);
assert.ok(!('error' in conf));

/** Saves the page with these settings changed. */
async function save(edit: (form: ClientForm) => ClientForm): Promise<void> {
  const data = await loadClient();
  assert.ok(data.profiles);
  const form = edit(data.form);
  await saveProfiles(syncActiveProfile(data.profiles, form));
  await router.save(toChanges(form, data));
}

const goes = (device: Device, way: string, seconds?: number): Promise<void> =>
  until(`the internet sees ${device} as ${way}`, () => addressOf(device) === way, seconds);

const stopServer = (): string => sh('ip -n internet link set wg0 down');
const startServer = (): string => sh('ip -n internet link set wg0 up');
/** Stops the server, and starts the tunnel again: the VPN is dead at once then, and not after 3 minutes. */
async function loseServer(): Promise<void> {
  stopServer();
  sh('ifup wg_out');
  await until('the new tunnel is up, with no answer', () =>
    /\t0\n.*default dev wg_out/s.test(sh('wg show wg_out latest-handshakes; ip route show table 2100; true')),
  );
}
/** Waits until the router has looked again if the server answers. It sleeps between two looks. */
async function nextCheck(): Promise<void> {
  const service = `ubus call service list '{"name":"milkflint-vpn"}' | jsonfilter -e '@["milkflint-vpn"].instances.dead.pid'`;
  const sleeping = (): string => sh(`pgrep -P $(${service}) sleep || true`).trim();
  await until('the router sleeps', () => sleeping() !== '');
  const before = sleeping();
  await until('the router has looked again', () => !['', before].includes(sleeping()), NEXT_CHECK);
}

const asks = (device: Device, name: string, server: string): Promise<void> =>
  until(`${device} gets ${name} from ${server}`, () =>
    sh(`ip netns exec ${device} nslookup -type=a ${name} 192.168.1.1 || true`).includes(server),
  );

const [ROUTER = ''] = sh('uci get network.lan.ipaddr').trim().split('/');
assert.match(ROUTER, /^[0-9.]+$/);
const dnsRules = (): string =>
  sh('ip -4 rule; ip -6 rule')
    .split('\n')
    .filter((line) => /^89[678]:/.test(line))
    .join('\n');
const noVpnDns = (): boolean =>
  dnsRules() === '' &&
  sh('nft list table inet milkflint_vpn_dns 2>/dev/null || true') === '' &&
  !sh('ubus call service list \'{"name":"milkflint-vpn"}\'').includes('"dns":');

test('only the chosen device goes through the VPN', async () => {
  await goes('phone', DIRECTLY);
  await save((form) => ({ ...fromConf(form, conf), enabled: true, who: 'only', macs: [MAC.phone] }));
  // The page does this after a save with a new server. It also ignores that a new tunnel is not there yet.
  await renewInterface(CLIENT).catch(() => undefined);
  await goes('phone', THROUGH_VPN);
  assert.equal(addressOf('laptop'), DIRECTLY);
});

test('only the chosen device uses the DNS server of the VPN', async () => {
  sh('ip route add 10.0.0.0/8 via 203.0.113.1 dev wan0');
  await asks('phone', 'first.example', VPN_DNS);
  assert.match(sh('ip netns exec internet nft list table inet vpn'), /counter packets 0 /);
  await asks('phone', 'phone.example', VPN_DNS);
  await asks('laptop', 'laptop.example', NORMAL_DNS);
  assert.doesNotMatch(sh('cat /tmp/normal-dns'), /phone\.example/);
});

test('Multi-WAN does not send the lookups of a VPN device past the tunnel', async () => {
  sh('cp /etc/config/mwan3 /tmp/mwan3');
  // Multi-WAN leaves alone what has a route of its own.
  try {
    sh(`ip route del 10.0.0.0/8
      uci delete mwan3.wan.track_ip; uci add_list mwan3.wan.track_ip=203.0.113.1
      uci set mwan3.wan.reliability=1; uci commit mwan3
      /etc/init.d/mwan3 start`);
    await until('Multi-WAN uses the line', () => sh('mwan3 status').includes('interface wan is online'), 40);
    await asks('phone', 'multiwan.example', VPN_DNS);
    await asks('laptop', 'multiwan-laptop.example', NORMAL_DNS);
    assert.doesNotMatch(sh('cat /tmp/normal-dns'), /multiwan\.example/);
    assert.match(sh('ip netns exec internet nft list table inet vpn'), /counter packets 0 /);
  } finally {
    sh('/etc/init.d/mwan3 stop; mv /tmp/mwan3 /etc/config/mwan3; ip route replace 10.0.0.0/8 via 203.0.113.1 dev wan0');
  }
});

test('even with BusyBox ip the forwarder starts and the hotel never sees a lookup', async () => {
  sh(`mkdir -p /tmp/small && ln -s /bin/busybox /tmp/small/ip
    /etc/init.d/milkflint-vpn stop
    PATH=/tmp/small:$PATH /etc/init.d/milkflint-vpn start`);
  await asks('phone', 'busybox.example', VPN_DNS);
  assert.doesNotMatch(sh('cat /tmp/normal-dns'), /busybox\.example/);
  assert.match(sh('ip netns exec internet nft list table inet vpn'), /counter packets 0 /);
});

test('with IPv6 off the forwarder starts too', async () => {
  sh(`/etc/init.d/milkflint-vpn stop
    sysctl -w net.ipv6.conf.all.disable_ipv6=1
    ip -6 route flush table all
    /etc/init.d/milkflint-vpn start`);
  await asks('phone', 'no-ipv6.example', VPN_DNS);
  sh('sysctl -w net.ipv6.conf.all.disable_ipv6=0; /etc/init.d/network restart');
  await goes('phone', THROUGH_VPN, NEXT_CHECK);
});

test('a DNS server at home answers even if the tunnel is down', async () => {
  const home = ROUTER.replace(/[0-9]+$/, '102'); // the laptop
  sh(`ip netns exec laptop dnsmasq -C /dev/null -R -h -u root -z -a ${home} -A /#/${VPN_DNS} -x /tmp/home-dns.pid`);
  await save((form) => ({ ...form, dns: [home] }));
  await asks('phone', 'home.example', VPN_DNS);
  sh('ifdown wg_out');
  await asks('phone', 'home-down.example', VPN_DNS);
  sh('kill $(cat /tmp/home-dns.pid)');
  await save((form) => ({ ...form, dns: ['10.64.0.1'] }));
  sh('ifup wg_out');
  await goes('phone', THROUGH_VPN);
});

test('a new inside network takes only its own addresses out of the tunnel', () => {
  const uid = sh('id -u adguardvpn').trim();
  const update = 'ACTION=ifupdate INTERFACE=lan sh /etc/hotplug.d/iface/35-milkflint-vpn';
  const route = (address: string): string => sh(`ip -6 route get ${address} uid ${uid} ipproto udp dport 53`);
  sh(`ip addr add 2001:db8:1::1/64 dev br-lan nodad; ${update}`);
  assert.match(route('2001:db8:1::53'), /dev br-lan/);
  assert.match(route('2001:db8:2::53'), /dev wg_out/);
  sh(`ip addr del 2001:db8:1::1/64 dev br-lan; ${update}`);
  assert.match(route('2001:db8:1::53'), /dev wg_out/);
});

test('only the forwarder sends DNS through table 2100, even after a network restart', async () => {
  sh('/etc/init.d/network restart');
  await goes('phone', THROUGH_VPN, NEXT_CHECK);
  sh('ip route add 10.0.0.0/8 via 203.0.113.1 dev wan0');
  const uid = sh('id -u adguardvpn').trim();
  await until('the rules are back', () => (dnsRules().match(/^89[78]:/gm)?.length ?? 0) === 8);
  for (const family of ['-4', '-6']) {
    const rules = sh(`ip ${family} rule`);
    for (const proto of ['udp', 'tcp']) {
      const selector = `uidrange ${uid}-${uid}.*ipproto ${proto}.*dport 53`;
      assert.equal(rules.match(new RegExp(`897:.*${selector}.*lookup 2100`, 'g'))?.length, 1);
      assert.equal(rules.match(new RegExp(`898:.*${selector}.*unreachable`, 'g'))?.length, 1);
    }
  }
  await asks('phone', 'network-restart.example', VPN_DNS);
});

test('with the kill switch, nothing of the device leaves when the VPN stops', async () => {
  sh(
    `nft 'table inet watch { chain leaves { type filter hook postrouting priority 0; oifname wan0 ip saddr 192.168.1.101 counter; }; }'`,
  );
  stopServer();
  assert.equal(addressOf('phone'), undefined);
  await loseServer();
  await nextCheck();
  assert.equal(addressOf('phone'), undefined);
  sh('ifdown wg_out');
  assert.equal(addressOf('phone'), undefined);
  sh('PATH=/tmp/small:$PATH /etc/init.d/milkflint-vpn restart');
  assert.doesNotMatch(sh(`ip netns exec phone nslookup -type=a blocked.example ${ROUTER} || true`), /11\.0\.0\./);
  assert.doesNotMatch(sh('cat /tmp/normal-dns'), /blocked\.example/);
  assert.match(sh('nft list table inet watch'), /counter packets 0 /);
  assert.equal(addressOf('laptop'), DIRECTLY);
  startServer();
  sh('ifup wg_out');
  await goes('phone', THROUGH_VPN);
});

test('without the kill switch, the device stays in a VPN that works', async () => {
  await save((form) => ({ ...form, killSwitch: false }));
  await goes('phone', THROUGH_VPN);
  await nextCheck();
  assert.equal(addressOf('phone'), THROUGH_VPN);
});

test('without the kill switch, the device goes directly until the server is back', async () => {
  await loseServer();
  await goes('phone', DIRECTLY, NEXT_CHECK);
  await asks('phone', 'outage.example', NORMAL_DNS);
  sh('/etc/init.d/milkflint-vpn restart');
  await goes('phone', DIRECTLY, NEXT_CHECK);
  await asks('phone', 'restart.example', NORMAL_DNS);
  startServer();
  await goes('phone', THROUGH_VPN, NEXT_CHECK);
  await asks('phone', 'returned.example', VPN_DNS);
  assert.doesNotMatch(sh('cat /tmp/normal-dns'), /returned\.example/);
});

test('a public VPN DNS server cannot be reached directly while table 2100 is empty', async () => {
  await save((form) => ({ ...form, dns: ['198.51.100.80'] }));
  await asks('phone', 'public.example', VPN_DNS);
  stopServer();
  sh('ifdown wg_out');
  await until('the tunnel route is gone', () => !sh('ip route show table 2100 || true').includes('wg_out'));
  const uid = sh('id -u adguardvpn').trim();
  for (const proto of ['tcp', 'udp']) {
    const route = sh(`ip route get 198.51.100.80 uid ${uid} ipproto ${proto} dport 53 2>&1 || true`);
    assert.match(route, /unreachable|no route to host/i);
  }
  await until('fallthrough is in place', () => sh('ip rule').includes('899:'), NEXT_CHECK);
  await goes('phone', DIRECTLY, NEXT_CHECK);
  await asks('phone', 'public-outage.example', NORMAL_DNS);
  await save((form) => ({ ...form, killSwitch: true }));
  await until('no fallthrough', () => !sh('ip rule').includes('899:'));
  assert.doesNotMatch(sh(`ip netns exec phone nslookup -type=a closed.example ${ROUTER} || true`), /11\.0\.0\./);
  assert.doesNotMatch(sh('cat /tmp/normal-dns /tmp/public-dns'), /closed\.example/);
  startServer();
  sh('ifup wg_out');
  await goes('phone', THROUGH_VPN);
  await asks('phone', 'public-return.example', VPN_DNS);
});

test('with VPN DNS off, only the router answers', async () => {
  await save((form) => ({ ...form, useVpnDns: false }));
  await until('no VPN DNS rules, table or forwarder', noVpnDns);
  await goes('phone', THROUGH_VPN);
  await asks('phone', 'router.example', NORMAL_DNS);
  // Fail the first load, before there is a redirect to keep.
  sh(`printf '%s\\n' '#!/bin/sh' 'test "$1" != -f || exit 1' 'exec /usr/sbin/nft "$@"' >/tmp/small/nft
    chmod +x /tmp/small/nft
    uci set milkflint.vpn_client.use_vpn_dns=1
    PATH=/tmp/small:$PATH /etc/init.d/milkflint-vpn reload`);
  assert.doesNotMatch(sh(`ip netns exec phone nslookup -type=a failed.example ${ROUTER} || true`), /11\.0\.0\./);
  assert.doesNotMatch(sh('cat /tmp/normal-dns'), /failed\.example/);
  sh('uci revert milkflint.vpn_client.use_vpn_dns; rm /tmp/small/nft');
  await save((form) => ({ ...form, useVpnDns: true }));
  await asks('phone', 'enabled.example', VPN_DNS);
});

test('Check uses a second tunnel with the same address, even with the kill switch for everyone', async () => {
  await save((form) => ({ ...form, who: 'all', killSwitch: true }));
  await goes('laptop', THROUGH_VPN);
  const { profiles } = await loadClient();
  const active = profiles?.profiles.find((p) => p.id === profiles.active);
  assert.ok(profiles && active);
  const spare = await newKeys();
  const wrong = await newKeys();
  sh(`set -e
    umask 077
    ip -n internet link add wg1 type wireguard
    wg genkey >/tmp/key
    ip netns exec internet wg set wg1 listen-port 51821 private-key /tmp/key peer '${spare.publicKey}' allowed-ips ${THROUGH_VPN}
    rm /tmp/key
    # The second server has its own routes back to the very same client address.
    ip netns add spare
    ip -n internet link set wg1 netns spare
    ip -n spare link set lo up
    ip -n spare link set wg1 up
    ip -n spare addr add 10.64.0.1/24 dev wg1
    ip -n spare addr add 1.1.1.1/32 dev lo
    ip -n spare addr add 9.9.9.9/32 dev lo
    ip netns exec spare uhttpd -h /tmp/internet -p 1.1.1.1:80 -p 9.9.9.9:80
    echo ok >/tmp/internet/index.html
    chmod 644 /tmp/internet/index.html
    nft 'table inet capture { chain out { type filter hook output priority -10;
      ip daddr { 1.1.1.1, 9.9.9.9 } tcp dport { 80, 443 } meta nftrace set 1;
      udp dport 51821 meta nftrace set 1;
    }; }'
    nft monitor trace >/tmp/packets 2>&1 & echo $! >/tmp/capture.pid`);
  const other: VpnProfile = {
    ...active,
    id: 'spare',
    privateKey: spare.privateKey,
    publicKey: sh('ip netns exec spare wg show wg1 public-key').trim(),
    endpointPort: '51821',
  };
  await saveProfiles({
    ...profiles,
    profiles: [
      ...profiles.profiles,
      other,
      { ...active, id: 'duplicate' },
      { ...other, id: 'wrong', privateKey: wrong.privateKey },
      { ...other, id: 'dead', endpointPort: '51822' },
      { ...other, id: 'missing', endpointHost: 'missing.invalid' },
    ],
  });
  const before = sh('ip link show wg_out; ip rule; ip route show table 2100');
  try {
    assert.equal((await checkProfile('duplicate')).state, 'error');
    sh(`ubus call milkflint.vpn check '{"id":"dead"}'`);
    await until('the check has brought up its tunnel', () =>
      sh('ip -n milkflint-check link show wgcheck 2>/dev/null || true').includes('LOWER_UP'),
    );
    assert.equal((await checkProfile('spare')).state, 'error');
    sh(`kill -9 $(ps w | awk '/[u]code -e .*vpn-check.uc/ && $5 == "ucode" && $7 == "import" {print $1}')`);
    assert.match(sh('ip netns list'), /milkflint-check/);
    await until('the killed check has released its lock', () =>
      sh('flock -n /tmp/milkflint-vpn-check.lock echo free || true').includes('free'),
    );
    assert.deepEqual(await checkProfile('spare'), { state: 'ready', device: 'wan0' });
    assert.doesNotMatch(sh('ip netns list'), /milkflint-check/);
    assert.equal(sh('ip link show wg_out; ip rule; ip route show table 2100'), before);
    await goes('phone', THROUGH_VPN);
    assert.match(sh('cat /tmp/packets'), /oif "wan0".*udp dport 51821/);
    assert.doesNotMatch(sh('cat /tmp/packets'), /tcp dport/);
    assert.equal((await checkProfile('wrong')).state, 'silent');
    assert.equal((await checkProfile('dead')).state, 'silent');
    assert.equal((await checkProfile('missing')).state, 'dns');
    // A server that refuses a new client for a moment still works.
    sh(`ip netns exec spare nft 'table inet refuse { chain in { type filter hook input priority 0; tcp dport 80 reject with tcp reset; }; }'
      (sleep 5; ip netns exec spare nft delete table inet refuse) >/dev/null 2>&1 &`);
    assert.equal((await checkProfile('spare')).state, 'ready');
    sh(`ip netns exec spare nft 'table inet block { chain in { type filter hook input priority 0; tcp dport 80 drop; }; }'`);
    assert.equal((await checkProfile('spare')).state, 'blocked');
    assert.doesNotMatch(sh('cat /tmp/packets'), /tcp dport/);
    assert.doesNotMatch(sh('ip netns list'), /milkflint-check/);
  } finally {
    sh('kill $(cat /tmp/capture.pid); nft delete table inet capture; ip -n spare link del wg1; ip netns del spare');
    await saveProfiles(profiles);
    await save((form) => ({ ...form, who: 'only', killSwitch: false }));
  }
  await goes('phone', THROUGH_VPN);
});

test('with the VPN off, the device goes directly', async () => {
  await save((form) => ({ ...form, enabled: false }));
  await until('no VPN DNS rules, table or forwarder', noVpnDns);
  await goes('phone', DIRECTLY);
  await asks('phone', 'off.example', NORMAL_DNS);
});

test('with the VPN removed, the device goes directly', async () => {
  await save((form) => ({ ...form, enabled: true, killSwitch: true }));
  await goes('phone', THROUGH_VPN);
  await router.save(removal(await loadClient()));
  await goes('phone', DIRECTLY);
  await asks('phone', 'removed.example', NORMAL_DNS);
});
