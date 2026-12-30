// The kill switch's second lock (ui feature "vpn", /etc/init.d/milkflint-vpn).
//
// The firewall marks the packets of the VPN's devices, and the routing rules and
// its own leak rule go by that mark. While the firewall restarts, its table is
// gone for a moment, and with it the mark: the packets then go straight out.
// This table is not the firewall's, so it stays. It knows the devices by their
// interface and MAC address, not by the mark.
//
// It also refuses a lookup from them that still arrives at port 53. The redirect
// to the VPN's DNS sees only the first packet of a connection, so one that was
// there before the VPN would go on asking the router's DNS. After a refusal the
// device asks again on a new connection.
'use strict';

import { cursor } from 'uci';
import { connect } from 'ubus';
import { popen } from 'fs';
import { client_enabled, kill_switch_on } from './vpn-dead.uc';
import { vpn_dns_servers } from './vpn-dns.uc';

export const TABLE = 'milkflint_vpn_guard';

const as_list = (v) => (type(v) == 'array') ? v : (v != null && v != '') ? [ v ] : [];
const macs = (r) => filter(map(as_list(r?.src_mac), lc), (m) => match(m, /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/s));
const quoted = (list) => `{ ${join(', ', list)} }`;

// The names of a zone's interfaces: what netifd says, and what the settings say
// while one is down.
function devices_of(c, zone, dump) {
	const out = [];
	const add = (d) => {
		if (match(d ?? '', /^[A-Za-z0-9._-]{1,15}$/s) && !(sprintf('%J', d) in out))
			push(out, sprintf('%J', d));
	};
	map(as_list(zone?.device), add);
	for (let name in as_list(zone?.network)) {
		for (let i in dump)
			if (i.interface == name)
				add(i.l3_device ?? i.device);
		const i = c.get_all('network', name);
		add(i?.device);
		if (i?.proto in [ 'pppoe', 'pptp', 'l2tp' ])
			add(`${i.proto}-${name}`);
	}
	return out;
}

// The table as text, or null when there is nothing to guard.
export function ruleset(c, dump) {
	if (!client_enabled(c) || c.get('milkflint', 'mode', 'mode') == 'ap')
		return null;
	const kill = kill_switch_on(c), dns = vpn_dns_servers(c) != null;
	const zones = {};
	let internet = [];
	c.foreach('firewall', 'zone', (z) => {
		zones[z.name] = z;
		const networks = as_list(z.network);
		if (z.name == 'wan' || 'wan' in networks || 'wan6' in networks)
			internet = [ ...internet, ...filter(devices_of(c, z, dump), (d) => !(d in internet)) ];
	});
	// "Sites that go direct" lose the mark on purpose, and only the firewall knows their addresses
	const direct = filter([ 'wg_out_direct4', 'wg_out_direct6' ], (name) => {
		const r = c.get_all('firewall', name);
		return r && r.enabled != '0';
	});
	const skip = c.get_all('firewall', 'wg_out_skip');
	let forward = '', input = '';
	c.foreach('firewall', 'rule', (r) => {
		if (r.enabled == '0' || !match(r['.name'], /^wg_out_mark_[A-Za-z0-9_]+$/s))
			return;
		const from = devices_of(c, zones[r.src], dump);
		if (!length(from))
			return;
		let who = `iifname ${quoted(from)}`;
		if (length(as_list(r.src_mac))) {
			if (!length(macs(r)))
				return;
			who += ` ether saddr ${quoted(macs(r))}`;
		}
		else if (r.src == skip?.src && skip.enabled != '0' && length(macs(skip)))
			who += ` ether saddr != ${quoted(macs(skip))}`;
		if (kill && !length(direct) && length(internet))
			forward += `\t\t${who} oifname ${quoted(internet)} counter drop comment "LinkWRT: kill switch, also while the firewall restarts"\n`;
		if (dns)
			input += `\t\t${who} meta l4proto { tcp, udp } th dport 53 counter reject comment "LinkWRT: a VPN device's lookup that missed the VPN DNS"\n`;
	});
	if (forward == '' && input == '')
		return null;
	return `table inet ${TABLE}\ndelete table inet ${TABLE}\ntable inet ${TABLE} {\n` +
		`\tchain forward {\n\t\ttype filter hook forward priority filter - 5; policy accept;\n${forward}\t}\n` +
		`\tchain input {\n\t\ttype filter hook input priority filter - 5; policy accept;\n${input}\t}\n}\n`;
};

export function apply() {
	const bus = connect();
	const dump = bus?.call('network.interface', 'dump', {})?.interface ?? [];
	bus?.disconnect();
	const text = ruleset(cursor(), dump) ?? `table inet ${TABLE}\ndelete table inet ${TABLE}\n`;
	const p = popen('nft -f -', 'w');
	if (!p)
		return false;
	p.write(text);
	return p.close() == 0;
};
