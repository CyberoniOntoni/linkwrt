// Who is on the network of the main router (ui feature "clients"), for access
// point mode. There the main router gives out the addresses and knows the
// names, so this router has neither: an address only of a device that talked to
// it, and no name. lan-names looks for both; here is what it decides with.
'use strict';

import { cursor } from 'uci';
import { glob } from 'fs';

export const STATE = '/tmp/milkflint/lan-names.json';
// more addresses than this are not asked: of a bigger network, the part around this router
const LARGEST = 22, AROUND = 24;
// a phone that sleeps doesn't answer; what it had stays for this long
const KEEP_S = 24 * 3600;
const MAX_HOSTS = 1024;

export function to_int(ip) {
	const a = (type(ip) == 'string') ? iptoarr(ip) : null;
	return length(a) == 4 ? a[0] * 16777216 + a[1] * 65536 + a[2] * 256 + a[3] : null;
};

export function to_ip(n) {
	return join('.', [ (n >> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255 ]);
};

// Access point mode, set on the Operating Mode page or by hand (as its plugin has it)
export function is_ap() {
	const c = cursor();
	if (c.get('milkflint', 'mode', 'mode') == 'ap')
		return true;
	const proto = c.get('network', 'lan', 'proto');
	return (proto == 'dhcp' || (proto == 'static' && c.get('network', 'lan', 'gateway') != null)) &&
		(c.get('dhcp', 'lan') == null || c.get('dhcp', 'lan', 'ignore') == '1' || !length(glob('/etc/rc.d/S*dnsmasq')));
};

// every address on the network of `ip`, without its own
export function addresses(ip, prefix) {
	const own = to_int(ip);
	if (own == null || type(prefix) != 'int' || prefix < 8 || prefix > 30)
		return [];
	const size = 1 << (32 - (prefix < LARGEST ? AROUND : prefix));
	const base = own - own % size;
	const out = [];
	for (let n = base + 1; n < base + size - 1; n++)
		if (n != own)
			push(out, to_ip(n));
	return out;
};

// a device of this network, and not a group of them (224.0.0.251 is in the same table)
export function is_device(mac, ip, own, prefix) {
	const n = to_int(ip), o = to_int(own);
	return n != null && o != null && n != o && match(mac, /^[0-9a-f][02468ace](:[0-9a-f]{2}){5}$/s) != null &&
		n >> (32 - prefix) == o >> (32 - prefix);
};

// 10/8, 172.16/12, 192.168/16
export function is_private(ip) {
	const a = (type(ip) == 'string') ? iptoarr(ip) : null;
	return length(a) == 4 && (a[0] == 10 || (a[0] == 172 && a[1] >= 16 && a[1] < 32) || (a[0] == 192 && a[1] == 168));
};

// Who to ask for names: the DNS servers of the LAN and then the main router.
// Only the ones at home: nobody outside needs to know which addresses are here.
export function servers(dns, gateway) {
	const out = [];
	for (let ip in [ ...(dns ?? []), gateway ])
		if (is_private(ip) && !(ip in out))
			push(out, ip);
	return out;
};

export function reverse_name(ip) {
	return join('.', reverse(split(ip, '.'))) + '.in-addr.arpa';
};

// a name from the DNS server, or null: it comes from another machine
export function clean_name(name) {
	const n = (type(name) == 'string') ? rtrim(name, '.') : '';
	return length(n) <= 253 && match(n, /^[A-Za-z0-9_][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+)*$/s) && !match(n, /\.in-addr\.arpa$/is) ? n : null;
};

// found: { mac: { ip: name or null } }. What was known before stays for a day,
// unless another device has the address now.
export function merge(before, found, now) {
	const taken = {}, hosts = {};
	for (let mac, ips in found) {
		const list = sort(keys(ips), (a, b) => to_int(a) - to_int(b));
		for (let ip in list)
			taken[ip] = true;
		const named = filter(list, (ip) => ips[ip] != null)[0];
		hosts[mac] = { ips: list, name: ips[named] ?? before?.[mac]?.name, seen: now };
	}
	for (let mac, h in before ?? {}) {
		if (hosts[mac] || type(h?.seen) != 'int' || now - h.seen > KEEP_S || h.seen > now + 60 || length(hosts) >= MAX_HOSTS)
			continue;
		const left = filter(h.ips ?? [], (ip) => !taken[ip]);
		if (length(left))
			hosts[mac] = { ...h, ips: left };
	}
	return hosts;
};
