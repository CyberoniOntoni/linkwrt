// Huawei HiLink. Only the collector talks to the modem. rpcd reads the last
// answer and the kernel's record of which USB device is plugged in now.
'use strict';

import { open, pipe, popen, readfile, readlink, realpath, rename } from 'fs';

const FILE = '/tmp/milkflint-modem.json';
const LIMIT = 16384;
const NETWORKS = {
	'1': ['2G', 'GSM'], '2': ['2G', 'GPRS'], '3': ['2G', 'EDGE'], '4': ['2G', 'EDGE'],
	'5': ['3G', 'WCDMA'], '6': ['3G', 'HSDPA'], '7': ['3G', 'HSUPA'], '8': ['3G', 'HSPA'],
	'9': ['3G', 'HSPA+'], '17': ['3G', 'HSPA+'], '18': ['3G', 'HSPA+'], '19': ['4G', 'LTE'],
};

function field(xml, name) {
	if (!xml || length(xml) > LIMIT || match(xml, /[&]|<!/) ||
		!match(xml, /^\s*(<\?xml[^>]*\?>\s*)?<response>.*<\/response>\s*$/s))
		return null;
	return trim(match(xml, regexp('<' + name + '>([^<]*)</' + name + '>'))?.[1] ?? '') || null;
}

export function session(xml) {
	const cookie = field(xml, 'SesInfo');
	return length(cookie) <= 512 && match(cookie ?? '', /^SessionID=[A-Za-z0-9_=.+\/-]+$/s) ? cookie : null;
};

function number(xml, name, pattern) {
	const digits = match(field(xml, name) ?? '', pattern)?.[1];
	return digits == null ? null : +digits;
}

function operatorName(name) {
	let count = 0;
	for (let i = 0; i < length(name); i++)
		if ((ord(name, i) & 0xc0) != 0x80 && ++count > 32)
			return substr(name, 0, i);
	return name;
}

export function parse(status, signal, plmn, month) {
	const code = field(status, 'CurrentNetworkType');
	const ex = field(status, 'CurrentNetworkTypeEx');
	const radio = ex == '101' && (!code || code == '19') ? NETWORKS[19] :
		ex == '19' || code == '20' ? ['5G', 'NR'] : NETWORKS[code];
	const generation = radio?.[0];
	const metric = generation == '2G' ? 'rssi' : generation == '3G' ? 'rscp' : 'rsrp';
	const dbm = generation ? number(signal, metric, /^(-[1-9][0-9]{1,2})dBm$/s) : null;
	const sinr = metric == 'rsrp' ? number(signal, 'sinr', /^(-?[0-9]{1,2})dB$/s) : null;
	const name = field(plmn, 'FullName') ?? field(plmn, 'ShortName');
	const operator = operatorName(name);
	const down = number(month, 'CurrentMonthDownload', /^([0-9]{1,15})$/s);
	const up = number(month, 'CurrentMonthUpload', /^([0-9]{1,15})$/s);
	const bytes = down != null && up != null ? down + up : null;
	const roam = field(status, 'RoamingStatus');
	const roaming = roam == '1' ? true : roam == '0' ? false : null;
	const state = field(status, 'ConnectionStatus');
	const connected = state == '901' ? true : state == '902' ? false : null;
	if (!radio && roaming == null && connected == null)
		return null;
	return { generation, network: radio?.[1], dbm, sinr, operator, roaming, bytes, connected };
};

export function gateway(state, device) {
	if (!state?.up || state.proto != 'dhcp' || state.l3_device != device)
		return null;
	for (let r in state.route ?? []) {
		if (r.target != '0.0.0.0' || r.mask != 0)
			continue;
		const ip = r.nexthop;
		const p = iptoarr(ip ?? '');
		if (length(p) == 4 && (p[0] == 10 || (p[0] == 172 && p[1] >= 16 && p[1] < 32) || (p[0] == 192 && p[1] == 168)))
			return ip;
	}
	return null;
};

function identity(device) {
	if (!match(device ?? '', /^[a-zA-Z0-9_-]{1,15}$/s))
		return null;
	const dev = `/sys/class/net/${device}/device`;
	const path = realpath(`${dev}/..`);
	if (!path)
		return null;
	const number = trim(readfile(`${path}/devnum`) ?? '');
	return match(number, /^[0-9]+$/s) ? `${path}:${number}` : null;
}

function hilink(device) {
	const dev = `/sys/class/net/${device}/device`;
	return match(readlink(`${dev}/driver`) ?? '', /\/(cdc_ether|rndis_host|cdc_ncm)$/s) &&
		trim(readfile(`${dev}/../idVendor`) ?? '') == '12d1';
}

export function fresh(cached, id, now) {
	return id && cached?.id == id && cached.time <= now && now - cached.time < 60;
};

export function mainDevice(routes) {
	let best = null;
	for (let line in split(routes, '\n')) {
		const f = split(line, '\t');
		if (f[1] == '00000000' && f[7] == '00000000' && (hex(f[3]) & 1) && (!best || +f[6] < +best[6]))
			best = f;
	}
	return best?.[0];
};

export function checkInternet(previous, id, now, ping) {
	if (fresh(previous, id, now))
		return previous;
	return { id, time: now, ok: ping('1.1.1.1') || ping('9.9.9.9') };
};

export function checkResult(check, id, now) {
	const age = now - check?.time;
	return check?.id == id && age >= 0 && age <= 180 ? { age, ok: check.ok } : null;
};

function cache() {
	try { return json(readfile(FILE, LIMIT) ?? '{}'); }
	catch (e) { return {}; }
}

export function query(device) {
	const id = identity(device);
	if (!id)
		return {};
	const cached = cache();
	const now = clock(true)[0];
	const age = now - cached?.time;
	if (!fresh(cached.check, id, now) || (hilink(device) && (!fresh(cached, id, now) || age >= 15)))
		system(`/usr/libexec/milkflint/limit 16 ucode -e 'import { run } from "/usr/libexec/milkflint/modem-info.uc"; run(ARGV[0]);' ${device} </dev/null >/dev/null 2>&1 &`);
	const main = mainDevice(readfile('/proc/net/route') ?? '') == device;
	const check = checkResult(cached.check, id, now);
	return fresh(cached, id, now) ? { main, check, age, reading: cached.reading } : { main, check };
};

function request(device, ip, path, cookie) {
	// The session goes down a pipe, never in the arguments or in a file.
	const ends = pipe();
	ends[1].write(cookie ? `header = "Cookie: ${cookie}"\n` : '');
	ends[1].close();
	const p = popen(`curl -q -fs --noproxy '*' --interface ${device} --max-time 1.7 --max-filesize ${LIMIT} -K - http://${ip}/api/${path} <&${ends[0].fileno()}`);
	ends[0].close();
	const xml = p?.read(LIMIT + 1);
	return p?.close() == 0 && length(xml) <= LIMIT ? xml : null;
}

export function collect(target, get) {
	const start = target();
	if (!start)
		return null;
	const cookie = session(get('webserver/SesTokInfo', null, start.gateway));
	if (!cookie)
		return null;
	const read = (path) => get(path, cookie, start.gateway);
	const reading = parse(read('monitoring/status'), read('device/signal'), read('net/current-plmn'), read('monitoring/month_statistics'));
	const end = target();
	if (!reading || end?.id != start.id || end.gateway != start.gateway)
		return null;
	return { id: start.id, time: clock(true)[0], reading };
};

export function run(device) {
	const lock = open(FILE + '.lock', 'w', 0o600);
	if (!lock?.lock('xn'))
		return;
	const driver = readlink(`/sys/class/net/${device}/device/driver`) ?? '';
	const line = match(driver, /\/(qmi_wwan|cdc_mbim)$/s) ? 'modem_4' : 'modem';
	function target() {
		const id = identity(device);
		if (!id)
			return null;
		const p = popen(`ubus call network.interface.${line} status`);
		const state = p?.read(LIMIT);
		if (p?.close() != 0)
			return null;
		const live = json(state);
		if (!live.up || live.l3_device != device)
			return null;
		return { id, gateway: hilink(device) ? gateway(live, device) : null };
	}
	const start = target();
	if (start) {
		const cached = cache();
		const check = checkInternet(cached.check, start.id, clock(true)[0],
			(ip) => system(`ping -4 -n -I ${device} -c 1 -s 0 -W 3 ${ip} >/dev/null 2>&1`) == 0);
		if (target()?.id != start.id)
			return;
		const info = start.gateway && collect(target, (path, cookie, ip) => request(device, ip, path, cookie));
		const data = sprintf('%J', { ...(info || cached), check });
		const out = open(FILE + '.new', 'w', 0o600);
		const written = out?.write(data);
		if (out?.close() && written == length(data))
			rename(FILE + '.new', FILE);
	}
	lock.close();
};
