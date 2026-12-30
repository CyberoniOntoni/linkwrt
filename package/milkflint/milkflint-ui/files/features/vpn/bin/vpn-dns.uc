// VPN client DNS forwarding (ui feature "vpn", /etc/init.d/milkflint-vpn):
// when "Use VPN's DNS" is on (milkflint.vpn_client.use_vpn_dns '1'), devices
// marked for the WireGuard client (wg_out) have their port-53 lookups sent to
// a dedicated dnsmasq instance on port 5455 running as user adguardvpn. Its
// DNS packets have their own routing rules so they reach the
// provider's DNS server through wg_out — and hit the kill switch if the tunnel
// drops — while local network names (*.lan, custom DNS records, private PTR)
// still come from the main dnsmasq on 127.0.0.1:53. Every other device, and
// the router itself (including resolving the VPN server's hostname), keeps
// using the router's DNS on port 53.
//
// When AdGuard Home is active, its prerouting dstnat (priority dstnat - 5)
// runs before this table's (dstnat - 2) and forwards the VPN client's lookups
// to 127.0.0.1:5455 after filtering; when AdGuard Home is off or restarting,
// this table catches marked devices directly so lookups never leak to the
// router's DNS.
'use strict';

import { readfile, writefile, mkdir, open } from 'fs';
import { connect } from 'ubus';
import { cursor } from 'uci';
import { active, kill_switch_on } from './vpn-dead.uc';

export const VPN_DNS_PORT = 5455;
export const VPN_USER = 'adguardvpn';
export const VPN_MARK = '0x10000000';
export const VPN_MASK = '0xf0000000';
export const TABLE = 'milkflint_vpn_dns';
export const DNSMASQ_LOCAL = '127.0.0.1#53';

const as_list = (v) => (type(v) == 'array') ? v : (v != null && v != '') ? [ v ] : [];

function ubus_call(object, method, args) {
	const bus = connect();
	const r = bus?.call(object, method, args ?? {});
	bus?.disconnect();
	return r;
}

function is_ipv4(s) {
	const m = match(s, /^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$/s);
	if (!m)
		return false;
	for (let i = 1; i <= 4; i++)
		if (+m[i] > 255)
			return false;
	return true;
}

function is_ipv6(s) {
	return index(s, ':') >= 0 && match(s, /^[0-9a-fA-F:]+$/s) != null && length(split(s, '::')) <= 2;
}

// Whether wg_out is enabled, has at least one marked source zone, and has
// "Use VPN's DNS" enabled with at least one usable server. Returns the list
// of usable server IPs (IPv6 servers are included only when wg_out has an IPv6
// address), or null when VPN DNS shouldn't run.
export function vpn_dns_servers(c) {
	if (!c)
		c = cursor();
	if (c.get('milkflint', 'mode', 'mode') == 'ap')
		return null;
	const iface = c.get_all('network', 'wg_out');
	if (!iface || iface.disabled == '1' || !(iface.proto in [ 'wireguard', 'amneziawg' ]))
		return null;
	const meta = c.get_all('milkflint', 'vpn_client');
	if (!meta || meta.use_vpn_dns != '1')
		return null;
	let has_source = false;
	c.foreach('firewall', 'rule', (r) => {
		if (r.enabled != '0' && match(r['.name'], /^wg_out_mark_[A-Za-z0-9_]+$/s))
			has_source = true;
	});
	if (!has_source)
		return null;
	const has_v6 = length(filter(as_list(iface.addresses), (a) => index(`${a}`, ':') >= 0)) > 0;
	const out = [];
	for (let raw in as_list(meta.dns)) {
		const ip = trim(`${raw}`);
		if (is_ipv4(ip) || (has_v6 && is_ipv6(ip))) {
			if (!(ip in out))
				push(out, ip);
		}
	}
	return length(out) ? out : null;
};

export function forwarder_running() {
	const svc = ubus_call('service', 'list', { name: 'milkflint-vpn' });
	return svc?.['milkflint-vpn']?.instances?.dns?.running == true;
};

// Arguments for the dedicated /usr/sbin/dnsmasq instance serving VPN devices
// on VPN_DNS_PORT as user adguardvpn; null when VPN DNS isn't active.
export function dnsmasq_args(c, direct) {
	if (!c)
		c = cursor();
	const servers = vpn_dns_servers(c);
	if (!servers)
		return null;
	const domain = c.get('dhcp', '@dnsmasq[0]', 'domain') ?? 'lan';
	const rebind = c.get('dhcp', '@dnsmasq[0]', 'rebind_protection') != '0';
	const rebind_localhost = c.get('dhcp', '@dnsmasq[0]', 'rebind_localhost') == '1';
	const cachesize = c.get('dhcp', '@dnsmasq[0]', 'cachesize') ?? '1000';
	const out = [
		'--conf-file=/dev/null',
		'--keep-in-foreground',
		'--no-resolv',
		'--no-hosts',
		'--no-poll',
		`--port=${VPN_DNS_PORT}`,
		`--cache-size=${match(`${cachesize}`, /^[0-9]+$/s) ? cachesize : '1000'}`,
		'--local-ttl=0',
	];
	// local domain names and private reverse lookups still come from the main dnsmasq
	if (match(domain, /^[A-Za-z0-9.-]+$/s))
		push(out, `--server=/${domain}/${DNSMASQ_LOCAL}`);
	for (let rev in [ '168.192.in-addr.arpa', '10.in-addr.arpa', 'd.f.ip6.arpa' ])
		push(out, `--server=/${rev}/${DNSMASQ_LOCAL}`);
	for (let n = 16; n <= 31; n++)
		push(out, `--server=/${n}.172.in-addr.arpa/${DNSMASQ_LOCAL}`);

	// custom DNS records defined on the DNS page (dhcp domain sections)
	const custom_domains = [];
	const seen_domain = {};
	c.foreach('dhcp', 'domain', (d) => {
		const name = trim(`${d.name ?? ''}`);
		if (name == '' || !match(name, /^[A-Za-z0-9.-]+$/s) || seen_domain[name])
			return;
		seen_domain[name] = true;
		push(custom_domains, name);
		push(out, `--server=/${name}/${DNSMASQ_LOCAL}`);
	});

	// Even if the old fallthrough is still there, the kill switch wins.
	// Only local names and an actual fallthrough may ask the router.
	const provider = filter(servers, (s) => {
		const a = iptoarr(s);
		return a && (length(a) == 4 ? a[0] != 127 : arrtoip(a) != '::1' && !match(arrtoip(a), /^::ffff:/));
	});
	for (let s in (direct ?? active()) && !kill_switch_on(c) ? [ DNSMASQ_LOCAL ] : provider)
		push(out, `--server=${s}`);

	if (rebind) {
		push(out, '--stop-dns-rebind');
		if (rebind_localhost)
			push(out, '--rebind-localhost-ok');
		if (match(domain, /^[A-Za-z0-9.-]+$/s))
			push(out, `--rebind-domain-ok=/${domain}/`);
		for (let d in custom_domains)
			push(out, `--rebind-domain-ok=/${d}/`);
		for (let d in as_list(c.get('dhcp', '@dnsmasq[0]', 'rebind_domain'))) {
			const clean = trim(replace(`${d}`, /^\/|\/$/gs, ''));
			if (clean != '' && match(clean, /^[A-Za-z0-9.-]+$/s))
				push(out, `--rebind-domain-ok=/${clean}/`);
		}
	}
	return out;
};

// The interfaces of the inside zones (no masquerading), and of the zones the
// DNS page's intercept covers, falling back to UCI network.<name>.device when
// an interface isn't up yet during boot.
export function zone_devices(c) {
	if (!c)
		c = cursor();
	const l3 = {};
	for (let i in ubus_call('network.interface', 'dump')?.interface ?? [])
		if (i.l3_device || i.device)
			l3[i.interface] = i.l3_device ?? i.device;
	c.foreach('network', 'interface', (i) => {
		const name = i['.name'];
		if (!l3[name] && (i.device || i.ifname))
			l3[name] = i.device ?? i.ifname;
	});
	const devices = {};
	const inside = [], outside = [];
	c.foreach('firewall', 'zone', (z) => {
		const devs = [ ...as_list(z.device) ];
		for (let n in as_list(z.network))
			if (l3[n])
				push(devs, l3[n]);
		devices[z.name] = devs;
		if (z.enabled == '0')
			return;
		const networks = as_list(z.network);
		const internet = z.name in [ 'wan', 'wg_out' ] || 'wan' in networks || 'wan6' in networks;
		const list = internet || z.masq == '1' || z.masq6 == '1' ? outside : inside;
		for (let d in devs)
			if (!(d in list))
				push(list, d);
	});
	const caught = [];
	c.foreach('firewall', 'redirect', (r) => {
		if (!match(r['.name'], /^milkflint_dns_intercept(_[A-Za-z0-9_]+)?$/s) || r.enabled == '0')
			return;
		for (let d in devices[r.src] ?? [])
			if (!(d in caught))
				push(caught, d);
	});
	return { home: sort(filter(inside, (d) => !(d in outside))), intercept: sort(caught) };
};

function vpn_uid() {
	const m = match(readfile('/etc/passwd') ?? '', regexp(`(^|\\n)${VPN_USER}:[^:]*:([0-9]+):`));
	return m ? +m[2] : null;
}

function nft_set(name, elems) {
	return `\tset ${name} {\n\t\ttype ifname\n` +
		(length(elems) ? `\t\telements = { ${join(', ', map(elems, (d) => sprintf('%J', d)))} }\n` : '') +
		'\t}\n';
}

export function ruleset(c, z, uid) {
	if (!c)
		c = cursor();
	uid ??= vpn_uid();
	if (uid == null || !vpn_dns_servers(c))
		return null;
	z ??= zone_devices(c);
	const mark = `meta mark & ${VPN_MASK} == ${VPN_MARK}`;
	return `table inet ${TABLE}\ndelete table inet ${TABLE}\n` +
		`table inet ${TABLE} {\n` +
		nft_set('home', z.home) +
		nft_set('intercept', z.intercept) +
		'\tchain dstnat {\n' +
		'\t\ttype nat hook prerouting priority dstnat - 2; policy accept;\n' +
		`\t\t${mark} meta l4proto { tcp, udp } th dport 53 iifname @home fib daddr type local counter redirect to :${VPN_DNS_PORT} comment "LinkWRT: VPN devices' lookups to the router go to VPN DNS"\n` +
		`\t\t${mark} meta l4proto { tcp, udp } th dport 53 iifname @intercept counter redirect to :${VPN_DNS_PORT} comment "LinkWRT: caught lookups from VPN devices go to VPN DNS"\n` +
		'\t}\n' +
		'\tchain vpn_out {\n' +
		'\t\ttype route hook output priority mangle; policy accept;\n' +
		'\t\tfib daddr type local return\n' +
		// Marking the packet makes the kernel look up the route again without the protocol or port.
		`\t\tmeta skuid ${uid} meta l4proto { tcp, udp } th dport 53 accept\n` +
		`\t\tmeta skuid ${uid} meta mark set meta mark & 0x0fffffff | ${VPN_MARK} counter comment "LinkWRT: VPN DNS lookups go out through the tunnel"\n` +
		'\t}\n' +
		'\tchain check_dns {\n' +
		'\t\ttype filter hook output priority mangle - 1; policy accept;\n' +
		`\t\tmeta skuid != ${uid} return\n` +
		'\t\tmeta l4proto { tcp, udp } th dport 53 ip daddr 127.0.0.1 return\n' +
		'\t\tmeta l4proto { tcp, udp } th dport 53 fib daddr type local drop\n' +
		'\t\tmeta l4proto { tcp, udp } th dport 53 oifname @home return\n' +
		'\t\tmeta l4proto { tcp, udp } th dport 53 oifname != "wg_out" drop\n' +
		// Multi-WAN's mark for "not over a line": with another one the route is looked up again, without the port.
		`\t\tmeta l4proto { tcp, udp } th dport 53 meta mark set meta mark | ${+c.get('mwan3', 'globals', 'mmx_mask') || 0x3f00}\n` +
		'\t}\n' +
		'}\n';
};

// The local table wins. Only directly connected networks at home may
// use main. Past them, stop at the tunnel even with the kill switch off.
function dns_rules(home) {
	const rtnl = require('rtnl');
	const rt = rtnl.const, request = rtnl.request;
	const uid = vpn_uid();
	const lock = uid != null && open('/var/lock/milkflint-vpn-dns', 'a');
	if (!lock || !lock.lock('x'))
		return false;
	let ok = true;
	// An older ucode answers null to a change that worked and to an empty list; false is an error.
	for (let family in [ rt.AF_INET, rt.AF_INET6 ]) {
		const rules = request(rt.RTM_GETRULE, rt.NLM_F_DUMP, { family });
		const routes = home ? request(rt.RTM_GETROUTE, rt.NLM_F_DUMP, { family }) ?? [] : [];
		if (!rules || !routes) {
			ok = false;
			continue;
		}
		const wanted = {};
		const key = (r) => `${r.priority}:${r.ip_proto}:${r.dst ?? ''}`;
		if (home) {
			for (let ip_proto in [ 17, 6 ]) {
				const dns = { family, uid_range: [ uid, uid ], ip_proto, dport_range: [ 53, 53 ] };
				const lookup = { ...dns, action: rt.FR_ACT_TO_TBL };
				for (let r in routes)
					if (r.table == rt.RT_TABLE_MAIN && r.type == rt.RTN_UNICAST && r.dst && !r.gateway && r.oif in home)
						wanted[`896:${ip_proto}:${r.dst}`] = {
							...lookup, priority: 896, dst: r.dst, table: rt.RT_TABLE_MAIN, suppress_prefixlen: 0
						};
				wanted[`897:${ip_proto}:`] = { ...lookup, priority: 897, table: 2100 };
				wanted[`898:${ip_proto}:`] = { ...dns, priority: 898, action: rt.FR_ACT_UNREACHABLE };
			}
		}
		for (let r in rules) {
			if (!(r.priority in [ 896, 897, 898 ]) || r.uid_range?.[0] != uid || r.uid_range[1] != uid ||
			    !(r.ip_proto in [ 17, 6 ]) || r.dport_range?.[0] != 53 || r.dport_range[1] != 53)
				continue;
			const want = wanted[key(r)];
			if (want && want.action == r.action && (want.table ?? 0) == r.table &&
			    (want.suppress_prefixlen ?? -1) == r.suppress_prefixlen)
				delete wanted[key(r)];
			else if (request(rt.RTM_DELRULE, rt.NLM_F_ACK, r) === false)
				ok = false;
		}
		for (let rule in values(wanted))
			if (request(rt.RTM_NEWRULE, rt.NLM_F_CREATE | rt.NLM_F_EXCL | rt.NLM_F_ACK, rule) === false)
				ok = false;
	}
	lock.close();
	return ok;
}

export function clear_nft() {
	system(`nft delete table inet ${TABLE} 2>/dev/null`);
	dns_rules(null);
};

export function apply_nft(c) {
	c ??= cursor();
	if (!vpn_dns_servers(c)) {
		clear_nft();
		return false;
	}
	const z = zone_devices(c);
	const text = ruleset(c, z);
	mkdir('/var/run/milkflint', 0o755);
	const f = '/var/run/milkflint/vpn-dns.nft';
	// Keep the redirect in place even when the forwarder cannot start.
	if (text && writefile(f, text) && system(`nft -f ${f}`) == 0)
		return dns_rules(z.home);
	// Even on the first start a failed load must not leave the router's DNS open.
	system(`nft 'table inet ${TABLE} { chain closed { type filter hook prerouting priority mangle + 1; ` +
		`meta mark & ${VPN_MASK} == ${VPN_MARK} meta l4proto { tcp, udp } th dport 53 drop; }; }'`);
	return false;
};
