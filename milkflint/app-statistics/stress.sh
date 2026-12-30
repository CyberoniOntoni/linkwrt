# Part of router.sh: many new connections, a full database and one with too
# many rows for a firmware without names.

sysctl -qw net.netfilter.nf_conntrack_max=262144
ip r add 10.11.13.0/24 via 10.11.12.2; ip -n net r add blackhole 10.11.13.0/24	# nobody answers there

flood() { # $1 name
	fresh; ip netns exec home python3 $H/flood.py 20 >/run/flood.txt &
	F=$!; sleep 3; watch_offload & O=$!; visit 1 0; kill $O; wait $F
	echo "$1: $(cat /run/flood.txt), $(cat /proc/sys/net/netfilter/nf_conntrack_count) known to the kernel"
	python3 -c "import json;r=json.load(open('/run/result.json'));print('  other connections:', sum(r['want'].values()), 'failed:', r['bad'][:5])"
	ok "$1: other connections work and are accelerated" "grep -q '\"bad\": \[\]' /run/result.json && [ \$(sort -n /run/offload | tail -1) -gt 0 ]"
}

echo "== 7 a flood of new connections, without and with names"
nft delete table inet milkflint_apps; nft -f $WORK/before.nft
flood "as today"
nft -f $WORK/after.nft; detect
flood "with names"
sleep 5	# until the last ones have a name
grep -E 'VmHWM' /proc/$APP/status /proc/$NLB/status
ok "both programs are there after it" "kill -0 $APP && kill -0 $NLB"
ok "the detector stays small" "[ \$(awk '/VmHWM/{print \$2}' /proc/$APP/status) -lt 65536 ]"
# copies that find no room are lost, and their connections counted by port
echo "copies lost: $(awk -v p=$APP '$2 == 12 && $3 == p {print $9}' /proc/net/netlink)"
ok "it read most of the flood" "[ \$(grep -c 'after' /run/names.log) -gt \$(( \$(cut -d' ' -f1 /run/flood.txt) / 2 )) ]"
echo "names: $(grep -c ' - after' /run/names.log) without, $(grep -vc ' - after' /run/names.log) with"
kill $APP; wait $APP; nft delete table inet milkflint_apps; nft -f $WORK/before.nft
flood "as today, again"
nft -f $WORK/after.nft; detect
sleep 12; fresh; visit 1 0; judge "after the flood" 95

echo "== 8 a full database"
LIMIT=30; fresh; visit 2 0; judge "30 rows at most" any
ok "the database is full of applications but for its last fifth" "[ \$($WORK/bin/nlbw -c json -g fam,proto,ip,layer7 -p $H/protocols | grep -oE '\[(4|6),' | wc -l) -le 30 ]"

LIMIT=10; fresh; visit 1 0; sleep 3
kill $NLB; wait $NLB 2>/dev/null; had=$(python3 $H/dbapps.py /run/db/*.db*); NAMES=; count; sleep 1
for i in $(seq 101 120); do
	ip -n home a add 192.168.26.$i/24 dev eth0
	ip netns exec home python3 -c "import socket as s; u = s.socket(s.AF_INET, s.SOCK_DGRAM); u.bind(('192.168.26.$i', 0)); u.sendto(b'x', ('10.11.12.2', 9))"
done
sleep 5; kill $NLB; wait $NLB 2>/dev/null; count; sleep 1
ok "names switched off, then full: the counter starts again" "[ $had -gt 0 ] && kill -0 $NLB && $WORK/bin/nlbw -c json -g ip -p $H/protocols | grep -q 192.168.26.120"

echo "== 9 names were on, and 12,000 rows are there"
# The init script of the router says how many rows are allowed.
rows_allowed() { # $1 is it on?
	(
		. /dev/stdin <<<"$(sed -n '/^add_apps()/,/^}/p' $H/nlbwmon.init | sed "s#/usr/sbin/#$WORK/bin/#")"
		config_get() { eval "$1=\$4"; }
		uci() { echo "$ON"; }
		mkdir() { :; }; chgrp() { :; }; chmod() { :; }
		procd_append_param() { [ "$2" != -L ] || echo "$3"; }
		ON=$1; add_apps main
	)
}
answers() { for _ in $(seq 30); do totals 2>/dev/null | grep -q columns && return; sleep 1; done; false; }
totals() { $WORK/bin/nlbw -c json -g mac -p $H/protocols; }
file=/run/db/$(date +%Y%m01).db.gz; ZIP=-Z	# as on the router
off=$(rows_allowed 0); on=$(rows_allowed 1)
ok "more rows with names ($on), as many as any nlbwmon reads without ($off)" "[ $on -gt $off ] && [ $off -le 10000 ]"
for kind in ports names; do
	fresh; kill $NLB; wait $NLB 2>/dev/null	# leaves an empty file
	python3 $H/dbmany.py $file 12000 $kind
	NAMES="-A $S/names.sock"; LIMIT=$on; count; answers; before=$(totals)
	kill $NLB; wait $NLB 2>/dev/null; NAMES=; LIMIT=$off; count; answers
	ok "$kind: names switched off, the counter starts with the same totals" "kill -0 $NLB && [ -n '$before' ] && [ '$before' = \"\$(totals)\" ]"
	left=$(python3 $H/dbapps.py $file all)
	ok "$kind: its file has fewer rows for a firmware without names ($left)" "[ $left -gt 0 ] && [ $left -le 10000 ]"
	if [ -x $WORK/bin/nlbwmon.orig ]; then
		kill $NLB; wait $NLB 2>/dev/null
		$WORK/bin/nlbwmon.orig -o /run/db -p $H/protocols -i 1h -I 1 -G 10 -Z -L 10000 -s 192.168.26.0/24 & NLB=$!
		answers; ok "$kind: the counter without our changes starts with it" "kill -0 $NLB && [ '$before' = \"\$(totals)\" ]"
	fi
done

[ $FAIL = 0 ] && echo "ALL PASSED" || echo "SOMETHING FAILED"
