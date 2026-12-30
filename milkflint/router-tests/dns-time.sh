#!/bin/ash
# Network Quality's time of a DNS server that takes only encrypted lookups (issue 94):
#   ash dns-time.sh      (run-plugins.sh runs it)
set -eu
dir=$(mktemp -d)
cat >"$dir/dns-path.uc" <<'UC'
import { popen } from 'fs';
export function lookups() { return {}; };
export function dns_targets() {
	return [
		// nothing answers plain DNS here, and one of the two ports takes a connection
		{ key: 'encrypted', host: 'encrypted', addr: '127.0.0.7', ports: [ 1, 5443 ] },
		{ key: 'gone', host: 'gone', addr: '127.0.0.7', ports: [ 1, 2 ] },
		{ key: 'plain', host: 'plain', addr: '127.0.0.7' },
		{ key: 'unknown', host: 'unknown', addr: null, ports: [ 5443 ] }
	];
};
UC
cat >"$dir/listen.uc" <<'UC'
import * as socket from 'socket';
const l = socket.listen('127.0.0.7', 5443, { socktype: socket.SOCK_STREAM }, 8, true);
if (!l)
	die(socket.error());
while (true)
	l.accept()?.close();
UC
sed "s#/usr/libexec/milkflint/dns-path.uc#$dir/dns-path.uc#" /usr/libexec/milkflint/netquality >"$dir/netquality"
rm -f /tmp/milkflint/netquality.json
ucode "$dir/listen.uc" &
listen=$!
ucode "$dir/netquality" &
probe=$!
trap 'kill $listen $probe 2>/dev/null; rm -rf "$dir" /tmp/milkflint/netquality.json' EXIT
i=0
while [ ! -s /tmp/milkflint/netquality.json ] && [ $i -lt 40 ]; do sleep 1; i=$((i + 1)); done
ucode -e '
import { readfile } from "fs";
const s = json(readfile("/tmp/milkflint/netquality.json")).samples[-1].dns_servers;
let bad = 0;
function check(what, ok) { print(ok ? "ok" : "not ok", ` - ${what}\n`); bad += ok ? 0 : 1; }
check("a DNS server that takes only encrypted lookups has a time", type(s.encrypted) in [ "int", "double" ] && s.encrypted >= 0);
check("one that takes no connection either has none", s.gone == null);
check("a plain one that does not answer has none", s.plain == null);
check("nor one whose address is not known", s.unknown == null);
if (bad) printf("%J\n", s);
exit(bad ? 1 : 0);'
