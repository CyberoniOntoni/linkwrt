<p align="center">
  <img src="media/banner.svg" width="100%" alt="LinkWRT. Upstream OpenWrt with LinkUI, Monokai edition.">
</p>

<p align="center">
  <b>Stock OpenWrt, a UI you will enjoy, and everything your home network needs.</b><br>
  One home for every router. No account. No cloud. Full LuCI when you want it.
</p>

<p align="center">
  <a href="https://github.com/REFFIXX/LinkWRT/releases"><img src="https://img.shields.io/badge/release-4.0.5-ffd866?style=flat-square&labelColor=0b1013" alt="Release 4.0.5"></a>
  <img src="https://img.shields.io/badge/base-OpenWrt-66d9ef?style=flat-square&labelColor=0b1013" alt="Based on OpenWrt">
  <img src="https://img.shields.io/badge/kernel-6.18-ab9df2?style=flat-square&labelColor=0b1013" alt="Kernel 6.18">
  <img src="https://img.shields.io/badge/UI-LinkUI-a6e22e?style=flat-square&labelColor=0b1013" alt="With LinkUI">
</p>

<p align="center">
  <a href="https://reffix.dk/demo"><img src="media/try-it-now.svg" width="560" alt="▶ TRY IT NOW: the live demo at reffix.dk/demo"></a>
</p>

<p align="center">
  <a href="#routers">Routers</a> · <a href="#install">Install</a> · <a href="#whats-in-it">What's in it</a> · <a href="#from-milk-to-link">From Milk to Link</a>
</p>

**LinkWRT** is open-source firmware for GL.iNet routers: stock **OpenWrt**, open Wi-Fi drivers, and one fast web UI. It is the new name for the Milk firmwares, and brings them together in one place.

<p align="center"><a href="https://reffix.dk/demo"><img src="media/traffic.png" width="100%" alt="Live Traffic: connections on a globe, and every device with its speed"></a></p>

<table>
  <tr>
    <td width="33%"><a href="media/home.png"><img src="media/home.png" alt="Home: ping, internet, Wi-Fi, and devices"></a></td>
    <td width="33%"><a href="media/wifi.png"><img src="media/wifi.png" alt="Networks and Radios: each band with its speed, devices, and a code to join"></a></td>
    <td width="33%"><a href="media/vlans.png"><img src="media/vlans.png" alt="VLANs and Ports: a map of the sockets on the router"></a></td>
  </tr>
</table>

<a id="routers"></a>

<h2><img src="https://img.shields.io/badge/%E2%97%8F-ff6188?style=flat-square" alt=""> Supported routers</h2>

| Router | Model | What it is | File for this router |
|---|---|---|---|
| **Flint 4** | `GL-BE14000` | Wi-Fi 7, two 10G ports, a touchscreen | `linkwrt-*-gl-be14000-squashfs-sysupgrade.bin` |
| **Flint 2** | `GL-MT6000` | Wi-Fi 6, two 2.5G ports | `linkwrt-*-gl-mt6000-squashfs-sysupgrade.bin` |
| **Beryl AX** | `GL-MT3000` | Wi-Fi 6 in your pocket | `linkwrt-*-gl-mt3000-squashfs-sysupgrade.bin` |
| **Beryl 7** | `GL-MT3600BE` | Wi-Fi 7 in your pocket | `linkwrt-*-gl-mt3600be-squashfs-sysupgrade.bin` |
| **Slate 7 Pro** (beta) | `GL-BE10000` | Wi-Fi 7 for travel, with a touchscreen | `linkwrt-*-gl-be10000-squashfs-sysupgrade.bin` |
| **Brume 2** | `GL-MT2500`, `GL-MT2500A` | the quiet gateway, without Wi-Fi | [one of two, look first](#which-brume-2) |

The `*` is the version. **Each file is for one router only.** Never put the file of one on another.

> [!NOTE]
> **LinkWRT 4.0.5** is out for all five routers. Download it for your [Flint 4](https://github.com/REFFIXX/LinkWRT/releases/tag/v4.0.5-gl-be14000), [Flint 2](https://github.com/REFFIXX/LinkWRT/releases/tag/v4.0.5-gl-mt6000), [Beryl AX](https://github.com/REFFIXX/LinkWRT/releases/tag/v4.0.5-gl-mt3000), [Beryl 7](https://github.com/REFFIXX/LinkWRT/releases/tag/v4.0.5-gl-mt3600be), or [Brume 2](https://github.com/REFFIXX/LinkWRT/releases/tag/v4.0.5-gl-mt2500). [What is new](docs/RELEASE-4.0.5.md) · [What came with 4.0.0](docs/RELEASE-4.0.0.md).
>
> **Slate 7 Pro:** a first [beta](https://github.com/REFFIXX/LinkWRT/releases/tag/v4.0.5-beta1-gl-be10000) is out. Keep the GL.iNet firmware at hand, and [tell us](https://github.com/REFFIXX/LinkWRT/issues) what works.

**Your router is not here, or you want to keep its firmware?** Then take only the UI: **[LinkUI](https://github.com/REFFIXX/LinkUI)**.

<a id="install"></a>

<h2><img src="https://img.shields.io/badge/%E2%97%8F-fc9867?style=flat-square" alt=""> Install</h2>

**1. Download** the file for your router from [Releases](https://github.com/REFFIXX/LinkWRT/releases). It ends in `sysupgrade.bin`. Leave the bootloader alone.

**2. Flash** it, from the page your router has now:

| You have now | Open | Keep settings |
|---|---|---|
| **GL.iNet's firmware** | LuCI → **System → Backup / Flash Firmware** | **Off** |
| **GL.iNet's firmware on a Beryl 7** | the [recovery page](#recovery) | |
| **GL.iNet's firmware on a Brume 2** | **System → Upgrade → Local Upgrade** | **Off** |
| **Official OpenWrt** | **System → Backup / Flash Firmware** | **Off** |
| **LinkWRT** | **System → Upgrade** | **On** |
| **MilkFlint4, MilkFlint2, MilkBerylAX, MilkBeryl7, or MilkBrume2** | **System → Upgrade**, and choose the file | **On** |

**3. Wait** 3 to 5 minutes, and do not unplug the router.

**4. Open** `http://192.168.1.1` with a cable in a LAN port. There is no password yet: a short checklist helps you set one, and then your Wi-Fi.

<a id="which-brume-2"></a>
<details>
<summary><b>Which Brume 2 do I have?</b></summary>

Two kinds exist, and they look the same. Run this on the router (SSH), with GL.iNet's firmware or OpenWrt:

```sh
dmesg | grep -iE 'en8811|airoha|gpy|maxlinear'
```

| It says | Your file |
|---|---|
| `EN8811H` or `Airoha` | `linkwrt-*-gl-mt2500-airoha-squashfs-sysupgrade.bin` |
| `GPY211` or `Maxlinear` | `linkwrt-*-gl-mt2500-squashfs-sysupgrade.bin` |

It says nothing? Restart the router and ask again right away. With the wrong file only the internet port is dead: open the router from the LAN port, and flash the other one.

</details>

<a id="recovery"></a>
<details>
<summary><b>The recovery page, and the way back to GL.iNet's firmware</b></summary>

1. Connect a cable to a **LAN** port. Give your computer the address `192.168.1.2`, mask `255.255.255.0`.
2. Hold **Reset** while you connect the power, until the page answers. The light shows when: see [GL.iNet's guide](https://docs.gl-inet.com/router/en/4/faq/debrick/).
3. Open `http://192.168.1.1`, and upload the file. GL.iNet's own firmware is at [dl.gl-inet.com](https://dl.gl-inet.com/).

**Brume 2: try to open that page before you flash.** Some early ones accept no file there, and then the way back is a serial cable.

</details>

<a id="whats-in-it"></a>

<h2><img src="https://img.shields.io/badge/%E2%97%8F-a6e22e?style=flat-square" alt=""> What's in it</h2>

<table>
  <tr>
    <td width="50%" valign="top">
      <p><b>🛟 You can't lock yourself out</b><br>
      A change that cuts you off <b>goes back by itself</b> after about a minute, and snapshots take you back to settings that worked.</p>
    </td>
    <td width="50%" valign="top">
      <p><b>🌍 See your network live</b><br>
      Every connection on a <b>3D globe</b> or a <b>flat map</b>, with filters, speeds, and replay. Nothing is sent away.</p>
    </td>
  </tr>
  <tr>
    <td valign="top">
      <p><b>📱 A page for every device</b><br>
      Its data use, a <b>speed limit</b>, pause, and the VPN on or off for only that device.</p>
    </td>
    <td valign="top">
      <p><b>🔐 VPN without the pain</b><br>
      <b>Burrow VPN</b>, WireGuard, AmneziaWG, and Tailscale. With a kill switch, and a VPN for each device or VLAN.</p>
    </td>
  </tr>
  <tr>
    <td valign="top">
      <p><b>🚫 Ads and attackers stay out</b><br>
      <b>AdGuard Home</b> for the whole house, <b>banIP</b> at the door, and a firewall log that shows who knocked.</p>
    </td>
    <td valign="top">
      <p><b>🔔 It tells you first</b><br>
      Alerts on your phone for a new device, internet down, or new firmware, and a <b>Weekly Report</b>.</p>
    </td>
  </tr>
  <tr>
    <td valign="top">
      <p><b>⚡ Smooth under load</b><br>
      <b>Smart Queue</b> keeps calls and games quick while somebody downloads.</p>
    </td>
    <td valign="top">
      <p><b>⌨️ Made for both hands</b><br>
      Clear words for beginners, a <b>Terminal</b> in the page and full LuCI for experts.</p>
    </td>
  </tr>
</table>

What a router can do depends on the router: a Brume 2 has no Wi-Fi, and only the Flint 4 has a touchscreen.

<a id="from-milk-to-link"></a>

<h2><img src="https://img.shields.io/badge/%E2%97%8F-ab9df2?style=flat-square" alt=""> From Milk to Link</h2>

**Milk grew up.** What began as a playful name on firmware for one router is now one project for five. It deserves a name that says what it does, and that you can put on any shelf, at home or at work: **LinkWRT**, the link between you and your network.

The look is more professional. The idea is the same as on day one: **a router should be easy, but professional.** Clear words, sensible defaults, and a way back when something goes wrong.

| What changes | What stays |
|---|---|
| The name, the logo, and a calm new theme, dark and light | The same pages, where you know them |
| One home and one version for every router | Your settings, when you update the same router |
| Every fix reaches every router | Open source, no account, no cloud |

And if you love the milk? **Monokai milk** is still there, one click away under the themes. 🥛

- [x] A home, a logo, and a theme of its own
- [x] The Flint 4, Flint 2, Beryl AX, Beryl 7, and Brume 2 share one source, with the fixes people asked for
- [x] **LinkWRT 4.0.0**, for all five routers

<h2><img src="https://img.shields.io/badge/%E2%97%8F-66d9ef?style=flat-square" alt=""> Built on</h2>

[OpenWrt](https://openwrt.org), and all the people behind it. LinkWRT is not made by, or connected to, OpenWrt or GL.iNet.
