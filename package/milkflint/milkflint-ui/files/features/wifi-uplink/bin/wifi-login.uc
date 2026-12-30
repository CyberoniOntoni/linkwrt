// The login page of a hotel, a train or a café, on the line of "Internet over Wi-Fi".
//
// Such a network answers every name with its own page until a person has logged in. A router with
// DNS of its own (encrypted DNS, AdGuard Home, protection against private addresses in answers)
// never sees that page. So this can send the lookups of the home to the DNS servers of that network,
// for ten minutes at most, or until the internet answers. It changes no setting. The rules are in a
// table of their own, and the kernel lets their devices run out: nothing stays when this script dies.
'use strict';

import { access, mkdir, popen, readfile, rename, writefile } from 'fs';
import { query } from 'resolv';
import * as socket from 'socket';
import { connect } from 'ubus';
import { cursor } from 'uci';
import { zone_devices } from '/usr/libexec/milkflint/vpn-dns.uc';

const TABLE = 'milkflint_login';
const DIR = '/var/run/milkflint';
const STATE = `${DIR}/wifi-login.json`;
export const LOGIN_S = 600;
// answers "success" to everybody, and is there for exactly this question
export const PROBE = { host: 'detectportal.firefox.com', path: '/success.txt', body: 'success' };

function ipv4(s) {
	return type(s) == 'string' && match(s, /^([0-9]{1,3}\.){3}[0-9]{1,3}$/s) && iptoarr(s) != null;
}

function default_metric(i) {
	const r = filter(i.route ?? [], (x) => x.target == '0.0.0.0' && x.mask == 0);
	return i.up && length(r) ? min(...map(r, (x) => x.metric ?? i.metric ?? 0)) : null;
}

const TUNNELS = [ 'wireguard', 'amneziawg', 'openvpn' ];

/**
 * The Wi-Fi network that the router has joined for its internet: { network, device, dns, ssid, vpn },
 * or null when there is none, or when another line is in use.
 * dump: ubus network.interface dump; wireless: network.wireless status
 */
export function wifi_line(dump, wireless) {
	const lines = dump?.interface ?? [];
	for (let name, radio in wireless ?? {})
		for (let w in radio?.interfaces ?? []) {
			if (w.config?.mode != 'sta')
				continue;
			const network = type(w.config.network) == 'array' ? w.config.network[0] : w.config.network;
			const line = filter(lines, (i) => i.interface == network)[0];
			const own = line ? default_metric(line) : null;
			const device = line?.l3_device;
			if (own == null || line.proto != 'dhcp' || !match(device ?? '', /^[A-Za-z0-9_.-]{1,15}$/s))
				continue;
			const first = filter(lines, (i) => i.interface != network && !(i.proto in TUNNELS) && default_metric(i) != null && default_metric(i) < own);
			const dns = filter(line['dns-server'] ?? [], ipv4);
			if (length(first) || !length(dns))
				continue;
			return { network, device, dns, ssid: w.config.ssid, vpn: length(filter(lines, (i) => i.up && i.proto in TUNNELS)) > 0 };
		}
	return null;
};

/** What the answer to PROBE means: online, login (with the address of the page, when it is a safe one), or offline. */
export function meaning(code, location, body) {
	if (!code)
		return { state: 'offline' };
	if (code == 200 && trim(body ?? '') == PROBE.body)
		return { state: 'online' };
	const url = trim(location ?? '');
	return { state: 'login', url: length(url) <= 1000 && match(url, /^https?:\/\/[^[:space:]"'<>\\]+$/s) ? url : null };
};

/** The rules: lookups of the home go to the DNS server of that network. An IPv6 lookup is refused, so the device asks again over IPv4. */
export function ruleset(home, dns) {
	const names = filter(home, (d) => match(d, /^[A-Za-z0-9_.-]{1,15}$/s));
	if (!length(names) || !ipv4(dns))
		return null;
	return `table inet ${TABLE}\ndelete table inet ${TABLE}\n` +
		`table inet ${TABLE} {\n` +
		`\tset home {\n\t\ttype ifname; flags timeout;\n\t\telements = { ${join(', ', map(names, (d) => `"${d}" timeout ${LOGIN_S}s`))} }\n\t}\n` +
		'\tchain lookups {\n' +
		'\t\ttype nat hook prerouting priority dstnat - 20; policy accept;\n' +
		`\t\tiifname @home meta nfproto ipv4 meta l4proto { tcp, udp } th dport 53 counter dnat ip to ${dns}\n` +
		'\t}\n' +
		'\tchain lookups6 {\n' +
		'\t\ttype filter hook prerouting priority dstnat - 20; policy accept;\n' +
		'\t\tiifname @home meta nfproto ipv6 meta l4proto { tcp, udp } th dport 53 counter drop\n' +
		'\t}\n' +
		'}\n';
};

function line() {
	const bus = connect();
	const l = wifi_line(bus?.call('network.interface', 'dump'), bus?.call('network.wireless', 'status'));
	bus?.disconnect();
	return l;
}

function address(name, servers) {
	for (let server in servers) {
		const all = query([ name ], { type: [ 'A' ], nameserver: [ server ], timeout: 2000, retries: 1 });
		// the addresses of an alias are under the name that it stands for
		for (let found in all) {
			const good = filter(all[found].A ?? [], ipv4);
			if (length(good))
				return good[0];
		}
	}
	return null;
}

// the page at PROBE, asked over this line and no other: [ code, location, body ], or null without an answer
function fetch(ip, device) {
	const s = socket.create(socket.AF_INET, socket.SOCK_STREAM | socket.SOCK_NONBLOCK);
	if (!s)
		return null;
	const end = clock(true)[0] + 5;
	let text = '';
	s.setopt(socket.SOL_SOCKET, socket.SO_BINDTODEVICE, device);
	s.connect({ address: ip, port: 80 });
	if (length(socket.poll(4000, [ s, socket.POLLOUT ])) && s.send(`GET ${PROBE.path} HTTP/1.0\r\nHost: ${PROBE.host}\r\nConnection: close\r\n\r\n`) > 0)
		while (length(text) < 65536 && clock(true)[0] < end && length(socket.poll(2000, [ s, socket.POLLIN ]))) {
			const part = s.recv(4096);
			if (!length(part))
				break;
			text += part;
		}
	s.close();
	const cut = index(text, '\r\n\r\n');
	const code = match(text, /^HTTP\/1\.[01] ([0-9]{3})/);
	if (!code || cut < 0)
		return null;
	const location = match(substr(text, 0, cut), /\r\nlocation:[ \t]*([^\r\n]*)/i);
	return [ +code[1], location?.[1], substr(text, cut + 4) ];
}

/** Ask the internet through that line: { state: none | offline | login | online, ssid, url, vpn } */
export function probe() {
	const l = line();
	if (!l)
		return { state: 'none' };
	const about = { ssid: l.ssid, vpn: l.vpn };
	const ip = address(PROBE.host, l.dns);
	if (!ip)
		return { ...about, state: 'offline' };
	const answer = fetch(ip, l.device);
	return { ...about, ...meaning(answer?.[0], answer?.[1], answer?.[2]) };
};

export function save(answer) {
	mkdir(DIR, 0o755);
	writefile(`${STATE}.new`, sprintf('%J\n', { ...answer, time: clock(true)[0] }));
	rename(`${STATE}.new`, STATE);
	return answer;
};

export function saved() {
	try {
		return json(readfile(STATE));
	}
	catch (e) {
		return null;
	}
};

/** How long the lookups still go to that network, in seconds; 0 when they do not. */
export function open_s() {
	const p = popen(`nft -j list set inet ${TABLE} home 2>/dev/null`);
	const out = p?.read('all') ?? '';
	p?.close();
	try {
		const set = filter(json(out).nftables, (x) => x.set)[0].set;
		return max(0, ...map(set.elem ?? [], (e) => e.elem?.expires ?? 0));
	}
	catch (e) {
		return 0;
	}
};

export function close_login() {
	system(`nft delete table inet ${TABLE} 2>/dev/null`);
};

export function open_login() {
	const l = line();
	const text = l ? ruleset(zone_devices(cursor()).home, l.dns[0]) : null;
	if (!text || !access('/usr/sbin/nft', 'x'))
		return false;
	mkdir(DIR, 0o755);
	const f = `${DIR}/wifi-login.nft`;
	writefile(f, text);
	return system(`nft -f ${f}`) == 0;
};
