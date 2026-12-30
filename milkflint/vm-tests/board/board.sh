#!/bin/bash
# A finished image as a virtual router, with the name and the ports of its own board:
#   board.sh start IMAGE-sysupgrade.bin FOLDER [NUMBER]   makes it in FOLDER and starts it
#   board.sh stop FOLDER
# vm/ and run.py test the packages on a PC, where the ports are called as on a PC. This starts what
# people flash. FOLDER/sh is a shell on it, and its web page is at 127.0.0.1:810NUMBER (password
# vm-test-password). It has no way to the internet or to this network. The kernel is OpenWrt's for
# virtual machines (kernel.txt), so the board's own drivers, radios and hardware offload are not
# tested: two virtual radios stand in, where the image has Wi-Fi.
# Needs qemu-system-aarch64, unsquashfs, mke2fs 1.47.1 or newer, debugfs, fdtput, docker.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
if [ "${1:-}" = stop ]; then
	pid=$(cat "$2/pid")
	grep -qa qemu "/proc/$pid/cmdline" 2>/dev/null && kill "$pid"
	exit 0
fi
[ "${1:-}" = start ] && [ -f "${2:-}" ] && [ -n "${3:-}" ] || { sed -n '2,5p' "$0"; exit 2; }
image=$(realpath "$2") n=${4:-1}
keep=${KEEP:+$(realpath "$KEEP")}
mkdir -p "$3"
cd "$3"
work=$PWD cache=${CACHE:-$HOME/.cache/milkflint-board}

# the kernel, once
mkdir -p "$cache"
grep -v '^#' "$here/kernel.txt" | while read -r sum name; do
	file=$cache/${name##*/}
	[ -f "$file" ] || curl -fsS --retry 3 "https://downloads.openwrt.org/releases/25.12.6/targets/armsr/armv8/$name" -o "$file"
	echo "$sum  $file" | sha256sum -c --quiet
done
if [ ! -d "$cache/radio" ]; then
	mkdir "$cache/radio.new"
	${DOCKER:-docker} run --rm --network none -v "$cache:/k:ro" alpine:3.23 sh -c \
		'mkdir /o; for a in /k/kmod-*.apk; do apk extract --allow-untrusted --destination /o "$a" >/dev/null 2>&1; done; tar c -C /o .' |
		tar x -C "$cache/radio.new" --no-same-owner
	mv "$cache/radio.new" "$cache/radio"
fi

# the image
rm -rf x files disk.img
mkdir x
tar xf "$image" -C x
name=$(basename x/sysupgrade-*)
board=${name#sysupgrade-}
board=${board/_/,}
case $board in
glinet,gl-be14000) ports="lan2 lan3 lan4 lan5 lan6 lan7 lan8 lan9 sfp wan" soc=mediatek,mt7988a ;;
glinet,gl-mt6000) ports="lan1 lan2 lan3 lan4 lan5 eth1" soc=mediatek,mt7986a ;;
glinet,gl-mt3000 | glinet,gl-mt2500 | glinet,gl-mt2500-airoha) ports="eth0 eth1" soc=mediatek,mt7981 ;;
glinet,gl-mt3600be | glinet,gl-be10000) ports="eth0 eth1" soc=mediatek,mt7987a ;;
*) echo "board.sh does not know the ports of $board"; exit 1 ;;
esac
unsquashfs -q -n -d files x/*/root >/dev/null 2>&1 || [ -d files/etc ]
rm -rf x files/lib/modules/*
# KEEP=backup.tgz, from `sysupgrade -b`: an upgrade with Keep settings. They are there before the first start.
[ -z "${KEEP:-}" ] || tar xzf "$keep" -C files --no-same-owner
mkdir -p files/dev files/etc/dropbear
tar xzf "$cache"/openwrt-*-rootfs.tar.gz -C files --no-same-owner ./lib/modules
rm -f files/etc/modules.d/*crypto-hw* files/etc/modules.d/mt7* files/etc/modules.d/phy-*
if [ -e files/sbin/wifi ]; then
	cp -a "$cache/radio/lib/modules/." files/lib/modules/
	echo "mac80211_hwsim radios=${RADIOS:-2}" >files/etc/modules.d/mac80211-hwsim
fi

# its network cards get the names of the ports; svc0 is for this test only
{
	echo 'board_ports() {'
	i=0
	for port in $ports svc0; do echo "	ip link set eth$i name tmp$i"; i=$((i + 1)); done
	i=0
	for port in $ports svc0; do echo "	ip link set tmp$i name $port"; i=$((i + 1)); done
	echo '}'
	echo 'boot_hook_add preinit_main board_ports'
} >files/lib/preinit/01_board_ports
cp "$here/service" files/etc/uci-defaults/zzzzz-board-test
echo 'ttyAMA0::respawn:/bin/ash --login' >>files/etc/inittab
[ -f key ] || ssh-keygen -q -t ed25519 -N '' -f key
cp key.pub files/etc/dropbear/authorized_keys
chmod 700 files/etc/dropbear
chmod 600 files/etc/dropbear/authorized_keys
sed -i "s|^root:[^:]*:|root:$(openssl passwd -5 -salt milk vm-test-password):|" files/etc/shadow
tar c --owner=0 --group=0 -C files . >files.tar
truncate -s 900M disk.img
mke2fs -q -F -t ext4 -d files.tar disk.img
rm -rf files.tar files
printf 'cd /dev\nmknod console c 5 1\nmknod null c 1 3\n' | debugfs -w disk.img >/dev/null 2>&1
qemu-system-aarch64 -M virt,dumpdtb=board.dtb -cpu cortex-a53 -smp 2 -m 512 -nographic >/dev/null 2>&1
fdtput -t s board.dtb / compatible "$board" "$soc" linux,dummy-virt
fdtput -t s board.dtb / model "GL.iNet ${board#glinet,}"

# the lights and the switch on the side, as in the board's device tree; nobody can move this switch
gpio=$(fdtget -t x board.dtb /pl061@9030000 phandle 2>/dev/null || true)
if [ -n "$gpio" ] && [ "$board" != glinet,gl-be14000 ]; then
	fdtput -p -t s board.dtb /leds compatible gpio-leds
	fdtput -p -t s board.dtb /leds/led-0 label white:system
	fdtput -t x board.dtb /leds/led-0 gpios "$gpio" 1 0
fi
case $board in glinet,gl-mt3000 | glinet,gl-mt3600be | glinet,gl-be10000)
	fdtput -p -t s board.dtb /gpio-keys/button-mode label mode
	fdtput -t x board.dtb /gpio-keys/button-mode linux,input-type 5
	fdtput -t x board.dtb /gpio-keys/button-mode linux,code 100
	;;
esac

net=()
i=0
for port in $ports svc0; do
	o="user,id=n$i,restrict=on,net=192.168.$((110 + i)).0/24"
	[ "$port" != svc0 ] || o="user,id=n$i,restrict=on,net=10.9.0.0/24,hostfwd=tcp:127.0.0.1:230$n-10.9.0.9:22,hostfwd=tcp:127.0.0.1:810$n-10.9.0.9:80"
	net+=(-netdev "$o" -device "virtio-net-pci,netdev=n$i,mac=$(printf '94:83:c4:00:%02x:%02x' "$n" "$i"),romfile=")
	i=$((i + 1))
done
setsid qemu-system-aarch64 -M virt -cpu cortex-a53 -smp 2 -m 512 -accel tcg,thread=multi -display none -monitor none \
	-dtb board.dtb -kernel "$cache"/openwrt-*-kernel.bin -drive file=disk.img,format=raw,if=virtio \
	-serial file:log "${net[@]}" -append 'root=/dev/vda rootwait rw console=ttyAMA0' </dev/null >/dev/null 2>&1 &
echo $! >pid
printf '#!/bin/sh\nexec ssh -q -i %s/key -p 230%s -o BatchMode=yes -o ConnectTimeout=5 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null root@127.0.0.1 "$@"\n' "$work" "$n" >sh
chmod +x sh
echo "$board starts in $work (about a minute)"
