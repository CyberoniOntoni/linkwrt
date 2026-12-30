// The names and addresses in access point mode (features/clients/bin/lan-names.uc):
//   ucode milkflint/router-tests/lan-names.uc      (run-plugins.sh runs it)
'use strict';

import { mkdir, readfile as read, unlink as gone, writefile as write } from 'fs';
import { ETH_ARP, STATE, addresses, arp_question, arp_sender, arp_socket, clean_name, dhcp_off, home_dns, hosts, is_device, is_private, merge, other_networks, reverse_name, servers, short_names, silent } from '/usr/libexec/milkflint/lan-names.uc';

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

const frame = (mac, ip, kind) => hexdec(`ffffffffffff020000000001${kind ?? '0806'}0001080006040001${mac}${ip}000000000000c0a81401`);
const who = arp_sender(frame('bc2411000009', 'c0a81409'));
check('who asks for an address', who?.mac == 'bc:24:11:00:00:09' && who.ip == '192.168.20.9');
for (let what, bad in { 'no address yet': frame('bc2411000009', '00000000'), 'an address of the internet': frame('bc2411000009', '08080808'), 'a group': frame('01005e000001', 'c0a81409'), 'another kind of frame': frame('bc2411000009', 'c0a81409', '0800'), 'half a frame': substr(frame('bc2411000009', 'c0a81409'), 0, 30), 'nothing': null })
	check(`${what} is nobody`, arp_sender(bad) == null);
const q = arp_question('02:00:00:00:00:05', '192.168.20.7');
check('the question for an address, without one of its own', length(q) == 42 && hexenc(q) == 'ffffffffffff020000000005080600010800060400010200000000050000000000000000' + '0000c0a81407');
check('and none without a hardware address', arp_question('', '192.168.20.7') == null);
const nets = other_networks([ { up: true, interface: 'lan', l3_device: 'br-lan' }, { up: true, interface: 'iot', l3_device: 'br-lan.20' }, { up: false, interface: 'guest', l3_device: 'br-guest' },
	{ up: true, interface: 'own', l3_device: 'br-lan.30', 'ipv4-address': [ { address: '192.168.30.1', mask: 24 } ] }, { up: true, interface: 'x' } ], 'br-lan');
check('only networks without an address of this router', join(' ', keys(nets)) == 'br-lan.20' && nets['br-lan.20'] == 'iot');
check('the network of a device stays with it', merge(null, { a: { '192.168.20.9': null } }, 1, { a: 'iot' }).a.network == 'iot');

// ---- a router whose owner has a DHCP or DNS server of their own ----
const settings = (of) => ({
	get: (config, section, option) => option == null ? of[config]?.[section]?.['.type'] : of[config]?.[section]?.[option],
	foreach: (config, kind, each) => { for (let name, s in of[config] ?? {}) if (s['.type'] == kind) each(s); }
});
const house = (lan, main, wan) => settings({
	network: { lan: { '.type': 'interface', ipaddr: [ '192.168.1.1/24' ] }, wan: { '.type': 'interface', dns: wan } },
	dhcp: { lan: { '.type': 'dhcp', ...lan }, main: { '.type': 'dnsmasq', ...(main ?? {}) } }
});
check('a server that devices are told to use', join(' ', home_dns(house({ dhcp_option: [ '3,192.168.1.1', '6,192.168.1.3,9.9.9.9' ] }))) == '192.168.1.3');
check('and one that the router asks', join(' ', home_dns(house({}, { server: [ '1.1.1.1', '/home.arpa/192.168.1.3#53', '127.0.0.1#5453' ] }, [ '192.168.1.3', '192.168.1.4' ]))) == '192.168.1.3 192.168.1.4');
check('never the router, one on the internet, or one before it', !length(home_dns(house({ dhcp_option: '6,192.168.1.1' }, { server: '8.8.8.8' }, '192.168.0.1'))));
check('a netmask as numbers', join(' ', home_dns(settings({ network: { lan: { '.type': 'interface', ipaddr: '10.0.0.1', netmask: '255.255.254.0', dns: '10.0.1.9 10.0.2.9' } } }))) == '10.0.1.9');
check('DHCP is off', dhcp_off(house({ ignore: '1' })) && dhcp_off(house({ dhcpv4: 'disabled' })) && dhcp_off(settings({})));
check('a name without its domain, and none where there is none', sprintf('%J', short_names({ 'AA:00:00:00:00:01': { name: 'tv.home.arpa' }, b: { name: null }, c: {}, d: null })) == '{ "aa:00:00:00:00:01": "tv" }');

// ---- what the pages get from it, on a router without leases ----
mkdir('/tmp/milkflint');
const kept = read(STATE);
write(STATE, 'not json');
// ucode of OpenWrt 25.12 gives the kernel the number as it is, a newer one turns it
const turn = (v) => ((v & 0xff) << 8) | (v >> 8);
for (let turns in [ false, true ]) {
	const open = {};
	const ear = arp_socket({ AF_PACKET: 17, SOCK_RAW: 3, SOCK_NONBLOCK: 2048, create: (family, kind, protocol) => {
		open[protocol] = true;
		return { sockname: () => ({ protocol: turns ? protocol : turn(protocol) }), close: () => delete open[protocol] };
	} });
	check(`ARP is heard ${turns ? 'with a ucode that turns the number' : 'with one that does not'}`, ear?.sockname()?.protocol == ETH_ARP && length(open) == 1);
}
check('and no socket is no error', arp_socket({ create: () => null }) == null);
const vlans = { 'br-guest': 'guest', 'br-iot': 'iot', 'br-cam': 'cam' };
check('a network where nobody spoke gets a longer look', join(' ', silent(vlans, { 'br-guest': true }, { a: { network: 'cam' }, b: { ips: [] }, c: null })) == 'br-iot');
check('also with nothing from the last time', length(silent(vlans, {}, null)) == 3);
check('a broken file has no names', !length(hosts()));
write(STATE, sprintf('%J', { hosts: { '02:00:00:00:00:51': { ips: [ '192.168.1.81' ], name: 'tv.home.arpa', seen: time() } } }));
check('what was found', hosts()['02:00:00:00:00:51']?.ips?.[0] == '192.168.1.81');
gone(STATE);
check('nothing was found yet', !length(hosts()));
if (kept != null)
	write(STATE, kept);
exit(failed ? 1 : 0);
