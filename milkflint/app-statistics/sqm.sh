# Part of router.sh: Smart Queue shapes the internet port while applications
# are named. This kernel has patches of its own that send shaped downloads
# through the flow table, so names and bytes have to stay right with them.

if [ ! -e /sys/module/nf_flow_table/parameters/sqm_compat ]; then
	echo "this kernel is not of a router with targets/overlays/sqm-offload"; echo "SOMETHING FAILED"; exit
fi

# CAKE counts the header of each packet, and the wire that of each batch
ip -n net link set eth0 gso_max_segs 1; ip -n home link set eth0 gso_max_segs 1

shape() {
	ip link add ifb4wan type ifb; ip link set ifb4wan up
	tc qdisc add dev pppoe-wan root cake bandwidth 60mbit dual-srchost nat
	tc qdisc add dev pppoe-wan handle ffff: ingress
	tc filter add dev pppoe-wan parent ffff: matchall action mirred egress redirect dev ifb4wan
	tc qdisc add dev ifb4wan root cake bandwidth 60mbit dual-dsthost nat ingress
}
shaped() { tc -s -j qdisc show dev "$1" | python3 -c 'import json,sys; print(sum(q["bytes"] for q in json.load(sys.stdin) if q["kind"] == "cake"))'; }

echo "== 9 Smart Queue on, without and with names"
echo "kernel: sqm_compat $(cat /sys/module/nf_flow_table/parameters/sqm_compat), nf_ingress $(cat /sys/module/ifb/parameters/nf_ingress)"
shape
nft delete table inet milkflint_apps; nft -f $WORK/before.nft
fresh; watch_offload & O=$!; visit 1 0; kill $O; judge "shaped, as today" none
nft -f $WORK/after.nft; detect; sleep 1
D0=$(shaped ifb4wan); R0=$(cat /sys/class/net/pppoe-wan/statistics/rx_bytes)
fresh; watch_offload & O=$!; visit 2 0; kill $O
ok "shaped connections are accelerated after their first packets" "[ \$(sort -n /run/offload | tail -1) -gt 0 ]"
judge "shaped, with names" 95
D=$(( $(shaped ifb4wan) - D0 )); R=$(( $(cat /sys/class/net/pppoe-wan/statistics/rx_bytes) - R0 ))
ok "all of the download went through the shaper ($D of $R bytes)" "[ $D -gt $(( R / 100 * 97 )) ]"

echo "== 10 Smart Queue starts while 62 connections are open"
tc qdisc del dev pppoe-wan root; tc qdisc del dev pppoe-wan ingress; ip link del ifb4wan
fresh; visit 1 4 & V=$!; sleep 6; shape; wait $V; judge "shaping starts" 95

[ $FAIL = 0 ] && echo "ALL PASSED" || echo "SOMETHING FAILED"
