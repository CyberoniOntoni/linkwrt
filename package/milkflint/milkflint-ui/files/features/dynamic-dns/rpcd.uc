// Read the DDNS service list without returning passwords or token material.
'use strict';

import { access, open } from 'fs';
import { cursor } from 'uci';

const LOG_BYTES = 32768;

// the end of a small file, or ''
function tail(path, bytes) {
	const f = open(path, 'r');
	if (!f)
		return '';
	f.seek(0, 2);
	const size = f.tell();
	f.seek(size > bytes ? size - bytes : 0, 0);
	const text = f.read(bytes) ?? '';
	f.close();
	return text;
}

function folder(c, option, normal) {
	const set = c.get('ddns', 'global', option);
	return match(set ?? '', /^\/[A-Za-z0-9_\/-]+$/s) ? set : normal;
}

// The updater writes the uptime of the last update that the provider took, and the address.
function last_update(c, name) {
	const at = match(tail(`${folder(c, 'ddns_rundir', '/var/run/ddns')}/${name}.update`, 32), /^([0-9]+)/);
	const now = clock(true)[0];
	const address = trim(tail(`${folder(c, 'ddns_rundir', '/var/run/ddns')}/${name}.ip`, 64));
	return {
		age: at && int(at[1]) > 0 && int(at[1]) <= now ? now - int(at[1]) : null,
		address: match(address, /^[0-9a-fA-F.:]+$/s) ? address : ''
	};
}

// A log has the address that it asked: the secret can be in it as it is, and as part of a link.
function without_secrets(line, secrets) {
	for (let s in secrets)
		line = join('***', split(line, s));
	line = replace(line, /(authorization: *(bearer|basic)?|x-auth-key:|(token|password|passwd|key|secret)=) *[^ &"']+/gi, '$1***');
	return replace(line, /:\/\/[^\/@ ]+@/g, '://***@');
}

return {
	'milkflint.dynamic_dns': {
		get: {
			call: function() {
				const services = [], last = {}, c = cursor();
				c.foreach('ddns', 'service', function(section) {
					const safe = {};
					for (let key in section) {
						if (key == 'password' || key == '.index')
							continue;
						const val = section[key];
						const t = type(val);
						if (t == 'string' || t == 'bool')
							safe[key] = val;
						else if (t == 'array')
							safe[key] = join(' ', val);
					}
					safe.password_set = !!section.password;
					push(services, safe);
					last[section['.name']] = last_update(c, section['.name']);
				});
				return { services: services, last, installed: access('/usr/lib/ddns/dynamic_dns_updater.sh') == true };
			}
		},
		log: {
			args: { name: '' },
			call: function(req) {
				const name = req.args.name, c = cursor();
				if (!match(name ?? '', /^[A-Za-z0-9_]{1,64}$/s) || c.get('ddns', name) != 'service')
					return { lines: [] };
				const secrets = [];
				for (let option in [ 'password', 'param_enc' ]) {
					const s = c.get('ddns', name, option);
					if (type(s) == 'string' && length(s) > 2)
						push(secrets, s, replace(s, /[^A-Za-z0-9._~-]/g, (ch) => sprintf('%%%02X', ord(ch))), b64enc(s), b64enc(`${c.get('ddns', name, 'username') ?? ''}:${s}`));
				}
				const lines = split(tail(`${folder(c, 'ddns_logdir', '/var/log/ddns')}/${name}.log`, LOG_BYTES), '\n');
				return { lines: map(slice(filter(lines, (l) => trim(l) != ''), -200), (l) => without_secrets(substr(l, 0, 500), secrets)) };
			}
		}
	}
};
