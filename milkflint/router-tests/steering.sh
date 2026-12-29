#!/bin/sh
# Runs in OpenWrt, from run-plugins.sh, after plugins.sh. LinkWRT issue 18: without a saved choice
# OpenWrt has packet steering on, so Performance Tuning says so, a save of something else leaves it
# alone, and a choice counts at once.
failed=0
ok() { if [ "$2" = "$3" ]; then echo "ok - $1"; else echo "not ok - $1: '$2', not '$3'"; failed=1; fi; }
steering() { uci -q get network.@globals[0].packet_steering; }
apply() { ubus call milkflint.tuning apply "$1" | jsonfilter -e '@.steering'; }

uci -q get network.@globals[0] >/dev/null || { touch /etc/config/network; uci set network.globals=globals; }
uci -q delete network.@globals[0].packet_steering
uci commit network
printf '#!/bin/sh\necho "$1 $(uci -q get network.@globals[0].packet_steering)" >>/tmp/steered\n' >/etc/init.d/packet_steering
chmod +x /etc/init.d/packet_steering
rm -f /tmp/steered

ok 'without a choice it is on' "$(ubus call milkflint.tuning status | jsonfilter -e '@.steering')" 1
ok 'a save of something else says the same' "$(apply '{"flow":true,"flowHw":false}')" 1
ok 'and writes no choice' "$(steering)" ''
ok 'and starts nothing again' "$(cat /tmp/steered 2>/dev/null)" ''
for choice in 0 2 1; do ok "choice $choice is saved" "$(apply "{\"flow\":true,\"flowHw\":false,\"steering\":\"$choice\"}")$(steering)" "$choice$choice"; done
ok 'and each counts at once' "$(cat /tmp/steered)" "$(printf 'reload 0\nreload 2\nreload 1')"
apply '{"flow":true,"flowHw":false,"steering":"9"}' >/dev/null
ok 'an odd choice changes nothing' "$(steering)" 1
exit $failed
