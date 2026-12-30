// The line that Network Diagnostics tells about (features/network-diagnostics/rpcd.uc):
//   ucode milkflint/router-tests/diagnostics-line.uc      (run-plugins.sh runs it)
'use strict';

import { readfile } from 'fs';

const source = readfile('/usr/share/rpcd/ucode/milkflint-network-diagnostics');
const select_wan = loadstring(split(source, "\nreturn {\n\t'milkflint.diagnostics'")[0] + '\nreturn select_wan;')();

let failed = false;
function check(what, interfaces, want, mode) {
	const wan = select_wan(interfaces, mode ?? 'router').wan;
	const got = `${wan.iface} ${wan.up ? 'up' : 'down'} ${wan.gateway4 ?? '-'}${wan.ipv6 ? ` ${wan.ipv6}` : ''}${wan.gateway6 ? ` ${wan.gateway6}` : ''}`;
	print(got == want ? 'ok' : 'not ok', ` - ${what}${got == want ? '' : `: ${got}, not ${want}`}\n`);
	failed = failed || got != want;
}
const line = (name, gateway, metric) => ({ interface: name, up: gateway != null, metric, l3_device: name,
	route: gateway ? [ { target: '0.0.0.0', mask: 0, nexthop: gateway } ] : [] });

check('the lower metric beats the WAN port', [ line('wan', '192.0.2.1', 10), line('wwan', '198.51.100.1', 5) ], 'wwan up 198.51.100.1');
check('Wi-Fi carries the internet', [ line('wan'), line('wwan', '198.51.100.1', 20) ], 'wwan up 198.51.100.1');
check('of two lines the one with the lower metric', [ line('wan'), line('wwan', '198.51.100.1', 30), line('modem', '203.0.113.1', 20) ], 'modem up 203.0.113.1');
check('a VPN is no line of its own', [ line('wan'), line('wg_out', '0.0.0.0', 0) ], 'wan down -');
check('no internet at all', [ line('wan'), line('wwan') ], 'wan down -');
const wifi = line('wwan', '198.51.100.1', 30);
const second = line('wan2', '192.0.2.1', 10);
check('second port', [ line('wan'), second, wifi ], 'wan2 up 192.0.2.1');
check('WAN up without a default', [ { ...second, interface: 'wan', route: [] }, wifi ], 'wwan up 198.51.100.1');
check('another table', [ { ...line('modem_4', '203.0.113.1', 1), route: [ { ...second.route[0], table: 100 } ] }, wifi ], 'wwan up 198.51.100.1');
check('no main default', [ { ...second, interface: 'wan', route: [] } ], 'wan down -');
check('route metric and gateway', [ second, { ...wifi, route: [
	{ ...wifi.route[0], mask: 32, nexthop: '198.51.100.2' },
	{ ...wifi.route[0], metric: 20, nexthop: '198.51.100.3' },
	{ ...wifi.route[0], metric: 5, table: 254 }
] } ], 'wwan up 198.51.100.1');
check('on-link default', [ line('wan', '0.0.0.0', 1) ], 'wan up -');
const v6 = { interface: 'wan6', up: true, 'ipv6-address': [ { address: '2001:db8::2' } ],
	route: [ { target: '::', mask: 0, nexthop: '::' } ] };
check('another line’s IPv6', [ wifi, v6 ], 'wwan up 198.51.100.1');
check('WAN IPv6 without a gateway', [ { ...second, interface: 'wan' }, v6 ], 'wan up 192.0.2.1 2001:db8::2');
check('AP mode keeps LAN', [ { ...second, interface: 'lan', route: [] }, wifi ], 'lan up -', 'ap');
check('equal route metrics use the interface metric', [
	{ ...wifi, route: [ { ...wifi.route[0], metric: 10 } ] }, second
], 'wan2 up 192.0.2.1');
check('no next hop', [ { ...second, route: [ { target: '0.0.0.0', mask: 0 } ] } ], 'wan2 up -');
const vpn = { ...line('wan_vpn', '0.0.0.0', 0), proto: 'wireguard' };
check('a tunnel does not beat the uplink', [ vpn, wifi ], 'wwan up 198.51.100.1');
check('a tunnel alone is no uplink', [ vpn ], 'wan down -');
check('AmneziaWG is no uplink', [ { ...vpn, proto: 'amneziawg' } ], 'wan down -');
check('OpenVPN is no uplink', [ { ...vpn, proto: 'openvpn' } ], 'wan down -');
check('a GRE tunnel is no uplink', [ { ...vpn, proto: 'gre' } ], 'wan down -');
check('PPPoE is an uplink', [ { ...second, interface: 'wan_ppp', proto: 'pppoe' } ], 'wan_ppp up 192.0.2.1');
exit(failed ? 1 : 0);
