// Who is on the home network (ui feature "clients"), when another machine gives out
// the addresses: in access point mode, and for a router with a DHCP or DNS server of
// its owner. There the main router gives out the addresses and knows the
// names, so this router has neither: an address only of a device that talked to
// it, and no name. lan-names looks for both; here is what it decides with.
'use strict';

import { cursor } from 'uci';
import { glob, mkdir, readfile, stat, writefile } from 'fs';

export const STATE = '/tmp/milkflint/lan-names.json';
// when lan-names last started, and how long until it does again
const STARTED = `${STATE}.started`, AGAIN_S = 300;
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

// Another server gives out the addresses of the home network, so this router has no names of its own
export function dhcp_off(c) {
	return c.get('dhcp', 'lan') == null || c.get('dhcp', 'lan', 'ignore') == '1' ||
		c.get('dhcp', 'lan', 'dhcpv4') == 'disabled' || !length(glob('/etc/rc.d/S*dnsmasq'));
};

// The DNS servers at home that the settings of a router name (a Pi-hole, a Technitium): what it tells
// its devices to use, and what it asks itself. Only those in the LAN, and not the router.
export function home_dns(c) {
	const list = (v) => type(v) == 'array' ? v : v == null ? [] : split(v, /[ \t]+/);
	const lan = split(list(c.get('network', 'lan', 'ipaddr'))[0] ?? '', '/');
	const mask = iptoarr(c.get('network', 'lan', 'netmask') ?? '');
	let prefix = +(lan[1] ?? 0);
	if (!prefix)
		for (let part in mask ?? [])
			for (let bit = part; bit; bit = (bit << 1) & 255)
				prefix++;
	const own = to_int(lan[0]);
	const all = [];
	c.foreach('dhcp', 'dhcp', (s) => {
		for (let o in list(s.dhcp_option)) {
			const m = match(o, /^(6|option:dns-server),(.*)$/s);
			if (m)
				push(all, ...split(m[2], ','));
		}
	});
	c.foreach('dhcp', 'dnsmasq', (s) => {
		for (let v in list(s.server))
			push(all, split(replace(v, /^\/.*\//s, ''), '#')[0]);
	});
	c.foreach('network', 'interface', (s) => push(all, ...list(s.dns)));
	const out = [];
	for (let ip in all) {
		const n = to_int(ip);
		if (own != null && prefix >= 8 && prefix <= 30 && n != null && n != own && n >> (32 - prefix) == own >> (32 - prefix) && !(ip in out))
			push(out, ip);
	}
	return out;
};

// What lan-names found the last time: { mac: { ips, name, seen } }
export function hosts() {
	try {
		const all = json(readfile(STATE) ?? 'null')?.hosts;
		return type(all) == 'object' ? all : {};
	}
	catch (e) {
		return {};
	}
};

// the networks where no device spoke, and that had none the last time
export function silent(others, spoke, before) {
	const known = map(values(before ?? {}), (h) => h?.network);
	return filter(keys(others), (ifname) => !spoke[ifname] && !(others[ifname] in known));
};

// The same, and it looks again when that is a while ago. A router that gives out the addresses has
// all names: it looks only when another server gives them out, or a DNS server at home knows more.
export function look(ap) {
	if (!ap) {
		const c = cursor();
		if (!dhcp_off(c) && !length(home_dns(c)))
			return {};
	}
	const age = time() - (stat(STARTED)?.mtime ?? 0);
	if (age < 0 || age >= AGAIN_S) {
		mkdir('/tmp/milkflint');
		writefile(STARTED, '');
		system([ 'start-stop-daemon', '-S', '-b', '-x', '/usr/libexec/milkflint/lan-names' ]);
	}
	return hosts();
};

// { mac: name } without the domain, as the names of the DHCP leases are
export function short_names(found) {
	const out = {};
	for (let mac, h in found) {
		const name = split(`${h?.name ?? ''}`, '.')[0];
		if (name != '')
			out[lc(mac)] = name;
	}
	return out;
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

// ---- the other networks (VLANs), which pass through an access point without an address of its own ----

const NOBODY = '000000000000';

// the question "who has this address?" of a router that has no address there itself (RFC 5227)
export function arp_question(own, ip) {
	const mac = replace(lc(own), /:/g, '');
	if (!match(mac, /^[0-9a-f]{12}$/s) || to_int(ip) == null)
		return null;
	return hexdec(`ffffffffffff${mac}08060001080006040001${mac}00000000${NOBODY}${sprintf('%08x', to_int(ip))}`);
};

export const ETH_ARP = 0x0806;

// A socket that hears ARP. The kernel wants the number in network order: ucode up to the one of
// OpenWrt 25.12 hands it over as it is, and a newer one turns it by itself. The socket knows what it got.
export function arp_socket(socket) {
	const listen = (protocol) => socket.create(socket.AF_PACKET, socket.SOCK_RAW | socket.SOCK_NONBLOCK, protocol);
	const ear = listen(ETH_ARP);
	if (!ear || ear.sockname()?.protocol == ETH_ARP)
		return ear;
	ear.close();
	return listen(0x0608);
};

// Who sent an ARP frame, question or answer: { mac, ip }. It comes from any device, so all of it is checked.
export function arp_sender(frame) {
	const h = (type(frame) == 'string') ? lc(hexenc(substr(frame, 0, 42))) : '';
	if (length(h) != 84 || substr(h, 24, 16) != '0806000108000604')
		return null;
	const mac = join(':', map([ 0, 2, 4, 6, 8, 10 ], (i) => substr(h, 44 + i, 2)));
	const ip = to_ip(hex(substr(h, 56, 8)));
	const host = to_int(ip) & 255;
	return match(mac, /^[0-9a-f][02468ace]:/s) && substr(h, 44, 12) != NOBODY && is_private(ip) && host != 0 && host != 255 ? { mac, ip } : null;
};

// The networks that pass through here and have no address of this router: device -> its name in
// /etc/config/network. "dump" is what netifd says of all of them.
export function other_networks(dump, lan) {
	const out = {};
	for (let i in dump ?? [])
		if (i?.up && i.interface != 'lan' && i.l3_device && i.l3_device != lan && !length(i['ipv4-address'] ?? []) && match(i.l3_device, /^[A-Za-z0-9._-]{1,15}$/s))
			out[i.l3_device] = i.interface;
	return out;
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
// networks: { mac: the name of its network }, of those that are not in the LAN.
export function merge(before, found, now, networks) {
	const taken = {}, hosts = {};
	for (let mac, ips in found) {
		const list = sort(keys(ips), (a, b) => to_int(a) - to_int(b));
		for (let ip in list)
			taken[ip] = true;
		const named = filter(list, (ip) => ips[ip] != null)[0];
		hosts[mac] = { ips: list, name: ips[named] ?? before?.[mac]?.name, seen: now, ...(networks?.[mac] ? { network: networks[mac] } : {}) };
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
