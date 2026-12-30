// WireGuard keeps its UDP socket where the link was born. Only the new
// namespace gets the tunnel address, a default route and the two requests.
'use strict';

import { access, popen, rename, stdin, writefile } from 'fs';
import { query } from 'resolv';

const NS = 'milkflint-check';
const LINK = 'wgcheck';
const RESULT = '/tmp/milkflint-vpn-check';

// OpenWrt 25.12 has no timeout command.
const bounded = "ucode -e 'exit(system(ARGV, 2000));' -- ";

function output(cmd) {
	const p = popen(bounded + cmd);
	if (!p)
		return '';
	const text = trim(p.read('all') ?? '');
	return p.close() == 0 ? text : '';
}

function clean() {
	if (!access('/var/run/netns/' + NS))
		return;
	system([ 'ip', '-n', NS, 'link', 'del', LINK ], 1000);
	system([ 'ip', 'link', 'del', LINK ], 1000);
	system([ 'ip', 'netns', 'del', NS ], 1000);
}

function resolve(host) {
	if (iptoarr(host))
		return host;
	if (!match(host, /^[a-zA-Z0-9][a-zA-Z0-9.-]*$/s))
		return null;
	// Bound the router's own resolver, including when its DNS is down.
	const records = query([ host ], { type: [ 'A', 'AAAA' ], timeout: 2000, retries: 1 })?.[host];
	const ip = records?.A?.[0] ?? records?.AAAA?.[0];
	return iptoarr(ip) ? ip : null;
}

function configure(p, ip, address) {
	const endpoint = index(ip, ':') < 0 ? ip : `[${ip}]`;
	const config = `[Interface]\nPrivateKey = ${p.private_key}\n[Peer]\nPublicKey = ${p.public_key}\n` +
		(p.preshared_key ? `PresharedKey = ${p.preshared_key}\n` : '') +
		`Endpoint = ${endpoint}:${p.endpoint_port}\nAllowedIPs = 0.0.0.0/0, ::/0\n`;
	const pipe = popen(bounded + `/sbin/ip netns exec ${NS} wg setconf ${LINK} /dev/stdin`, 'w');
	if (!pipe)
		return false;
	pipe.write(config);
	return pipe.close() == 0 &&
		(!p.mtu || system([ 'ip', '-n', NS, 'link', 'set', LINK, 'mtu', p.mtu ], 1000) == 0) &&
		system([ 'ip', '-n', NS, 'addr', 'add', address, 'dev', LINK ], 1000) == 0;
}

function probe(p) {
	const fail = (reason) => ({ state: 'error', reason });
	if (!p?.private_key || !p.public_key || !p.endpoint_host)
		return fail('Incomplete profile.');
	if (length(p.disguise))
		return fail('WireGuard only.');
	const address = filter(p.addresses, (a) => iptoarr(split(a, '/')[0]) && index(a, ':') < 0)[0];
	if (!address)
		return fail('No IPv4 address.');
	const ip = resolve(p.endpoint_host);
	if (!ip)
		return { state: 'dns' };
	// Like wg_out, leave the socket unmarked. Only forwarded devices and
	// the VPN DNS user get the mark that selects table 2100 and the kill switch.
	const device = match(output(`/sbin/ip route get ${ip}`), /\bdev ([a-zA-Z0-9_.-]+)/)?.[1];
	if (!device || device in [ 'wg_out', 'lo' ])
		return fail('No direct route.');
	if (access('/sys/class/net/' + LINK) || system([ 'ip', 'netns', 'add', NS ], 1000) != 0 ||
		system([ 'ip', 'link', 'add', LINK, 'type', 'wireguard' ], 1000) != 0 ||
		system([ 'ip', 'link', 'set', LINK, 'netns', NS ], 1000) != 0 ||
		!configure(p, ip, address))
		return fail('Setup failed.');
	// A handshake with the same keys would move the server's replies here.
	if (access('/sys/class/net/wg_out')) {
		const key = output(`/sbin/ip netns exec ${NS} wg show ${LINK} public-key`);
		const live = output('wg show wg_out public-key');
		const peers = output('wg show wg_out peers');
		if (!key || !live || !peers)
			return fail('Can’t read the active VPN.');
		if (key == live && p.public_key in split(peers, '\n'))
			return fail('Already in use.');
	}
	if (system([ 'ip', '-n', NS, 'link', 'set', LINK, 'up' ], 1000) != 0 ||
		system([ 'ip', '-n', NS, 'route', 'add', 'default', 'dev', LINK ], 1000) != 0)
		return fail('Setup failed.');
	// The same two addresses as vpn-dead.uc, inside the spare tunnel only.
	// A server can refuse a new client for some seconds, so a quick no is asked again.
	for (let start = clock(true)[0]; clock(true)[0] - start < 8; sleep(500))
		for (let host in [ '1.1.1.1', '9.9.9.9' ]) {
			const request = access('/usr/bin/curl', 'x')
				? [ 'curl', '-q', '-4', '-s', '-o', '/dev/null', '--noproxy', '*', '--interface', `if!${LINK}`,
					'--connect-timeout', '3', '-m', '4', `https://${host}/` ]
				: [ 'uclient-fetch', '-q', '-T', '4', '-O', '/dev/null', 'http://' + host ];
			if (system([ 'ip', 'netns', 'exec', NS, ...request ], 4500) == 0)
				return { state: 'ready', device };
		}
	const handshake = output(`/sbin/ip netns exec ${NS} wg show ${LINK} latest-handshakes`);
	if (!handshake)
		return fail('Can’t read the handshake.');
	return { state: +split(handshake, '\t')[1] ? 'blocked' : 'silent', device };
}

export function run(at) {
	clean();
	let answer;
	try {
		answer = probe(json(stdin.read('all')));
	}
	catch (e) {
		answer = { state: 'error', reason: 'Check failed.' };
	}
	clean();
	if (writefile(RESULT + '.new', sprintf('%J', { at, ...answer })))
		rename(RESULT + '.new', RESULT);
};
