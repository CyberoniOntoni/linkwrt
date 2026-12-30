// The login page of a hotel's Wi-Fi: with DNS of its own the router never sees that page. After
// "Log in" a phone at home gets it, and when the hotel lets the router through, all is as before.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startRouter, until } from './router.ts';

const HOTEL_DNS = '203.0.113.1';
// a page of a hotel is at a private address, which the router's DNS leaves out of answers
const LOGIN_PAGE = '10.66.0.1';
const INTERNET = '198.51.100.90';

const router = await startRouter();
const { sh } = router;
// The test has no Wi-Fi: the internet port plays the network that the router has joined.
sh(`
  mkdir -p /tmp/shim /tmp/hotel/cgi-bin /tmp/internet
  ln -s /usr/lib/ucode/ubus.so /tmp/shim/real_ubus.so
  cat >/tmp/shim/ubus.uc <<'X'
import { connect as real } from 'real_ubus';
export function connect() {
	const bus = real();
	return {
		call: function(object, method, args) {
			if (object == 'network.wireless')
				return { radio0: { interfaces: [ { config: { mode: 'sta', ssid: 'Hotel', network: [ 'wan' ] } } ] } };
			const answer = bus.call(object, method, args);
			for (let i in (object == 'network.interface' ? answer?.interface : null) ?? [])
				if (i.interface == 'wan') {
					i.proto = 'dhcp';
					i['dns-server'] = [ '${HOTEL_DNS}' ];
				}
			return answer;
		},
		disconnect: () => bus.disconnect()
	};
};
X
  printf '#!/bin/sh\\nprintf "Status: 302 Found\\\\r\\\\nLocation: http://${LOGIN_PAGE}/login\\\\r\\\\n\\\\r\\\\n"\\n' >/tmp/hotel/cgi-bin/portal
  chmod +x /tmp/hotel/cgi-bin/portal
  echo 'Welcome to the hotel' >/tmp/hotel/login
  echo success >/tmp/internet/success.txt
  ip -n internet addr add ${LOGIN_PAGE}/32 dev lo
  ip -n internet addr add ${INTERNET}/32 dev lo
  ip netns exec internet uhttpd -h /tmp/hotel -p ${LOGIN_PAGE}:80 -E /cgi-bin/portal
  ip netns exec internet uhttpd -h /tmp/internet -p ${INTERNET}:80
  uci set dhcp.@dnsmasq[0].noresolv=1
  uci commit dhcp
  /etc/init.d/dnsmasq restart`);
/** Which address the hotel's DNS gives for every name; the one the router asks for is an alias, as in the real internet. */
const hotelSays = (ip: string): string =>
  sh(`[ ! -e /tmp/hotel.pid ] || kill $(cat /tmp/hotel.pid); sleep 1
    ip netns exec internet dnsmasq -C /dev/null -R -h -u root -z -a ${HOTEL_DNS} -A /#/${ip} --host-record=alias.example,${ip} --cname=detectportal.firefox.com,alias.example -x /tmp/hotel.pid`);
const run = (what: string): string => sh(`ucode -L '/tmp/shim/*.uc' -L '/tmp/shim/*.so' ${what}`).trim();
const lib = (what: string): string =>
  run(`-e "import * as portal from '/usr/libexec/milkflint/wifi-login.uc'; print(sprintf('%J', ${what}));"`);
const phoneFinds = (): string => sh(`ip netns exec phone nslookup -type=a example.org 192.168.1.1 2>&1 || true`);

hotelSays(LOGIN_PAGE);

test('the router sees that the hotel wants a login', () => {
  assert.deepEqual(JSON.parse(lib('portal.probe()')), {
    ssid: 'Hotel',
    vpn: false,
    state: 'login',
    url: `http://${LOGIN_PAGE}/login`,
  });
  assert.ok(!phoneFinds().includes(LOGIN_PAGE), 'the phone finds the page without help');
});

test('after "Log in" the phone gets the page, also when the firewall starts again', async () => {
  assert.equal(lib('portal.open_login()'), 'true');
  const left = Number(lib('portal.open_s()'));
  assert.ok(left > 500 && left <= 600, String(left));
  await until('the phone finds the login page', () => phoneFinds().includes(LOGIN_PAGE));
  sh('/etc/init.d/firewall restart');
  await until('the phone still finds it', () => phoneFinds().includes(LOGIN_PAGE));
  assert.match(sh(`ip netns exec phone uclient-fetch -q -T 5 -O - http://${LOGIN_PAGE}/login`), /Welcome/);
});

test('it ends by itself when the internet answers', async () => {
  sh(`ucode -L '/tmp/shim/*.uc' -L '/tmp/shim/*.so' /usr/libexec/milkflint/wifi-login wait >/dev/null 2>&1 &`);
  hotelSays(INTERNET);
  await until('the router is online', () => lib('portal.saved()?.state') === '"online"', 40);
  await until('the detour is gone', () => lib('portal.open_s()') === '0');
  assert.ok(!sh('nft list tables').includes('milkflint_login'));
  assert.ok(!phoneFinds().includes(INTERNET), 'the phone still asks the hotel');
});
