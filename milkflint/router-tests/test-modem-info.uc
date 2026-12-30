import * as info from 'modem-info';

const cached = { time: 10, id: 'test', reading: { dbm: -89 } };
assert(info.sample(cached, 'test', 11).time == 10);
assert(info.sample(cached, 'test', 12).age == 2);
assert(!info.sample(cached, 'test', 13));

const signal = `<?xml version="1.0" encoding="UTF-8"?>
<response>
<pci>REDACTED</pci>
<sc></sc>
<cell_id>REDACTED</cell_id>
<rsrq>-8dB</rsrq>
<rsrp>-113dBm</rsrp>
<rssi>-85dBm</rssi>
<sinr>5dB</sinr>
<rscp></rscp>
<ecio></ecio>
<psatt>1</psatt>
<mode>7</mode>
<lte_bandwidth></lte_bandwidth>
<lte_bandinfo></lte_bandinfo>
</response>`;
const status = `<response>
<ConnectionStatus>902</ConnectionStatus>
<CurrentNetworkType>19</CurrentNetworkType>
<RoamingStatus>0</RoamingStatus>
<CurrentNetworkTypeEx>101</CurrentNetworkTypeEx>
<cellroam>1</cellroam>
</response>`;
const plmn = '<response><FullName>Mobile</FullName><ShortName>Mobile</ShortName><Rat>7</Rat></response>';
const month = `<response>
<CurrentMonthDownload>2751511194</CurrentMonthDownload>
<CurrentMonthUpload>369294224</CurrentMonthUpload>
<MonthDuration>195080</MonthDuration>
<MonthLastClearTime>2026-12-22</MonthLastClearTime>
</response>`;

const reading = info.parse(status, signal, plmn, month);
assert(reading.network == 'LTE' && reading.generation == '4G' && reading.dbm == -113 && reading.sinr == 5);
assert(info.liveSignal(signal).dbm == -113 && info.liveSignal(signal).sinr == 5);
assert(info.liveSignal('<response><mode>2</mode><rscp>-97dBm</rscp></response>').generation == '3G');
assert(info.liveSignal('<response><mode>1</mode><rssi>-98dBm</rssi></response>').generation == '2G');
assert(!info.liveSignal('<response><mode>7</mode><rssi>-80dBm</rssi></response>'));
assert(info.liveSignal('<response><mode>0</mode><rssi>-98dBm</rssi></response>').generation == '2G');
assert(!info.liveSignal('<response><mode>0</mode><rssi></rssi></response>'));
assert(!info.liveSignal('bad'));
assert(reading.operator == 'Mobile' && reading.roaming === false && reading.connected === false);
assert(reading.bytes == 3120805418 && !match(sprintf('%J', reading), /REDACTED/));
const edge = info.parse(replace(status, /19/, '4'), signal, plmn, month);
assert(edge.network == 'EDGE' && edge.dbm == -85);
const hspa = info.parse(replace(status, /19/, '9'), signal, plmn, month);
assert(hspa.network == 'HSPA+' && hspa.dbm == null);
assert(info.parse(replace(status, /19/, '9'), replace(signal, /<rscp>/, '<rscp>-97dBm'), '', '').dbm == -97);
assert(info.parse(replace(status, /902/, '901'), signal, '', '').connected === true);
assert(info.parse(replace(status, /<RoamingStatus>0/, '<RoamingStatus>1'), signal, '', '').roaming === true);
assert(info.parse(status, signal, replace(plmn, /Mobile/, 'ééééééééééééééééééééééééééééééééé'), '').operator == 'éééééééééééééééééééééééééééééééé');
assert(info.parse(status, '', '', '').dbm == null);
assert(info.parse(status, replace(signal, /-113dBm/, 'bad'), '', '').dbm == null);
assert(info.parse(status, signal, replace(plmn, /Mobile/, 'A&amp;B'), '').operator == null);
assert(info.parse(status, signal, replace(plmn, /Mobile/, '123456789012345678901234567890123'), '').operator == '12345678901234567890123456789012');
assert(info.parse(status, signal, '', replace(month, /369294224/, '')).bytes == null);
assert(!info.parse('garbage', signal, plmn, month));
assert(!info.parse(status + sprintf('%17000s', ''), signal, plmn, month));
assert(!info.session('<response><SesInfo>bad"cookie</SesInfo></response>'));
assert(!info.session('<response><SesInfo>SessionID=abc\nheader</SesInfo></response>'));

const route = { target: '0.0.0.0', mask: 0, nexthop: '172.16.0.1' };
const state = { up: true, proto: 'dhcp', l3_device: 'usb0', route: [route] };
assert(info.gateway(state, 'usb0') == route.nexthop);
assert(!info.gateway(state, 'usb1'));
for (let ip in ['172.32.0.1', '127.0.0.1', '172.16.0.256', '10.0.0.1:80', '10.0.0.1/']) {
	route.nexthop = ip;
	assert(!info.gateway(state, 'usb0'));
}

const cached = { id: '1-1:2', time: 10, reading };
assert(info.fresh(cached, '1-1:2', 69));
assert(!info.fresh(cached, '1-1:3', 11));
assert(!info.fresh(cached, '1-1:2', 70));
assert(!info.fresh(cached, '1-1:2', 9));
let attempts = 0;
function ping() {
	return ++attempts == 2;
}
const checked = info.checkInternet(null, '1-1:2', 10, ping);
assert(checked.ok && attempts == 2);
assert(info.checkInternet(checked, '1-1:2', 69, ping).ok && attempts == 2);
assert(!info.checkInternet(checked, '1-1:2', 70, ping).ok && attempts == 4);
assert(!info.checkInternet(checked, '1-1:3', 11, ping).ok && attempts == 6);
assert(info.checkResult(checked, '1-1:2', 190).age == 180);
assert(!info.checkResult(checked, '1-1:2', 191));
assert(!info.checkResult(checked, '1-1:3', 11));
assert(!info.checkResult(checked, '1-1:2', 9));
const routes = 'usb0\t00000000\t00000000\t0001\t0\t0\t30\t00000000\n' +
	'wan\t00000000\t00000000\t0001\t0\t0\t20\t00000000\n';
assert(info.mainDevice(routes) == 'wan');
assert(info.mainDevice(split(routes, '\n')[0]) == 'usb0');
let plugged = true;
const replies = {
	'webserver/SesTokInfo': '<response><SesInfo>SessionID=abc</SesInfo></response>',
	'monitoring/status': status,
	'device/signal': signal,
	'net/current-plmn': plmn,
	'monitoring/month_statistics': month,
};
if (ARGV[0] == 'server') {
	const socket = require('socket');
	const s = socket.listen('127.0.0.1', 18937, { socktype: socket.SOCK_STREAM }, 8, true);
	while (true) {
		const c = s.accept();
		let req = '';
		while (index(req, '\r\n\r\n') < 0 && length(req) < 4096) {
			const part = c.recv(4096);
			if (!part)
				break;
			req += part;
		}
		const path = substr(split(req, ' ')[1], 5);
		const mode = trim(require('fs').readfile('/tmp/modem-test/mode') ?? '');
		let body = replies[path];
		if (path != 'webserver/SesTokInfo' && !match(req, /\r\nCookie: SessionID=abc\r\n/))
			body = '';
		if (mode == 'large' && path == 'monitoring/status')
			body += sprintf('%17000s', '');
		if (mode == 'remove' && path == 'device/signal')
			require('fs').unlink('/tmp/modem-test/usb/devnum');
		if (mode == 'slow')
			sleep(2500);
		c.send('HTTP/1.0 200 OK\r\n\r\n' + body);
		c.close();
	}
}
function get(path, cookie) {
	if (path != 'webserver/SesTokInfo')
		assert(cookie == 'SessionID=abc');
	return replies[path];
}
function target() {
	return plugged ? { id: '1-1:2', gateway: '10.0.0.1' } : null;
}
assert(info.collect(target, get).reading.network == 'LTE');
assert(!info.collect(target, (path, cookie) => {
	plugged = false;
	return get(path, cookie);
}));
print('ok   HiLink replies, gateway, age and removal\n');
