# LinkWRT 4.0.5

<p align="center"><img src="https://github.com/REFFIXX/LinkWRT/raw/main/media/banner.svg" width="100%" alt="LinkWRT"></p>

The last version of this year. Happy New Year, and thank you for all your reports!

## New

- **All Devices sorts and filters.** Click a column to sort by name, IP address, connection, signal, speed, or time connected. A phone has a menu for it. Show only one Wi-Fi band, or only cables. (SovsOgKartofler, #105)
- **Find a better place** for the router, on the cards of **Internet over Wi-Fi** and the **USB modem**. It reads the signal every second while you walk around, and says if a spot is better than the last one. The modem card has it for Huawei HiLink modems. (ABovsh, #99)
- **Lights that tell you something.** The lights on the case can show if the internet and the VPN work: **Fan & Lights**. Off until you turn it on. (ABovsh, #86)
- **Data Usage by application**, such as YouTube and Netflix, on the Flint 4 and the Beryl AX. Off until you turn it on. (CyberoniOntoni, #92)
- **AdGuard Home, Content Filtering, or banIP?** Each page now says what the three are for, what checks first, and that they can all be on. (SovsOgKartofler, #104)
- **DNSBunker** is a choice on the DNS page, with HTTPS, TLS, and QUIC. (SovsOgKartofler, #95)
- **A Wi-Fi security choice for old devices:** WPA2/WPA3 compatibility. An old device sees plain WPA2, and newer ones still get WPA3. (hassio-jaro, #100)
- **Export and import port forwards**, for a new router or a fresh start. The import checks each one, and leaves out what would open the router itself. (MilesTEG1, #108)
- **Export the DHCP reservations and leases** as a file. **Import reservations** reads it. (MilesTEG1, #108)
- **Dynamic DNS** shows when it last sent your address, and has a button for its log, without passwords in it. (MilesTEG1, #108)
- **Live Traffic on an access point** lists the devices on it, with the live speed of the ones on Wi-Fi. (MilesTEG1, #108)
- **Select text in the Terminal with a finger.** Hold a word, drag on for more, and move the two handles. (Format88, #63)

## Fixed

- **"Not connected" while the internet works**, with a repeater, a phone, or a second line. **Home**, **Internet**, and **Operating Mode** now name the line that carries the internet. (OzTech74L, Mikey, ABovsh, #90)
- **Keep devices apart** in Guest Wi-Fi looked as if it was not saved when one band was off. The name and the password could do the same. (OzTech74L)
- **Access point mode:** devices on a VLAN have their names and addresses now. After a power cut, it listens longer where nobody speaks. (stoli412, #102)
- **Network Quality** no longer says "no answer" for a DNS server that takes only encrypted lookups. (SovsOgKartofler, #94)
- **Live Traffic** no longer shows a Wi-Fi circle without a device. (MilesTEG1, #108)
- **Mesh:** an access point shows the name of the main router, not only its address. (MilesTEG1, #108)
- **The menu on a phone** opens without the keyboard over it. (SovsOgKartofler, #96)
- **Internet over Wi-Fi:** the login check of a hotel works in more setups. (ABovsh, #85)
- **Wi-Fi roaming:** the program that helps devices to move could hang, and then used a whole processor core until a restart. It happened when a Wi-Fi network went away at the wrong moment.
- **Network Diagnostics** looks at the line that carries the internet, not only at the WAN port. (ABovsh, #88)
- **LAN** shows the router's address when it is stored as a list. (ABovsh, #89)

## Security

- **The VPN kill switch has no gaps left that we can find.** A new test pulls cables, stops servers, and cuts the power while a phone keeps sending. It found three short leaks: while the firewall fully restarts, for DNS lookups while the router starts, and for a DNS connection that was open before the VPN. All three are closed. [How we test it](https://github.com/REFFIXX/LinkWRT/wiki/Security#does-the-vpn-leak).
- **Notifications:** a saved access token never goes to another server.
- **USB sharing:** the media server for TVs no longer has admin rights.

## Upgrade

- From LinkWRT 4.0.0 or later: **System → Upgrade**, and leave **Keep settings** on.
- From stock, official OpenWrt, or 1.x: leave Keep settings off.
- **Slate 7 Pro:** this version is 4.0.5-beta1. Keep the GL.iNet firmware at hand, and tell us what works.

## On-router checks

- A wired device and a phone both show online.
- The WAN link is up.
- Settings from the previous version are still there.

## License

Data Usage by application uses [nDPI](https://github.com/ntop/nDPI) of ntop. Its readers of TLS, QUIC, DNS, and DHCP are free for not-for-profit use only.

## Thank you

**ABovsh**, for the five fixes and the new features that they wrote and tested, **CyberoniOntoni**, for the applications in Data Usage, and **SovsOgKartofler**, **stoli412**, **OzTech74L**, **Mikey**, **hassio-jaro**, **MilesTEG1**, and **Format88**, for the wishes and reports in this release.
