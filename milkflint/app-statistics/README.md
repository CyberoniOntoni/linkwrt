# App statistics: the core and its test

Off by default. **Name applications** on the page Data Usage turns it on
(`milkflint.datastats.apps`).

1. firewall4 offloads a connection after 16 packets (`flow_offloading_after`).
2. The table `milkflint_apps` copies those packets to a netlink log group. The
   packets do not wait.
3. `milkflint-apps` (nDPI) names the connection and tells nlbwmon.
4. nlbwmon counts the connection in a row of protocol 255 with the number of the
   application. Names of applications stay for the current period only: when it
   ends, their traffic goes to the row "other" of the device.

Without a name, or without the program, a connection is counted by its port.

`run.sh` (`core`, `stress` for a flood of new connections and a full database, or
`sqm` with Smart Queue on, for a kernel with `targets/overlays/sqm-offload` like
the Beryl AX's) tests this in a virtual router with real TLS connections and recorded
QUIC ones, over IPv4 and IPv6. Its header lists what the folder needs. It uses
software flow offloading, so it says nothing about a router's network chip, its
Wi-Fi, its speed or its latency.

Routers whose `targets/<board>/diffconfig` has `milkflint-apps` have the switch:
the Flint 4 and the Beryl AX. On the others the page is as it was.

Before a router goes back to a firmware without this and keeps its settings, turn
**Name applications** off. The counter there reads 10,000 rows at most and does
not start with a longer file; ours can have 50,000 while names are on. When they
go off, the rows with the least traffic go to the row "other" of their device,
so that the file has fewer than 10,000 again.

`bad-packets.c` sends the detector packets that nDPI 6.1 reads or frees wrongly
without our patches. It needs nDPI built with a sanitizer; its header says how.
Run it, and these tests, with every new version of nDPI.

nDPI's readers of TLS, QUIC, DNS and DHCP are free for not-for-profit use only.
