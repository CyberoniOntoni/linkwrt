// Keep odhcpd running when IPv6 is serving the LAN. mesh11sd used to stop
// it at boot even with mesh idle, and the IPv6 page only wrote UCI.
'use strict';

import { access } from 'fs';
import { cursor } from 'uci';

function lan_serving() {
	const c = cursor();
	const ra = c.get('dhcp', 'lan', 'ra') ?? '';
	const dhcpv6 = c.get('dhcp', 'lan', 'dhcpv6') ?? '';
	return ra == 'server' || ra == 'relay' || dhcpv6 == 'server' || dhcpv6 == 'relay';
}

// IPv6 is off: the internet port does not ask for it, and the LAN gives none out.
function all_off() {
	const c = cursor();
	return !lan_serving() && (c.get('network', 'wan6') == null || c.get('network', 'wan6', 'disabled') == '1');
}

function sync_odhcpd() {
	const on = lan_serving();
	let ok = true;
	if (on) {
		ok = system('/etc/init.d/odhcpd enable >/dev/null 2>&1') == 0 && ok;
		ok = system('/etc/init.d/odhcpd restart >/dev/null 2>&1') == 0 && ok;
	}
	// Guest networks and VLANs keep their own settings for when it is on again, so the
	// service stops: nobody gets an address, not even a local one.
	else if (all_off() && access('/etc/init.d/odhcpd'))
		ok = system('/etc/init.d/odhcpd disable >/dev/null 2>&1; /etc/init.d/odhcpd stop >/dev/null 2>&1') == 0 && ok;
	const running = system('pidof odhcpd >/dev/null 2>&1') == 0;
	return { enabled: on, running, ok, ...(ok ? {} : { error: 'odhcpd service command failed.' }) };
}

return {
	'milkflint.ipv6': {
		status: {
			call: function() {
				return {
					enabled: lan_serving(),
					running: system('pidof odhcpd >/dev/null 2>&1') == 0,
				};
			}
		},
		sync: {
			call: function() {
				return sync_odhcpd();
			}
		}
	}
};
