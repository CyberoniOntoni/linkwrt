// The names and addresses in access point mode (features/clients/bin/lan-names.uc):
//   ucode milkflint/router-tests/lan-names.uc      (run-plugins.sh runs it)
'use strict';

import { addresses, clean_name, is_device, is_private, merge, reverse_name, servers } from '/usr/libexec/milkflint/lan-names.uc';

let failed = false;
function check(what, ok) {
	print(ok ? 'ok' : 'not ok', ` - ${what}\n`);
	failed = failed || !ok;
}

const day = addresses('192.168.1.254', 24);
check('a /24 has 253 others', length(day) == 253 && day[0] == '192.168.1.1' && day[252] == '192.168.1.253');
const wide = addresses('192.168.3.7', 22);
check('a /22 is asked whole', length(wide) == 1021 && wide[0] == '192.168.0.1' && wide[1020] == '192.168.3.254');
const big = addresses('10.9.8.7', 8);
check('of a /8 only the part around the router', length(big) == 253 && big[0] == '10.9.8.1');
check('high addresses too', addresses('223.255.255.2', 30)[0] == '223.255.255.1');
for (let bad in [ [ null, 24 ], [ 'x', 24 ], [ '::1', 24 ], [ '192.168.1.1', null ], [ '192.168.1.1', 31 ], [ '192.168.1.1', 0 ] ])
	check(`${sprintf('%J', bad)} asks nobody`, length(addresses(...bad)) == 0);
check('a device', is_device('bc:24:11:00:00:01', '192.168.1.3', '192.168.1.254', 24));
check('not this router, a group, or another network', !is_device('bc:24:11:00:00:01', '192.168.1.254', '192.168.1.254', 24) &&
	!is_device('01:00:5e:00:00:fb', '224.0.0.251', '192.168.1.254', 24) && !is_device('bc:24:11:00:00:01', '192.168.2.3', '192.168.1.254', 24));
check('only DNS servers at home are asked, each once', join(' ', servers([ '192.168.1.3', '1.1.1.1', '192.168.1.1', '::1' ], '192.168.1.1')) == '192.168.1.3 192.168.1.1');
check('without a DNS server the main router', join(' ', servers(null, '10.0.0.1')) == '10.0.0.1');
check('172.32 is not at home', !is_private('172.32.0.1') && is_private('172.31.0.1'));
check('the name to ask for', reverse_name('192.168.1.3') == '3.1.168.192.in-addr.arpa');
check('a name', clean_name('device.home.arpa.') == 'device.home.arpa' && clean_name('Living_Room-TV') == 'Living_Room-TV');
for (let bad in [ null, '', '.', 7, [ 'a' ], 'a b', '<b>x</b>', "ok\nrm", '3.1.168.192.in-addr.arpa', 'a..b' ])
	check(`${sprintf('%J', bad)} is no name`, clean_name(bad) == null);

const before = { a: { ips: [ '192.168.1.5' ], name: 'phone', seen: 1000 }, b: { ips: [ '192.168.1.6' ], name: 'old', seen: 1000 }, c: { ips: [ '192.168.1.7' ], name: 'c', seen: 1000 } };
const now = merge(before, { c: { '192.168.1.7': null }, d: { '192.168.1.6': 'new', '192.168.1.10': null, '192.168.1.9': null } }, 2000);
check('a phone that sleeps stays', now.a?.name == 'phone' && now.a.seen == 1000);
check('its address given to another device goes', now.b == null && now.d.name == 'new');
check('the addresses are in order', join(' ', now.d.ips) == '192.168.1.6 192.168.1.9 192.168.1.10');
check('without an answer from the DNS server the name stays', now.c.name == 'c' && now.c.seen == 2000);
check('after a day it goes', merge(before, {}, 1000 + 86401).a == null);
check('the first time', length(merge(null, {}, 1)) == 0);
exit(failed ? 1 : 0);
