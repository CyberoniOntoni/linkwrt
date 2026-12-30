#!/bin/sh
# Dynamic DNS: the last update, and a log without the secrets in it (issue 108).
failed=0
is() { case "$2" in *"$3"*) echo "ok - $1" ;; *) echo "FAIL - $1: $2"; failed=1 ;; esac; }
no() { case "$2" in *"$3"*) echo "FAIL - $1: $2"; failed=1 ;; *) echo "ok - $1" ;; esac; }
ask() { ubus call milkflint.dynamic_dns "$@" | tr -d ' \n\t'; }
[ -e /etc/config/ddns ] && cp /etc/config/ddns /tmp/ddns.kept
cat >/etc/config/ddns <<EOF
config ddns 'global'
config service 'home'
	option domain 'home.example.net'
	option username 'me'
	option password 'S3cr&t/x'
config service 'never'
	option domain 'b.example.net'
EOF
mkdir -p /var/run/ddns /var/log/ddns
cut -d. -f1 /proc/uptime >/var/run/ddns/home.update
echo 203.0.113.7 >/var/run/ddns/home.ip
cat >/var/log/ddns/home.log <<EOF
 120000 : asking https://me:S3cr%26t%2Fx@host/up?token=abcdef123&ip=1
 Authorization: Bearer zzz999
plain S3cr&t/x here
 120001 : update successful
EOF
got=$(ask get)
is "the last update has its address" "$got" '"address":"203.0.113.7"'
is "one that never ran has no time" "$got" '"never":{"age":null,"address":""}'
no "and never the password" "$got" 'S3cr'
log=$(ask log '{"name":"home"}')
is "the log is there" "$log" 'updatesuccessful'
for secret in S3cr abcdef123 zzz999; do no "the log hides a secret" "$log" "$secret"; done
for name in never '../../etc/shadow' global ''; do is "nothing for '$name'" "$(ask log "{\"name\":\"$name\"}")" '{"lines":[]}'; done
rm -f /var/run/ddns/home.update /var/run/ddns/home.ip /var/log/ddns/home.log /etc/config/ddns
[ -e /tmp/ddns.kept ] && mv /tmp/ddns.kept /etc/config/ddns
exit $failed
