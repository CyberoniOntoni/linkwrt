// The firewall log of LinkUI, on an OpenWrt without the log program of the LinkWRT images: log
// rules at the end of the chains of the internet zone, just before the firewall drops what no rule
// let in. They only log. logread, started by the init, puts the lines in a file in RAM.
'use strict';

import { access, glob, lsdir, mkdir, readfile, rename, rmdir, unlink, writefile } from 'fs';
import { cursor } from 'uci';

export const LOG = '/tmp/milkflint-firewall.log';
const CHAINS = '/usr/share/nftables.d/chain-post';
const FILE = '20-milkflint-log.nft';
// The ports that others look for on the internet. A drop on another port is only noise.
const PORTS = [
	21, 22, 23, 25, 53, 69, 80, 81, 110, 111, 123, 135, 137, 138, 139, 143, 161, 389, 443, 445, 465, 500, 502, 514,
	548, 554, 587, 631, 636, 873, 993, 995, 1080, 1194, 1433, 1521, 1701, 1723, 1883, 1900, 2049, 2082, 2222, 2323,
	2375, 2376, 3000, 3128, 3306, 3389, 4444, 4500, 5000, 5060, 5432, 5555, 5601, 5900, 5985, 6379, 6443, 7001, 7547,
	8000, 8008, 8080, 8081, 8088, 8291, 8443, 8883, 8888, 9000, 9090, 9200, 10000, 11211, 27017, 51820
];

export const PORT_COUNT = length(PORTS);

export function settings() {
	const s = cursor().get_all('milkflint', 'firewalllog') ?? {};
	return { enabled: s.enabled == '1', ipv6: s.ipv6 != '0', other: s.log_other_ports == '1' };
};

// The zone of the internet: the one with the network wan, or the one called wan.
export function wan_zone() {
	let named = null, has = null;
	cursor().foreach('firewall', 'zone', (z) => {
		if (type(z.name) != 'string' || !match(z.name, /^[A-Za-z0-9_-]+$/s) || z.enabled == '0')
			return;
		if (z.name == 'wan')
			named = z.name;
		const networks = type(z.network) == 'array' ? z.network : split(z.network ?? '', /[ \t]+/);
		if ('wan' in networks)
			has ??= z.name;
	});
	return has ?? named;
};

// One address can only write so many lines a minute, or a scan would fill the log. UDP only when it
// is sent to this router: broadcasts are devices that announce themselves to their whole network.
function rules(base, s) {
	const list = join(', ', PORTS);
	let out = '';
	for (let family in s.ipv6 ? [ 'ip', 'ip6' ] : [ 'ip' ])
		for (let proto in [ 'tcp flags & (fin|syn|rst|ack) == syn tcp', 'udp' ]) {
			const to = proto == 'udp' ? ' meta pkttype host' : '';
			const name = `${base}_${family}_${substr(proto, 0, 3)}`;
			out += `${proto} dport { ${list} }${to} meter ${name} { ${family} saddr timeout 2m limit rate 30/minute burst 15 packets } counter log prefix "INFRA_PORT_BLOCK: " level info\n`;
			if (s.other)
				out += `${proto} dport != { ${list} }${to} meter ${name}_o { ${family} saddr timeout 2m limit rate 2/minute burst 5 packets } counter log prefix "INFRA_PORT_OTHER: " level info\n`;
		}
	return out;
}

function written() {
	const out = {};
	for (let path in glob(join('/', [ CHAINS, '*', FILE ])))
		out[path] = readfile(path);
	return out;
}

function put(files) {
	for (let path, _ in written()) {
		if (files[path] != null)
			continue;
		unlink(path);
		// another program can have a file there
		const dir = substr(path, 0, length(path) - length(FILE) - 1);
		if (!length(lsdir(dir)))
			rmdir(dir);
	}
	for (let path, text in files) {
		let at = '';
		for (let part in slice(split(path, '/'), 1, -1)) {
			at += `/${part}`;
			mkdir(at, 0o755);
		}
		if (writefile(`${path}.new`, text) != length(text) || !rename(`${path}.new`, path))
			return false;
	}
	return true;
}

export function active() {
	return system("nft list table inet fw4 2>/dev/null | grep -q 'INFRA_PORT_BLOCK'") == 0;
};

// The rules as the settings say. Without a change the firewall is left alone. An error, or ''.
export function apply(remove) {
	const s = settings();
	const zone = wan_zone();
	const wanted = {};
	if (s.enabled && !remove) {
		if (!zone)
			return 'zone';
		wanted[`${CHAINS}/input_${zone}/${FILE}`] = rules('mf_in', s);
		wanted[`${CHAINS}/forward_${zone}/${FILE}`] = rules('mf_fw', s);
	}
	const before = written();
	const same = sprintf('%J', before) == sprintf('%J', wanted) || (length(before) == length(wanted) &&
		!length(filter(keys(wanted), (path) => before[path] != wanted[path])));
	const on = system('nft list table inet fw4 >/dev/null 2>&1') == 0;
	if (same && (!on || active() == (length(wanted) > 0)))
		return '';
	if (!put(wanted))
		return 'write';
	// a firewall that is off stays off
	if (!on)
		return '';
	if (system('fw4 check >/dev/null 2>&1') != 0) {
		put(before);
		return 'rules';
	}
	return system('/etc/init.d/firewall reload >/dev/null 2>&1') == 0 ? '' : 'reload';
};

function field(line, key) {
	return match(line, regexp(`[ \t]${key}=([^ \t]+)`))?.[1] ?? '';
}

// The newest lines first, as the log program of the images answers: { total, lines }
export function query(verdict, protocol, search, limit) {
	const all = [ ...split(readfile(`${LOG}.0`) ?? '', '\n'), ...split(readfile(LOG) ?? '', '\n') ];
	const lines = [];
	let total = 0;
	search = lc(search ?? '');
	for (let i = length(all) - 1; i >= 0; i--) {
		const line = all[i];
		const kind = index(line, 'INFRA_PORT_BLOCK:') >= 0 ? 'blocked' : index(line, 'INFRA_PORT_OTHER:') >= 0 ? 'other' : '';
		if (kind == '' || (verdict != 'all' && verdict != kind))
			continue;
		if (protocol != 'all' && lc(field(line, 'PROTO')) != protocol)
			continue;
		if (search != '' && index(lc(line), search) < 0)
			continue;
		if (++total <= limit)
			push(lines, line);
	}
	return { total, lines };
};
