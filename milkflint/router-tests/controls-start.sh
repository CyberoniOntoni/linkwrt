#!/bin/sh
# ash controls-start.sh path/to/controls/init
set -eu
sys=$(mktemp -d)
trap 'rm -rf "$sys"' EXIT
driver=$sys/bus/platform/drivers/gpio-keys
mode=$sys/firmware/devicetree/base/gpio-keys/mode
mkdir -p "$driver/gpio-keys" "$mode"
sed "s|/sys|$sys|g; s|/tmp/milkflint-switch|$sys/switch|g; s|has_switch()|has_switch(\"$sys\")|" "$1" > "$sys/init"
. "$sys/init"
uci() { return 1; }
start() { started=1; }
printf '\000\000\001\000' > "$mode/linux,code"
touch "$driver/unbind" "$driver/bind"
boot
test ! -s "$driver/unbind"
printf '\000\000\000\005' > "$mode/linux,input-type"
touch "$sys/switch"
boot
test ! -s "$driver/unbind"
rm "$sys/switch" "$driver/bind"
boot
test ! -s "$driver/unbind"
touch "$driver/bind"
boot
test -f "$sys/switch-ready"
test "$(cat "$driver/unbind")" = gpio-keys
test "$(cat "$driver/bind")" = gpio-keys
calls=0
printf() {
	calls=$((calls + 1))
	[ "$calls" != 2 ] && command printf "$@"
}
boot
test "$calls" = 3
test "$started" = 1
test "$(cat "$driver/bind")" = gpio-keys
echo 'ok - only a missing side on a router with a switch asks for a new event'
