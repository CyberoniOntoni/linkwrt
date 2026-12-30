# LinkWRT 4.0.3

<p align="center"><img src="https://github.com/REFFIXX/LinkWRT/raw/main/media/banner.svg" width="100%" alt="LinkWRT"></p>

**An update for all five routers.** It makes access point mode better, repairs what you told us about, and has a fix for the 10G WAN port of the Flint 4. Thank you!

There is no 4.0.2: we found one more thing to repair just before it came out, so everything that was planned for it is in here.

## New

- **Access point mode: your devices have names.** All Devices and Live Traffic ask the DNS server of your network for the names, so they no longer show only addresses.
- **Live Traffic** explains what it can see in access point mode: only the traffic of the access point itself.
- **All Devices: the link speed.** Each wired device shows the speed of its cable, and a device on Wi-Fi shows its link below what it uses now. (Format88, kit132)
- **Your own packages come back after an upgrade, also from a file.** The router now keeps a copy of a package that you installed over SSH, or that the installer of a program added, like Tachyon. One that you installed before this version needs that once more. **Install from a file** also takes packages in the older apk format now, like the one of Tachyon. (Format88)
- **Sign in with Cloudflare Access.** When you open your router through its Cloudflare Tunnel, the people on your list come in without the admin password. The router checks each sign-in itself. It is off until you set it up on the **Cloudflare Tunnel** page, and the admin password always works. (admonstrator)
- **Check a saved VPN server.** The menu of a profile in **Send Through a VPN** has **Check**: it tries that server on the side, and the VPN that you use stays on. For WireGuard. (ABovsh)
- **The address of the pages is now `/linkwrt/`.** Your old bookmarks still work. (Format88)

## Fixed

**Flint 4: the 10G WAN port**

- **The WAN link could drop again and again, and then stay down until you pulled the plug**, mostly with more than one Wi-Fi band on and a 1 Gbit line. The router talked too weakly to the chip of this port, and read wrong answers. It now uses the same strength as GL.iNet's own firmware. Found by RaidObServer, in [openwrt/openwrt#26690](https://github.com/openwrt/openwrt/issues/26690).

**Access point mode**

- **You can pull the plug right after the switch.** The settings of your router are on its storage before anything changes, so the way back to router mode always has them.
- **banIP and Device Control come back** when an access point is a router again. Before, banIP stayed off until the next restart.
- **Switching without a main router:** the page says before the switch that the router goes back to router mode by itself when it finds none.

**Internet and VPN**

- **DNS: a rule that you turned off stays off.** With **Catch devices with their own DNS** on, you can leave out one network under Port Forwards. The DNS and Remote access pages no longer turn it on again at the next save. (stoli412)
- **Send Through a VPN: Use VPN's DNS.** In a hotel with the same addresses as the DNS server of the VPN, lookups left outside the VPN. Now they never do. And when the server is gone with the kill switch off, websites open again. (ABovsh)
- **USB modem: Ready means that the internet works.** The router checks it once a minute while you look at the card, and the card says when the modem is in use. (ABovsh)
- **USB modem: the signal** shows right for more modems. (ABovsh)
- **Send Through a VPN: your profiles are safe** when their file can't be read. Before, the next save could replace all of them. (ABovsh)

**Wi-Fi**

- **Fast roaming:** a device that is sent to a better access point keeps its saved login, so it connects at once. This is a fix of hostapd.

**Pages**

- **Home** no longer says "1 band down" for a band whose network you turned off yourself. (ABovsh)
- **Interfaces & Devices** names Wi-Fi and VPN connections, and shows speeds like "1 Gbit/s". (ABovsh)
- **Mesh** offers only the bands that your router has. (ABovsh)

**Security**

- **banIP 2.0.1-r6:** the allowlist goes first after a reload too, a list that answers with an error page no longer replaces the good one, and the list of encrypted DNS servers blocks fewer addresses by mistake. The list **urlhaus** no longer needs a personal key.

## Upgrade

- From LinkWRT 4.0.0 or 4.0.1: **System → Upgrade**, and leave **Keep settings** on.
- From the last Milk release of the same router: choose the file yourself on Firmware Upgrade, and keep your settings.
- From stock, official OpenWrt, or 1.x: leave Keep settings off.

## On-router checks

- A wired device and a phone both show online.
- The WAN link is up. On a Flint 4 it is still up after a day, with all Wi-Fi bands on.
- Settings from the previous version are still there.

## Thank you

**@ABovsh**, for eight pull requests in this version, **@RaidObServer**, for weeks of measuring the WAN port of the Flint 4, **@stoli412**, for the exact steps of the DNS rule, **@Format88** and **@kit132**, for the link speed, the packages and the address, **@ytsymbaliuk**, for measuring the Wi-Fi power fix again, **@admonstrator**, for signing in with Cloudflare Access, and **OzTech74L**, for the report about a phone as backup internet.
