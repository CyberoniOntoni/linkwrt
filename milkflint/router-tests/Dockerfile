# OpenWrt with the packages that the tested plugins need. The plugins are not in
# the image: run.sh mounts them from this checkout.
#
# The OpenWrt release to test in. Change it when a newer release is out. If a
# plugin needs a newer ucode than the release has, use SNAPSHOT.
ARG OPENWRT=25.12.7

# Docker sets TARGETARCH, so a PC and CI use amd64 and an Apple computer uses arm64.
ARG TARGETARCH
FROM openwrt/rootfs:x86-64-${OPENWRT} AS amd64
FROM openwrt/rootfs:armsr-armv8-${OPENWRT} AS arm64

FROM ${TARGETARCH} AS fast
RUN mkdir -p /var/lock && apk update && apk add rpcd-mod-ucode blkid e2fsprogs exfat-mkfs

# For run-plugins.sh: the ucode modules that the plugins import.
FROM fast AS modules
RUN apk add ucode-mod-fs ucode-mod-uci ucode-mod-ubus ucode-mod-uloop ucode-mod-io ucode-mod-socket ucode-mod-resolv ucode-mod-nl80211 ucode-mod-digest coreutils-stty

# And what cloudflare-access.sh needs. Not in the network router: the check of a VPN server uses curl when it is there.
FROM modules AS plugins
RUN apk add uhttpd curl openssl-util

# For run-disk.sh: also the servers that share the disk.
FROM fast AS disk
RUN apk add losetup block-mount sfdisk blockdev dosfstools samba4-server samba4-client minidlna wsdd2
CMD ["/sbin/init"]

# For the tests in milkflint/ui/tests/router: network namespaces are the devices and the internet.
FROM modules AS network
RUN apk add ip-full wireguard-tools mwan3
# network-boot.sh installs the milkflint-ui package with its own Makefile, and all its services run.
RUN apk add make bash coreutils-install ucode-mod-rtnl
# The firewall of this tree, not the older one of the release. check-milkflint.py compares it.
ARG FIREWALL4=0aaebe8e42c73d767b051ae5172fe7e79b679a13
RUN wget -qO /tmp/fw4.tar.gz https://codeload.github.com/openwrt/firewall4/tar.gz/$FIREWALL4 && \
	tar -xzf /tmp/fw4.tar.gz -C /tmp && cp -a /tmp/firewall4-$FIREWALL4/root/. / && rm -r /tmp/fw4.tar.gz /tmp/firewall4-$FIREWALL4
CMD ["ash", "/repo/milkflint/router-tests/network-boot.sh"]
