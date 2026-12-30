// One phone as the backup, over Wi-Fi and over USB. Both give the router an address in the phone's own
// network, from the same gateway. The main cable comes out, and the devices at home go on over the phone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ensureMwan3Running } from '@/features/modem/api';
import { backupChanges, modemChanges } from '@/features/modem/model';
import { getConfig } from '@/lib/api/uci';
import { startRouter, until } from './router.ts';

const router = await startRouter();
// An iPhone has its hotspot and its USB cable on one bridge.
router.sh(`
  ip netns add iphone
  ip -n iphone link add br0 type bridge
  for line in usbph wifiph; do
    ip link add $line type veth peer name in-$line netns iphone
    ip link set $line up
    ip -n iphone link set in-$line master br0 up
  done
  ip -n iphone link set br0 up
  ip -n iphone link set lo up
  ip -n iphone addr add 172.20.10.1/28 dev br0
  for net in internet iphone; do
    for ip in 1.1.1.1 1.0.0.1 8.8.8.8 8.8.4.4 9.9.9.9; do ip -n $net addr add $ip/32 dev lo; done
    ip netns exec $net sysctl -qw net.ipv4.ping_group_range='0 2147483647' || true
  done
  ip -n iphone addr add 198.51.100.80/32 dev lo
  ip netns exec iphone uhttpd -h /tmp/internet -x /cgi-bin -p 198.51.100.80:80
  ip netns exec iphone dnsmasq -C /dev/null -p 0 -x /tmp/iphone.pid -l /tmp/iphone.leases --dhcp-range=172.20.10.2,172.20.10.14,1h -i br0
  uci set network.wan.force_link=0
  uci commit network
  ubus call network reload
`);
const load = async () => {
  const [network, firewall, mwan3] = await Promise.all([getConfig('network'), getConfig('firewall'), getConfig('mwan3')]);
  return { network, firewall, mwan3 };
};
const status = (line: string): string => router.sh(`cat /var/run/mwan3track/${line}/STATUS 2>/dev/null || true`).trim();
const address = (): string | undefined => router.addressOf('phone');
const overPhone = (): boolean => address()?.startsWith('172.20.10.') === true;
const isMain = (): boolean => address()?.startsWith('203.0.113.') === true;
const cable = (state: 'up' | 'down'): string => router.sh(`ip -n internet link set eth0 ${state}`);

async function cableOut(): Promise<void> {
  cable('down');
  const start = Date.now();
  try {
    await until('the phone is used', overPhone, 60);
    console.log(`# over the phone (${String(address())}) after ${String(Math.round((Date.now() - start) / 1000))} s`);
    // and it stays that way
    for (let i = 0; i < 5; i++) assert.ok(overPhone(), `no internet over the phone, round ${String(i)}`);
  } catch (err) {
    console.log(
      router.sh(
        'ip -4 addr; ip rule; ip route show table all | head -40; mwan3 status; uci show mwan3 | tail -40; logread | tail -30',
      ),
    );
    throw err;
  } finally {
    cable('up');
  }
  await until('the main line is used again', isMain, 120);
}

test('the phone over Wi-Fi is the backup', async () => {
  const c = await load();
  const zone = c.firewall.find((s) => s['.type'] === 'zone' && s['name'] === 'wan');
  assert.ok(zone);
  const backup = backupChanges(c.mwan3, { uplink: 'wwan', what: 'the Wi-Fi line', member: 'wifi_backup', policy: 'wan_wifi' });
  assert.ok(backup.ok);
  await router.save([
    { op: 'add', config: 'network', type: 'interface', name: 'wwan', values: { proto: 'dhcp', metric: '30', device: 'wifiph' } },
    { op: 'set', config: 'firewall', section: zone['.name'], values: { network: [...(zone['network'] as string[]), 'wwan'] } },
    ...backup.changes,
  ]);
  await ensureMwan3Running();
  await until('both lines are up', () => status('wan') === 'online' && status('wwan') === 'online', 60);
  assert.ok(isMain());
  await cableOut();
});

test('the same phone over USB too', async () => {
  const c = await load();
  const result = modemChanges(c, {
    proto: 'dhcp',
    device: 'usbph',
    apn: '',
    pin: '',
    auth: 'none',
    username: '',
    password: '',
    roaming: false,
    failover: true,
  });
  assert.ok(result.ok, result.ok ? '' : result.error);
  await router.save(result.changes);
  await until('all lines are up', () => ['wan', 'wwan', 'modem'].every((l) => status(l) === 'online'), 90);
  assert.ok(isMain());
  await cableOut();
});

test('the phone leaves the Wi-Fi: USB alone', async () => {
  router.sh('ip -n iphone link set in-wifiph down');
  await until('the Wi-Fi line is gone', () => status('wwan') !== 'online', 60);
  await cableOut();
});
