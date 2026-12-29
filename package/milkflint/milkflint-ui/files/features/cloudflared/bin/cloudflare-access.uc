// Sign-in with Cloudflare Access (ui feature "cloudflared"): its settings, the
// team's public keys, and the check of a pass. A pass is the token (a JWT,
// signed with RS256) that Cloudflare puts in the CF_Authorization cookie of
// whoever got through the Access application.
'use strict';

import { sha256 } from 'digest';
import { chmod, open, popen, readfile, rename, unlink } from 'fs';
import { cursor } from 'uci';

const KEYS = '/var/run/milkflint-access-keys.json';
const LAST = '/var/run/milkflint-access-last.json';
// Cloudflare changes the keys every 6 weeks and accepts the old one for 7 days
const KEYS_FRESH = 86400;
const KEYS_USABLE = 7 * 86400;
// a pass with an unknown key makes the router ask again, but not each time
const ASK_AGAIN = 60;
const ASK_AGAIN_EMPTY = 10;
// how far the router's clock may be behind Cloudflare's
const SKEW = 60;
const MAX_PASS = 8192;

function parse(text) {
	try {
		return json(text);
	}
	catch (e) {
		return null;
	}
}

function b64url(text) {
	if (type(text) != 'string' || !match(text, /^[A-Za-z0-9_-]+$/s))
		return null;
	text = replace(replace(text, /-/g, '+'), /_/g, '/');
	while (length(text) % 4)
		text += '=';
	return b64dec(text);
}

// for root only, and whole or not at all
function write_private(path, data) {
	const tmp = `${path}.${hexenc(readfile('/dev/urandom', 6))}`;
	const f = open(tmp, 'wx', 0o600);
	if (!f)
		return false;
	const text = sprintf('%J', data);
	const wrote = f.write(text) == length(text);
	if (f.close() != true || !wrote || !chmod(tmp, 0o600) || !rename(tmp, path)) {
		unlink(tmp);
		return false;
	}
	return true;
}

// --- RSA with numbers of 24-bit limbs, lowest first. ucode has 64-bit
// integers, so a column of products fits. Only public values pass through
// here, so it need not take the same time for each.

const BITS = 24;
const MASK = 0xffffff;

function limbs(hexed) {
	const out = [];
	while (length(hexed) % 6)
		hexed = '0' + hexed;
	for (let i = length(hexed); i > 0; i -= 6)
		push(out, hex(substr(hexed, i - 6, 6)));
	return out;
}

function to_hex(a, digits) {
	let out = '';
	for (let i = length(a) - 1; i >= 0; i--)
		out += sprintf('%06x', a[i]);
	return substr(out, -digits);
}

function not_less(a, b) {
	for (let i = length(b) - 1; i >= 0; i--)
		if (a[i] != b[i])
			return a[i] > b[i];
	return true;
}

function subtract(a, b) {
	let borrow = 0;
	for (let i = 0; i < length(b); i++) {
		const v = a[i] - b[i] - borrow;
		borrow = v < 0 ? 1 : 0;
		a[i] = v & MASK;
	}
}

// Montgomery: a * b / 2^(24k) mod n
function multiply(a, b, n, inv) {
	const k = length(n), t = [];
	for (let i = 0; i <= k; i++)
		t[i] = 0;
	for (let i = 0; i < k; i++) {
		const x = a[i];
		const m = (((t[0] + x * b[0]) & MASK) * inv) & MASK;
		let c = (t[0] + x * b[0] + m * n[0]) >> BITS;
		for (let j = 1; j < k; j++) {
			c += t[j] + x * b[j] + m * n[j];
			t[j - 1] = c & MASK;
			c >>= BITS;
		}
		c += t[k];
		t[k - 1] = c & MASK;
		t[k] = c >> BITS;
	}
	if (t[k] || not_less(t, n))
		subtract(t, n);
	return slice(t, 0, k);
}

function twice(r, n) {
	let c = 0;
	for (let i = 0; i < length(n); i++) {
		const v = (r[i] << 1) | c;
		r[i] = v & MASK;
		c = v >> BITS;
	}
	if (c || not_less(r, n))
		subtract(r, n);
}

// 2^(48k) mod n, which takes a number into Montgomery's form
function square_of_radix(n, bits, inv) {
	const k = length(n), r = [];
	for (let i = 0; i < k; i++)
		r[i] = 0;
	// 2^(bits - 1) is less than n, whose highest bit is set; from there to 2^(24k)
	r[int((bits - 1) / BITS)] = 1 << ((bits - 1) % BITS);
	for (let i = bits - 1; i < k * BITS; i++)
		twice(r, n);
	// that is 1 in Montgomery's form. Now 2^(24k) in that form.
	let x = r;
	for (let bit = 1 << 15; bit; bit >>= 1) {
		x = multiply(x, x, n, inv);
		if (k * BITS & bit)
			twice(x, n);
	}
	return x;
}

// Is `signature` (hex) the key's RS256 signature of `text`? RFC 8017, 8.2.2:
// it builds the whole padded block and compares, and parses nothing.
function signed(text, signature, key) {
	const n = limbs(key.n), s = limbs(signature), k = length(n);
	if (length(signature) != length(key.n) || not_less(s, n))
		return false;
	let inv = 1;
	for (let i = 0; i < 5; i++)
		inv = (inv * (2 - n[0] * inv)) & MASK;
	inv = -inv & MASK;
	// s ^ 65537 mod n
	let x = multiply(s, square_of_radix(n, 4 * length(key.n), inv), n, inv);
	for (let i = 0; i < 16; i++)
		x = multiply(x, x, n, inv);
	x = multiply(x, s, n, inv);
	const end = `003031300d060960864801650304020105000420${sha256(text)}`;
	let block = '0001';
	for (let i = length(block) + length(end); i < length(key.n); i += 2)
		block += 'ff';
	return to_hex(x, length(key.n)) == block + end;
}

// --- settings

function is_team(team) {
	return type(team) == 'string' && match(team, /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/s) != null;
}

function is_aud(aud) {
	return type(aud) == 'string' && match(aud, /^[0-9a-f]{64}$/s) != null;
}

// lower case, and nothing that a log line or a page could trip over
function is_email(email) {
	return type(email) == 'string' && length(email) <= 254 && match(email, /^[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9.-]+$/s) != null;
}

function settings() {
	const s = cursor().get_all('milkflint', 'cloudflared') ?? {};
	const emails = type(s.access_email) == 'array' ? s.access_email : type(s.access_email) == 'string' ? [ s.access_email ] : [];
	return {
		enabled: s.access == '1',
		team: is_team(s.access_team) ? s.access_team : '',
		aud: is_aud(s.access_aud) ? s.access_aud : '',
		emails: filter(emails, is_email),
	};
}

function complete(set) {
	return set.team != '' && set.aud != '' && length(set.emails) > 0;
}

function app_of(set) {
	return `${set.team} ${set.aud}`;
}

// May this session stay? It was opened for an address with a pass for one
// application (`app` of check).
function still_allowed(email, app) {
	const set = settings();
	return set.enabled && complete(set) && email in set.emails && app == app_of(set);
}

// --- the team's keys

function saved_keys(team) {
	const saved = parse(readfile(KEYS) ?? '');
	return saved?.team == team && type(saved.keys) == 'array' ? saved : null;
}

// The keys of a team from Cloudflare, or null when it did not answer with any.
function fetch_keys(team) {
	if (!is_team(team))
		return null;
	// is_team leaves nothing in it for the shell
	const p = popen(`uclient-fetch -q -T 8 -O - 'https://${team}/cdn-cgi/access/certs' 2>/dev/null | head -c 65537`, 'r');
	const answer = parse(p?.read('all') ?? '');
	p?.close();
	const keys = [];
	for (let jwk in type(answer?.keys) == 'array' ? slice(answer.keys, 0, 8) : []) {
		const n = b64url(jwk?.n);
		if (jwk?.kty != 'RSA' || jwk.e != 'AQAB' || type(jwk.kid) != 'string' || n == null)
			continue;
		// 2048 to 4096 bits, and odd, or the arithmetic does not hold
		if (length(n) < 256 || length(n) > 512 || !(ord(n, 0) & 0x80) || !(ord(n, -1) & 1))
			continue;
		push(keys, { kid: jwk.kid, n: hexenc(n) });
	}
	if (!length(keys))
		return null;
	const saved = { team, time: time(), asked: time(), keys };
	write_private(KEYS, saved);
	return saved;
}

function find_key(team, kid) {
	const now = time();
	let saved = saved_keys(team);
	const find = () => filter(saved?.keys ?? [], (k) => k.kid == kid)[0];
	// a clock that went back makes an age negative
	const age = saved ? now - saved.time : -1;
	const waited = saved ? now - saved.asked : -1;
	// without any key a sign-in waits for the internet, so it asks again sooner
	const pause = length(saved?.keys ?? []) ? ASK_AGAIN : ASK_AGAIN_EMPTY;
	if ((!find() || age < 0 || age > KEYS_FRESH) && (waited < 0 || waited > pause)) {
		const fetched = fetch_keys(team);
		if (fetched)
			saved = fetched;
		else {
			saved = { ...(saved ?? { team, time: 0, keys: [] }), asked: now };
			write_private(KEYS, saved);
		}
	}
	if (now - saved.time > KEYS_USABLE)
		return { error: 'keys' };
	const key = find();
	return key ? { key } : { error: 'invalid' };
}

// --- the pass

// Whose pass is it? { email, app } when it opens the router, or { error }:
// 'off', 'none', 'invalid', 'expired', 'clock', 'keys', or 'unlisted' with
// the address. An address is only told after its signature was checked.
function check(pass) {
	const set = settings();
	if (!set.enabled || !complete(set))
		return { error: 'off' };
	if (type(pass) != 'string' || pass == '')
		return { error: 'none' };
	const parts = length(pass) <= MAX_PASS ? split(pass, '.') : [];
	if (length(parts) != 3)
		return { error: 'invalid' };
	const head = parse(b64url(parts[0]) ?? ''), body = parse(b64url(parts[1]) ?? ''), signature = b64url(parts[2]);
	if (type(head) != 'object' || type(body) != 'object' || signature == null)
		return { error: 'invalid' };
	if (head.alg != 'RS256' || type(head.kid) != 'string' || head.crit != null)
		return { error: 'invalid' };
	const aud = type(body.aud) == 'array' ? body.aud : [ body.aud ];
	if (body.iss != `https://${set.team}` || !(set.aud in aud) || body.type != 'app')
		return { error: 'invalid' };
	const now = time();
	if (type(body.exp) != 'int' || type(body.iat) != 'int' || (body.nbf != null && type(body.nbf) != 'int'))
		return { error: 'invalid' };
	if (body.exp <= now)
		return { error: 'expired' };
	if (max(body.iat, body.nbf ?? 0) > now + SKEW)
		return { error: 'clock' };
	const found = find_key(set.team, head.kid);
	if (found.error)
		return found;
	if (!signed(`${parts[0]}.${parts[1]}`, hexenc(signature), found.key))
		return { error: 'invalid' };
	const email = type(body.email) == 'string' ? lc(body.email) : '';
	if (!is_email(email))
		return { error: 'invalid' };
	return email in set.emails ? { email, app: app_of(set) } : { error: 'unlisted', email };
}

function last() {
	const saved = parse(readfile(LAST) ?? '');
	return { time: type(saved?.time) == 'int' ? saved.time : 0, email: is_email(saved?.email) ? saved.email : '' };
}

function note_sign_in(email) {
	write_private(LAST, { time: time(), email });
}

export { check, complete, fetch_keys, is_aud, is_email, is_team, last, note_sign_in, saved_keys, settings, still_allowed };
