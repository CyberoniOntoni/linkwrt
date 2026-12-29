# LinkWRT 4.0.1

<p align="center"><img src="https://github.com/REFFIXX/LinkWRT/raw/main/media/banner.svg" width="100%" alt="LinkWRT"></p>

**The first update of LinkWRT, for all five routers.** Nearly everything in it comes from people who wrote to us or sent the fix themselves. Thank you!

## Fixed

**Wi-Fi**

- **Flint 4: each band keeps its own transmit power.** The power of one band used to replace that of the others. (ytsymbaliuk)
- **Flint 4: 6 GHz downloads no longer get stuck at a low speed** until the channel or the width changes. (donmimo)

**Internet and VPN**

- **Send Through a VPN** goes back to the line that you prefer when it works again. (ABovsh)
- **A VPN tunnel that is up but carries nothing** is started again by itself. (ABovsh)
- **Home** also says that you are online over Wi-Fi or a USB modem. (ABovsh)

**Security**

- **Block WAN subnet** of a VLAN stops ping too, not only TCP and UDP. VLANs that already have it get the fix with the upgrade. (ytsymbaliuk)
- **banIP** starts again after IPv6 is turned off. (MilesTEG1)
- **Encrypted DNS** has the new dnsproxy 0.87.2, which fixes two security problems that were made public on 28 December.
- **Firewall Log** shows only what was sent to your router, not the broadcasts of the network around it. (ABovsh)

**The rest**

- **Performance Tuning: packet steering** shows what the router does, a new choice works at once, and saving something else no longer turns it off. If you saved this page before, look whether Packet steering is on **Standard**, unless you want it off. (ytsymbaliuk)
- **Fan & Lights: the switch on the side** of a Beryl AX or Beryl 7 is known right after a start, also when you moved it while the router was off. (ABovsh)
- **Weekly Report**: one report for each week, also when you change the time zone. Two reports of one week become one. (oztech74l)
- **Live Traffic**: a device on Wi-Fi is no longer shown as Ethernet, and your router has its own name. (ABovsh)
- **Shorter and clearer texts** on nearly every page. (admonstrator)

## Upgrade

- From LinkWRT 4.0.0: **System → Upgrade**, and leave **Keep settings** on.
- From the last Milk release of the same router: choose the file yourself on Firmware Upgrade, and keep your settings.
- From stock, official OpenWrt, or 1.x: leave Keep settings off.

## On-router checks

- A wired device and a phone both show online.
- The WAN link is up.
- Settings from the previous version are still there.

## Thank you

**@ABovsh**, for seven fixes in two days, each one tested and explained. **@ytsymbaliuk**, for three reports so exact that the fix was half done. **@donmimo**, for the 6 GHz fix, **@admonstrator**, for the clearer texts, **@MilesTEG1**, and **oztech74l** on the forum.
