#!/bin/sh
# Signs in with Cloudflare Access: the real CGI behind the real uhttpd, the real
# plugin and rpcd's real sessions. run-plugins.sh starts this in a container after
# plugins.sh, so ubusd and rpcd run already. Cloudflare is a stand-in: this file
# has the team's keys and signs the passes with them.
failed=0
# expect NAME WANT GOT
expect() {
	[ "$3" = "$2" ] && { echo "ok - $1"; return; }
	failed=1
	echo "not ok - $1: got '$3', not '$2'"
}
# ask FIELD METHOD [ARGUMENTS]
ask() { ubus -t 30 call milkflint.cloudflared "$2" ${3:+"$3"} 2>&1 | jsonfilter -e "@.$1"; }

work=/tmp/access
url=http://127.0.0.1:8088/cgi-bin/milkflint-cloudflared
team=example.cloudflareaccess.com
aud=32eafc7626e974616deaf0dc3ce63d7bcbed58a2731e84d06bc3cdf1b53c4228
keys=/var/run/milkflint-access-keys.json
rm -rf "$work" "$keys" /var/run/milkflint-access-last.json
mkdir -p "$work"
touch /etc/config/milkflint

b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
# new_key NAME [BITS]
new_key() { openssl genrsa -out "$work/$1.pem" "${2:-2048}" 2>/dev/null; }
# certs NAME...: what Cloudflare answers with from now on
certs() {
	list=
	for name; do
		n=$(openssl rsa -in "$work/$name.pem" -noout -modulus | cut -d= -f2 | tr A-F a-f)
		n=$(ucode -e 'print(hexdec(ARGV[0]))' "$n" | b64url)
		list="$list${list:+,}{\"kid\":\"$name\",\"kty\":\"RSA\",\"alg\":\"RS256\",\"use\":\"sig\",\"e\":\"AQAB\",\"n\":\"$n\"}"
	done
	echo "{\"keys\":[$list]}" >"$work/certs"
}
# sign KEY HEADER BODY
sign() {
	text=$(printf %s "$2" | b64url).$(printf %s "$3" | b64url)
	echo "$text.$(printf %s "$text" | openssl dgst -sha256 -sign "$work/$1.pem" | b64url)"
}
now=$(date +%s)
# body [EMAIL] [AUD] [TEAM] [EXP] [IAT] [TYPE]
body() {
	echo "{\"aud\":[\"${2:-$aud}\"],\"email\":\"${1:-you@example.com}\",\"exp\":${4:-$((now + 3600))},\"iat\":${5:-$now},\"nbf\":${5:-$now},\"iss\":\"https://${3:-$team}\",\"type\":\"${6:-app}\",\"sub\":\"x\"}"
}
# pass KEY [the arguments of body]
pass() { key=$1; shift; sign "$key" "{\"alg\":\"RS256\",\"kid\":\"$key\",\"typ\":\"JWT\"}" "$(body "$@")"; }
# enter PASS: the answer of the CGI
enter() { curl -s -m 30 -X POST -H 'Content-Type: application/json' -H "Cookie: a=b; CF_Authorization=$1; c=d" -d '{}' "$url"; }
why() { enter "$1" | jsonfilter -e '@.error'; }
sid_of() { enter "$1" | jsonfilter -e '@.sid'; }
alive() { ubus call session get "{\"ubus_rpc_session\":\"$1\"}" >/dev/null 2>&1 && echo yes || echo no; }

# Cloudflare: it counts how often it was asked
[ -e /tmp/uclient-fetch.real ] || cp -P "$(command -v uclient-fetch)" /tmp/uclient-fetch.real
fetch=$(command -v uclient-fetch)
rm -f "$fetch"
cat >"$fetch" <<'EOF'
#!/bin/sh
for url; do :; done
echo "$url" >>/tmp/access/asked
while [ -e /tmp/access/hold ]; do sleep 0.1; done
[ "$url" = https://example.cloudflareaccess.com/cdn-cgi/access/certs ] && [ -e /tmp/access/certs ] || exit 1
cat /tmp/access/certs
EOF
chmod 755 "$fetch"
asked() { wc -l <"$work/asked" | tr -d ' '; }

uhttpd -f -h /tmp/www -x /cgi-bin -t 40 -p 127.0.0.1:8088 &
web=$!
sleep 1
new_key one; new_key two; new_key big 4096; new_key mid 3072; new_key stranger
certs one two

# --- settings
good="{\"team\":\"$team\",\"aud\":\"$aud\",\"emails\":[\" You@Example.com \",\"b@example.com\"]}"
expect "it is off at first" false "$(ask access.enabled status)"
expect "a pass opens nothing while it is off" off "$(why "$(pass one)")"
expect "it cannot turn on without settings" incomplete "$(ask refused set_access '{"enabled":true}')"
for bad in evil.com "x.cloudflareaccess.com.evil.com" "x';reboot;'.cloudflareaccess.com" "https://$team" "$team/x"; do
	expect "it refuses the team $bad" bad_team "$(ask refused set_access_settings "{\"team\":\"$bad\",\"aud\":\"$aud\",\"emails\":[\"a@b.c\"]}")"
done
expect "it refuses a short tag" bad_aud "$(ask refused set_access_settings "{\"team\":\"$team\",\"aud\":\"abc\",\"emails\":[\"a@b.c\"]}")"
expect "it refuses an empty list" bad_email "$(ask refused set_access_settings "{\"team\":\"$team\",\"aud\":\"$aud\",\"emails\":[]}")"
expect "it refuses what is not an address" bad_email "$(ask refused set_access_settings "{\"team\":\"$team\",\"aud\":\"$aud\",\"emails\":[\"a@b.c\",\"*\"]}")"
expect "it refuses a team without keys" no_keys "$(ask refused set_access_settings "{\"team\":\"other.cloudflareaccess.com\",\"aud\":\"$aud\",\"emails\":[\"a@b.c\"]}")"
expect "nothing of that is saved" '' "$(uci -q get milkflint.cloudflared.access_team)"
expect "it saves the settings" '' "$(ask refused set_access_settings "$good")"
expect "addresses are saved in lower case" "you@example.com b@example.com" "$(uci -q get milkflint.cloudflared.access_email)"
expect "it has the keys" true "$(ask access.has_keys status)"
expect "only root can read the keys" -rw------- "$(ls -l "$keys" | cut -c1-10)"
expect "saving does not turn it on" off "$(why "$(pass one)")"
expect "it turns on" true "$(ask access.enabled set_access '{"enabled":true}')"

# --- who gets in
sid=$(sid_of "$(pass one)")
expect "a good pass opens a session" 32 "${#sid}"
expect "an address in capitals is the same" 32 "$(sid_of "$(pass two You@Example.COM)" | tr -d '\n' | wc -c | tr -d ' ')"
expect "the page can name the last sign-in" you@example.com "$(ask access.last_email status)"
login=$(ubus call session login '{"username":"root","password":""}' | jsonfilter -e '@.ubus_rpc_session')
acls() { ubus call session access "{\"ubus_rpc_session\":\"$1\"}" | ucode -e '
	import { stdin } from "fs";
	const out = [];
	for (let scope, objects in json(stdin.read("all"))) for (let object, methods in objects) for (let m in methods) push(out, `${scope} ${object} ${m}`);
	print(join("\n", uniq(sort(out))));'; }
expect "it has rights" yes "$([ "$(acls "$sid" | wc -l)" -gt 100 ] && echo yes || echo no)"
expect "they are those of a password sign-in" "$(acls "$login" | md5sum)" "$(acls "$sid" | md5sum)"
expect "it is root's" root "$(ubus call session get "{\"ubus_rpc_session\":\"$sid\"}" | jsonfilter -e '@.values.username')"
expect "it has the token that LuCI wants" 32 "$(ubus call session get "{\"ubus_rpc_session\":\"$sid\"}" | jsonfilter -e '@.values.token' | tr -d '\n' | wc -c | tr -d ' ')"

# --- who does not
count=$(ubus call session list | grep -c ubus_rpc_session)
expect "no pass" none "$(curl -s -X POST -H 'Content-Type: application/json' -d '{}' "$url" | jsonfilter -e '@.error')"
answer=$(enter "$(pass one c@example.com)")
expect "an address that is not on the list" unlisted "$(echo "$answer" | jsonfilter -e '@.error')"
expect "the page is told which" c@example.com "$(echo "$answer" | jsonfilter -e '@.email')"
expect "a service token, without an address" invalid "$(why "$(sign one '{"alg":"RS256","kid":"one"}' "$(body | sed 's/"email":"[^"]*",/"common_name":"x.access",/')")")"
expect "another application" invalid "$(why "$(pass one '' "$(echo $aud | tr 3 4)")")"
expect "another team" invalid "$(why "$(pass one '' '' evil.cloudflareaccess.com)")"
expect "a session of the team, not of the application" invalid "$(why "$(pass one '' '' '' '' '' org)")"
expect "a pass that ended" expired "$(why "$(pass one '' '' '' $((now - 1)) $((now - 9)))")"
expect "a router whose clock is behind" clock "$(why "$(pass one '' '' '' $((now + 9000)) $((now + 5000)))")"
expect "a stranger's signature under a known key's name" invalid "$(why "$(sign stranger '{"alg":"RS256","kid":"one"}' "$(body)")")"
expect "a stranger is not told about the list" '' "$(enter "$(sign stranger '{"alg":"RS256","kid":"one"}' "$(body c@example.com)")" | jsonfilter -e '@.email')"
ok=$(pass one); rest=${ok#*.}
forged=${ok%%.*}.$(body b@example.com | tr -d '\n' | b64url).${rest#*.}
expect "a changed address" invalid "$(why "$forged")"
for alg in none HS256 rs256 RS512; do
	expect "the algorithm $alg" invalid "$(why "$(sign one "{\"alg\":\"$alg\",\"kid\":\"one\"}" "$(body)")")"
done
expect "no signature" invalid "$(why "${ok%.*}.")"
for bad in x a.b.c .. '$(reboot).a.b' "$ok.x"; do
	expect "nonsense: $(echo "$bad" | cut -c1-20)" invalid "$(why "$bad")"
done
expect "a pass that is far too long" '' "$(sid_of "$(head -c 9000 /dev/zero | tr '\0' a)")"
expect "a form of another site" 415 "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "Cookie: CF_Authorization=$ok" -d x=y "$url")"
expect "a visit" 405 "$(curl -s -o /dev/null -w '%{http_code}' -H "Cookie: CF_Authorization=$ok" "$url")"
expect "none of them left a session" "$count" "$(ubus call session list | grep -c ubus_rpc_session)"

# --- keys that change, and Cloudflare away
before=$(asked)
why "$(pass stranger)" >/dev/null; why "$(pass stranger)" >/dev/null
expect "an unknown key does not ask Cloudflare again within a minute" "$before" "$(asked)"
# older FIELD SECONDS: the saved keys, as they would be later
older() { ucode -e 'import { readfile, writefile } from "fs"; const k = json(readfile(ARGV[0])); for (let f in split(ARGV[1], ",")) k[f] = time() - +ARGV[2]; writefile(ARGV[0], sprintf("%J", k));' "$keys" "$1" "$2"; }
certs two big mid; older asked 61
expect "a new key is found, also one of 4096 bits" 32 "$(sid_of "$(pass big)" | tr -d '\n' | wc -c | tr -d ' ')"
expect "and one of 3072 bits" 32 "$(sid_of "$(pass mid)" | tr -d '\n' | wc -c | tr -d ' ')"
expect "a key that is gone opens nothing" invalid "$(why "$(pass one)")"
mv "$work/certs" "$work/away"; older time,asked 90000
expect "yesterday's keys do while Cloudflare is away" 32 "$(sid_of "$(pass two)" | tr -d '\n' | wc -c | tr -d ' ')"
older time,asked 700000
expect "keys of last week do not" keys "$(why "$(pass two)")"
rm "$keys"
expect "after a restart without internet nobody gets in" keys "$(why "$(pass two)")"
expect "the page then says that there are no keys" false "$(ask access.has_keys status)"
before=$(asked); why "$(pass two)" >/dev/null
expect "and it does not try at every visit" "$before" "$(asked)"
older asked 11
mv "$work/away" "$work/certs"
expect "and with it the pass works again" 32 "$(sid_of "$(pass two)" | tr -d '\n' | wc -c | tr -d ' ')"

# --- LuCI
visit() { curl -s -D - -o /dev/null -H "Cookie: CF_Authorization=$1" "$url?luci" | tr -d '\r'; }
head=$(visit "$(pass two)")
expect "the button leads to LuCI" /cgi-bin/luci/ "$(echo "$head" | sed -n 's/^Location: //p')"
cookie=$(echo "$head" | sed -n 's/^Set-Cookie: sysauth_http=\([0-9a-f]*\); path=\/cgi-bin\/luci\/; SameSite=strict; HttpOnly$/\1/p')
expect "with LuCI's cookie" yes "$(alive "$cookie")"
expect "over HTTPS it is the other cookie, and secure" yes "$(HTTPS=on REQUEST_METHOD=GET QUERY_STRING=luci HTTP_COOKIE="CF_Authorization=$(pass two)" /tmp/www/cgi-bin/milkflint-cloudflared | grep -q '^Set-Cookie: sysauth_https=[0-9a-f]*; path=/cgi-bin/luci/; SameSite=strict; HttpOnly; secure' && echo yes || echo no)"
head=$(visit "$(pass stranger)")
expect "a bad pass gets LuCI's sign-in page" "/cgi-bin/luci/ " "$(echo "$head" | sed -n 's/^Location: //p') $(echo "$head" | grep -i set-cookie)"

# --- signing people out
a=$(sid_of "$(pass two)"); b=$(sid_of "$(pass two b@example.com)")
expect "both are in" "yes yes" "$(alive "$a") $(alive "$b")"
ask refused set_access_settings "{\"team\":\"$team\",\"aud\":\"$aud\",\"emails\":[\"you@example.com\"]}" >/dev/null; sleep 1
expect "who is taken off the list is signed out" "yes no" "$(alive "$a") $(alive "$b")"
# the sign-in waits for the keys, and the address goes away meanwhile
ask refused set_access_settings "$good" >/dev/null
slow=$(pass big b@example.com)
rm "$keys"; before=$(asked); touch "$work/hold"
enter "$slow" >"$work/slow" & asking=$!
for i in $(seq 100); do [ "$(asked)" = "$before" ] || break; sleep 0.1; done
uci delete milkflint.cloudflared.access_email; uci add_list milkflint.cloudflared.access_email=you@example.com; uci commit milkflint
/usr/libexec/milkflint/access-sessions
expect "the sign-in still runs" yes "$([ -s "$work/slow" ] && echo no || echo yes)"
rm "$work/hold"; wait "$asking"
expect "who is taken off the list during the sign-in is not let in" busy "$(jsonfilter -i "$work/slow" -e '@.error')"
expect "and has no session" 0 "$(ubus call session list | grep -c 'b@example.com')"
ask refused set_access_settings "{\"team\":\"$team\",\"aud\":\"$(echo $aud | tr 3 4)\",\"emails\":[\"you@example.com\"]}" >/dev/null; sleep 1
expect "another AUD tag signs out who came with the old one" no "$(alive "$a")"
ask refused set_access_settings "$good" >/dev/null
for bad in access_team=evil.com access_aud=x access_email=nobody; do
	cp /etc/config/milkflint "$work/uci"
	uci delete "milkflint.cloudflared.${bad%%=*}"; uci set "milkflint.cloudflared.$bad"; uci commit milkflint
	expect "damaged settings open nothing: $bad" off "$(why "$(pass two)")"
	cp "$work/uci" /etc/config/milkflint
done
a=$(sid_of "$(pass two)")
expect "and with the good ones it works" yes "$(alive "$a")"
ask refused set_access '{"enabled":false}' >/dev/null; sleep 1
expect "turning it off signs the rest out" no "$(alive "$a")"
expect "a password sign-in stays" yes "$(alive "$login")"
expect "and passes open nothing" off "$(why "$(pass two)")"
expect "the settings stay" "$team" "$(ask access.team status)"
ask refused set_access '{"enabled":true}' >/dev/null
expect "without the settings it is off" false "$(ask access.enabled set_access_settings '{"team":"","aud":"","emails":[]}')"
expect "and they are gone" '' "$(uci -q show milkflint.cloudflared | grep access_)"

kill "$web"
rm -f "$fetch"; cp -P /tmp/uclient-fetch.real "$fetch"
exit "$failed"
