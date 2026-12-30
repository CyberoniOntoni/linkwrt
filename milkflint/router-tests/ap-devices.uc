// Live Traffic of an access point: who is on it, and how fast (issue 108).
'use strict';

import { add_stations, ap_devices } from '/usr/libexec/milkflint/ap-devices.uc';

let failed = 0;
function same(what, got, want) {
	const ok = sprintf('%J', got) == sprintf('%J', want);
	print(ok ? 'ok' : 'FAIL', ` - ${what}`, ok ? '' : sprintf(': %J, not %J', got, want), '\n');
	if (!ok)
		failed = 1;
}

const PHONE = '52:54:00:00:00:01', NAS = '52:54:00:00:00:02', TV = '52:54:00:00:00:03', MAIN = '52:54:00:00:00:09';
const was = add_stations({}, { clients: { [uc(PHONE)]: { bytes: { rx: 1000, tx: 5000 } } } }, '5g');
const now = add_stations({}, { clients: { [uc(PHONE)]: { bytes: { rx: 1300, tx: 9000 } } } }, '5g');
const ports = { [PHONE]: 5, [NAS]: 2, [TV]: 1, [MAIN]: 1, '52:54:00:00:00:77': 2 };
const known = { [PHONE]: { ip: '192.168.1.20', name: 'phone' }, [NAS]: { ip: '192.168.1.3' }, [TV]: { ip: '192.168.1.4', name: 'tv' } };
const got = ap_devices(now, was, 2, ports, MAIN, known);
same('its Wi-Fi device and the one on its cable, not what is behind the main router', map(got, (d) => [ d.name, d.band, d.ip ]), [ [ 'phone', '5g', '192.168.1.20' ], [ '192.168.1.3', 'lan', '192.168.1.3' ] ]);
same('what the access point sent is the download', [ got[0].downBps, got[0].upBps ], [ 2000, 150 ]);
same('no speed without a sample before', ap_devices(now, null, 0, ports, MAIN, known)[0].downBps, 0);
same('a device that came back does not get a negative speed', ap_devices(was, now, 2, ports, MAIN, known)[0].downBps, 0);
same('without the main router, nobody is said to be on a cable', length(ap_devices(now, was, 2, ports, null, known)), 1);
const mlo = { clients: { [PHONE]: { links: [ {}, {} ], bytes: { rx: 7, tx: 9 } } } };
same('a device on two bands is one', add_stations(add_stations({}, mlo, '5g'), mlo, '6g'), { [PHONE]: { band: 'mlo', down: 9, up: 7 } });
same('nothing at all', ap_devices({}, null, 0, {}, null, {}), []);
exit(failed);
