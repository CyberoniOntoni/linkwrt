# LinkWRT 4.0.4

<p align="center"><img src="https://github.com/REFFIXX/LinkWRT/raw/main/media/banner.svg" width="100%" alt="LinkWRT"></p>

## New

- **Live pictures on eight pages.** They show what your router does now, and what a change will do **before you save it**. Your network, drawn: new parts are dashed, and parts that go away fade.
  - **Smart Queue:** a game that waits behind a big download, or passes it, with your own speeds and ping.
  - **Send Through a VPN:** which devices use the tunnel, and what happens when the VPN drops.
  - **DNS:** the way of a lookup, with the time each server takes.
  - **Port Forwards:** what gets in, on which port, and to which device.
  - **Firewall:** try a connection, and see which rule lets it in or stops it.
  - **Wi-Fi:** your channel among those of your neighbors. It moves when you choose another one.
  - **Guest and IoT Wi-Fi, and VLANs:** each network as a room, with its open and closed doors.
- **A sixth router, as a beta: the Slate 7 Pro (GL-BE10000).** Wi-Fi 7 on three bands, two 2.5G ports, the touchscreen, the fan, and the switch on the side. Its version is 4.0.4-beta2. Keep the GL.iNet firmware at hand, and tell us what works.
- **More backup DNS servers.** One main server and as many as seven backups. (mtsg)
- **The Live Traffic map on Home.** It is off until you add it: **Home → Edit → Add widget**. (mtsg)
- **Live Traffic remembers** the view and the refresh rate that you chose. (Format88, #59)

## Fixed

- **Device names in router mode**, when a DHCP or DNS server of your own has them, such as a Pi-hole or Technitium. The router now asks it, and **All Devices**, **Live Traffic**, the alerts, and the logs show them.
- **Access point mode:** devices on a VLAN have their names and addresses, and wired mesh nodes are in the right place on the map. (stoli412, #58)
- **Home keeps its graphs** when you open another page and come back.
- **IPv6 Off** turns IPv6 off for your home network too, not only on the internet port. (Aargvark)
- **Terminal:** Copy always works, also on a phone, where it opens all text to select. (Format88, #46 and #61)
- **Wi-Fi scan:** a 5 GHz radio on a radar channel cannot scan, and the page now says so. (Aargvark, cook4015)
- **Tailscale and Multi-WAN work together.** Traffic for your Tailscale devices goes to them, and Tailscale moves to the other line when one goes down. (ABovsh, #54)
- **USB modem on the Beryl AX:** when a modem hangs, a **Restart** button switches its USB port off and on, so nobody has to unplug it. (ABovsh, #55)
- **VPN DNS with Multi-WAN:** lookups stay inside the tunnel. (ABovsh, #56)
- **VPN on PPPoE and DS-Lite:** pages no longer hang. Burrow 0.5.1 sets the right packet size by itself. Reconnect your VPN once after the upgrade.
- **Tailscale 1.106.7:** a short network error no longer breaks its connections.
- **Upgrade page:** a clear sentence when there is nothing to install. (Format88, #60)
- **Live Traffic** shows Wi-Fi 7 devices with more than one link as MLO.

## Security

- **Wrong passwords have a limit.** After ten, a device gets one try a minute. Other devices can still sign in.
- **Other sites cannot show the router's pages in a frame.**
- **The router's name is no longer announced on the internet port**, and the helper for NFS does not run without an NFS folder.
- **A newer firewall (firewall4).** If no rules can be loaded, nothing is forwarded. One wrong setting no longer stops all other rules. A flood of new connections from the internet no longer uses up the limit of your home network.
- **Linux 6.18.71**, with the security fixes of three kernel versions.

## From OpenWrt

- A firmware part for faster Wi-Fi on the Flint 2 is loaded correctly.
- Parts connected over PCIe start more reliably.

## Upgrade

- From LinkWRT 4.0.0 or later: **System → Upgrade**, and leave **Keep settings** on.
- From stock, official OpenWrt, or 1.x: leave Keep settings off.

## On-router checks

- A wired device and a phone both show online.
- The WAN link is up.
- Settings from the previous version are still there.

## Thank you

**ABovsh**, for the three fixes that they wrote and tested, and **mtsg**, **stoli412**, **Format88**, **Aargvark**, and **cook4015**, for the wishes and reports in this release.
