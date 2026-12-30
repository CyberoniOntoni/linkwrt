// Live Traffic of an access point. Its devices' traffic goes straight through the bridge, so the
// table of connections does not have it. What the Wi-Fi counts for each device gives the speeds,
// and the bridge knows who is on a cable here.
'use strict';

/** What hostapd's get_clients counted: { mac: { band, down, up } }. A device with more links is once in it. */
export function add_stations(out, said, band) {
	for (let mac, c in said?.clients ?? {}) {
		const s = out[lc(mac)] ??= { band, down: 0, up: 0 };
		if (length(c?.links ?? []) > 1)
			s.band = 'mlo';
		// tx is what the access point sent: a download. Each link tells the same total.
		s.down = max(s.down, int(c?.bytes?.tx ?? 0));
		s.up = max(s.up, int(c?.bytes?.rx ?? 0));
	}
	return out;
};

/**
 * now, was: add_stations() of this sample and the one before, seconds: between them (0: no speeds)
 * ports: address to bridge port, gateway: the address of the main router, known: { mac: { ip, name } }
 */
export function ap_devices(now, was, seconds, ports, gateway, known) {
	const out = [];
	const add = (mac, band, down, up, down_bps, up_bps) => {
		const ip = known[mac]?.ip ?? '';
		push(out, {
			id: mac, ip, mac, name: known[mac]?.name || ip || mac, band, flows: 0, rxBytes: down, txBytes: up,
			downBps: down_bps, upBps: up_bps, topService: ''
		});
	};
	for (let mac, s in now) {
		const old = seconds > 0 ? was?.[mac] : null;
		// less than before: it left and came back
		const speed = (key) => old && s[key] > old[key] ? (s[key] - old[key]) / seconds : 0;
		add(mac, s.band, s.down, s.up, speed('down'), speed('up'));
	}
	// all that is behind the port of the main router is not on this access point
	const uplink = ports?.[gateway ?? ''];
	if (uplink != null)
		for (let mac, port in ports)
			if (port != uplink && !now[mac] && known[mac])
				add(mac, 'lan', 0, 0, 0, 0);
	return out;
};
