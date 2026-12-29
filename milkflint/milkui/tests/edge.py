#!/usr/bin/env python3
"""Install LinkUI on routers that are not like the others.

    python3 edge.py SOURCE-FOLDER [CASE ...] [--machine x86|squash|arm] [--images FOLDER] [--jobs 3]

SOURCE-FOLDER is from build.py --key TEST-KEY --source http://10.0.2.2:PORT. Each case has a fresh OpenWrt of
its own. Without a CASE, all of them run, some at the same time. The router needs the internet for its packages.
"""

from __future__ import annotations

import argparse
import re
import signal
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

import run
from run import HERE, Router, Source, answer_in_terminal, check, same, start_pages


class Case:
    def __init__(self, router: Router, folder: Path):
        self.router = router
        text = (folder / "install.sh").read_text()
        self.line = f"wget -qO- {re.search(r"^SOURCE='(.*)'$", text, re.M)[1]}/install.sh"

    def sh(self, command: str, seconds: int = 100) -> str:
        return self.router.sh(command, seconds=seconds)

    def install(self, words: str = "replace", seconds: int = 200) -> str:
        out = self.sh(f'sh -c "$({self.line})" sh {words} </dev/null 2>&1; echo status $?', seconds)
        time.sleep(5 * self.router.slow)
        return out

    def remove(self) -> None:
        out = self.sh("apk del milkui 2>&1; echo status $?")
        time.sleep(5 * self.router.slow)
        check("it can be removed", out.endswith("status 0"), out[-600:])

    def get(self, address: str) -> str:
        """What the router itself gets there: its status and the first words of the page."""
        return self.sh(f"wget --no-check-certificate -T 8 -O - '{address}' 2>&1 | grep -v '^ *[0-9]*%\\|Connecting to\\|Writing to' | tr '\\n' ' ' | cut -c1-600")


def ports(c: Case) -> None:
    """The web server is on other ports, and has a start page of the owner."""
    c.sh("""uci -q delete uhttpd.main.listen_http; uci -q delete uhttpd.main.listen_https
        uci add_list uhttpd.main.listen_http=0.0.0.0:8080; uci set uhttpd.main.index_page='mine.html index.html'
        uci commit uhttpd; /etc/init.d/uhttpd restart; sleep 2""")
    before = c.router.state()
    out = c.install()
    check("it installs", "status 0" in out, out[-900:])
    check("it says the address with the port", re.search(r"http://192\.168\.1\.1:8080/", out) is not None, out[-500:])
    check("LinkUI is there", "milkui" in c.get("http://127.0.0.1:8080/"))
    out = c.install("beside")
    check("and next to LuCI it says the port too", "192.168.1.1:8080/milkui/" in out, out[-500:])
    check("the start page of the owner is back", c.sh("uci get uhttpd.main.index_page") == "mine.html index.html")
    c.install("replace")
    c.remove()
    same("the router is as it was", before, c.router.state(), False)


def nginx(c: Case) -> None:
    """LuCI on nginx, as with luci-ssl-nginx: uhttpd is not there."""
    out = c.sh("apk --wait 60 update >/dev/null 2>&1; /etc/init.d/uhttpd stop; apk add luci-nginx 2>&1 | tail -2; /etc/init.d/uhttpd disable; apk del luci uhttpd uhttpd-mod-ubus 2>&1 | tail -2; /etc/init.d/nginx enable; /etc/init.d/nginx restart; sleep 9; pidof uhttpd || pidof nginx >/dev/null && echo NGINX", 200)
    check("LuCI is on nginx", out.endswith("NGINX"), out)
    luci = c.get("https://127.0.0.1/cgi-bin/luci/")
    check("and it answers", "403" in luci or "luci" in luci.lower(), luci)
    out = c.install()
    print("   " + "\n   ".join(out.splitlines()[-12:]))
    listening = c.sh("netstat -tlnp | grep -E ':(80|443) '; ls /etc/rc.d | grep -E 'uhttpd|nginx'")
    print("   " + listening.replace("\n", "\n   "))
    if "status 0" in out:
        check("it says the address where LinkUI is", "192.168.1.1/milkui/" in out, out[-500:])
        check("and it is there", "milkui" in c.get("https://127.0.0.1/milkui/"))
        c.router.restart()
        check("also after a restart, and uhttpd does not take its place", "milkui" in c.get("https://127.0.0.1/milkui/") and c.sh("pidof uhttpd; ls /etc/rc.d | grep uhttpd") == "", c.sh("ps w | grep -E '[n]ginx|[u]httpd'"))
        c.remove()
    else:
        check("it says why it can't", "nginx" in out, out[-500:])
    check("LuCI on nginx is as it was", luci[:80] != "" and c.get("https://127.0.0.1/cgi-bin/luci/")[:80] == luci[:80], c.get("https://127.0.0.1/cgi-bin/luci/")[:200])


def power(c: Case) -> None:
    """The power goes while it installs, at three moments. Then the line again."""
    before = c.router.state()
    # apk only knows which files a package has: compare them with those of a clean install
    files = "for p in milkui $(apk info -R milkui 2>/dev/null | grep '^[a-z]' | grep -v depends); do apk info -L $p 2>/dev/null | grep -E '^(www|usr|lib|etc/init.d|etc/hotplug.d)/'; done | sort -u | sed 's|^|/|' | xargs md5sum 2>&1"
    c.install()
    whole = c.sh(files).split("\n")
    check("a clean install to compare with", len(whole) > 100, whole[:5])
    c.remove()
    c.sh("rm -f /etc/config/milkui")
    for number, (what, moment) in enumerate((
        ("while it gets the packages", "[ -e /etc/apk/repositories.d/milkui.list ]"),
        ("while it unpacks", "[ -e /www/milkui.html -o -e /usr/libexec/milkui/start-page -o -d /www/milkui ]"),
        ("at its first start", "[ -s /etc/config/milkui ]"),
    )):
        c.sh(f"(sh -c \"$({c.line})\" sh replace </dev/null >/tmp/i.log 2>&1 &) ; i=0; while [ $i -lt 600 ] && ! {moment}; do usleep 100000 2>/dev/null || sleep 1; i=$((i+1)); done", 150)
        c.router.stop()
        time.sleep(1)
        c.router.start()
        c.router.wait()
        c.router.settle()
        check(f"the power went {what}: the router starts, and has a page", "luci" in c.router.web("/")[2] or "milkui" in c.router.web("/")[2], str(c.router.web("/"))[:200])
        check("its settings are whole", c.sh("for f in /etc/config/*; do uci -q show ${f##*/} >/dev/null || echo $f; [ -s $f ] || echo empty $f; done; uci -q get network.lan.ipaddr").split("\n")[-1].startswith("192.168.1.1"), c.sh("ls -la /etc/config"))
        out = c.install()
        check("the line again puts it right", "status 0" in out, out[-900:])
        start_pages(c.router, "milkui", f"power cut {number + 1}")
        damaged = set(whole) ^ set(c.sh(files).split("\n"))
        check("no file is missing or damaged", not damaged, "\n".join(sorted(damaged)[:9]))
        c.remove()
        c.sh("rm -f /etc/config/milkui")
    c.router.settle()
    # the kernel works these two out anew at each start, from the memory that is free then
    steady = lambda state: {name: re.sub(r"(?m)^net\.ipv4\.tcp_[rw]mem = .*\n?", "", text) if name == "kernel" else text for name, text in state.items()}  # noqa: E731
    same("the router is as it was", steady(before), steady(c.router.state()), False)


def twice(c: Case) -> None:
    """Two people, or one with two windows."""
    before = c.router.state()
    out = c.sh(f"cat >/tmp/i.sh <<'X'\n$(:)\nX\n{c.line} >/tmp/i.sh; (sh /tmp/i.sh replace </dev/null >/tmp/a.log 2>&1; echo status $? >>/tmp/a.log) & (sh /tmp/i.sh beside </dev/null >/tmp/b.log 2>&1; echo status $? >>/tmp/b.log) & wait; tail -n 4 /tmp/a.log; echo ====; tail -n 4 /tmp/b.log", 300)
    time.sleep(5 * c.router.slow)
    check("both end, and none of them fails", out.count("status 0") == 2, out)
    check("LinkUI is there", c.router.web("/milkui/")[0] == 200)
    check("the key and the source are there once", c.sh("cat /etc/apk/repositories.d/milkui.list | wc -l; ls /etc/apk/keys/milkui.pem | wc -l") == "1\n1")
    c.sh("rm -f /tmp/*.log /tmp/i.sh")
    c.remove()
    same("the router is as it was", before, c.router.state(), False)


def sources(c: Case) -> None:
    """A source of the owner that is gone, and one that is not signed."""
    c.sh("echo http://10.0.2.2:9/gone/packages.adb >/etc/apk/repositories.d/mine.list")
    out = c.install()
    check("a source of the owner that is gone does not stop it", "status 0" in out, out[-900:])
    start_pages(c.router, "milkui", "with a dead source")
    out = c.install("replace dns".replace(" dns", " all"), 900)
    check("nor the extras", "status 0" in out and "not now" not in out, out[-1200:])
    check("the source of the owner stays", c.sh("cat /etc/apk/repositories.d/mine.list").endswith("gone/packages.adb"))
    c.remove()


def full(c: Case) -> None:
    """Not much room, and then none."""
    need = c.sh(f"{c.line} | sed -n 's/^NEED_PLAIN=//p'")
    leave = lambda kb: c.sh(f"rm -f /root/fill; sync; free=$(df -k /etc | awk 'END {{ print $(NF-2) }}'); dd if=/dev/urandom of=/root/fill bs=1024 count=$((free - {kb})) 2>/dev/null; sync; df -k /etc | awk 'END {{ print $(NF-2) }}'", 200)  # noqa: E731
    before = c.router.state()
    leave(int(need) - 600)
    out = c.install()
    check("too little room: it says so before it starts", "status 1" in out and "MB free" in out and c.sh("ls /etc/apk/repositories.d/milkui.list 2>/dev/null") == "", out[-400:])
    left = leave(int(need) + 300)
    out = c.install("replace all", 400)
    check(f"just enough room ({left} KB): it installs", "status 0" in out, out[-900:])
    start_pages(c.router, "milkui", "with just enough room")
    check("and the extras that don't fit are named, not tried", "No room for" in out or "no room left" in out, out[-700:])
    config = c.sh("md5sum /etc/config/network /etc/config/firewall /etc/config/dhcp /etc/config/wireless 2>/dev/null")
    c.sh("dd if=/dev/zero of=/root/more bs=4096 2>/dev/null; sync")
    out = c.sh("ubus -t 30 call milkui.luci set_start '{\"start\":\"luci\"}'; ubus -t 30 call uci set '{\"config\":\"system\",\"section\":\"@system[0]\",\"values\":{\"hostname\":\"full\"}}'; uci commit system; df -k /etc | tail -1")
    c.router.restart()
    check("on a full disk no setting is lost", c.sh("md5sum /etc/config/network /etc/config/firewall /etc/config/dhcp /etc/config/wireless 2>/dev/null") == config and c.sh("uci -q get system.@system[0].hostname") != "" and c.sh("uci -q get uhttpd.main.home") == "/www", out)
    check("and there is a page", c.router.web("/")[0] == 200 and c.router.web("/milkui/")[0] == 200)
    c.sh("rm -f /root/fill /root/more; uci set system.@system[0].hostname=OpenWrt; uci commit system")
    c.remove()
    del before


def stopped(c: Case) -> None:
    """Ctrl-C, at the question, at the download, and at the extras."""
    before = c.router.state()
    run_it = f'sh -c "$({c.line})"'
    out = answer_in_terminal(c.router, run_it, ["\x03"], seconds=30)
    check("at the first question", "Done." not in out and c.sh("ls /etc/apk/repositories.d/milkui.list /etc/apk/keys/milkui.pem /tmp/milkui-install.log 2>/dev/null") == "", out[-300:])
    out = answer_in_terminal(c.router, run_it, ["1", "\x03"], seconds=30)
    check("at the second one", "Done." not in out and c.sh("ls /etc/apk/repositories.d/milkui.list 2>/dev/null") == "", out[-300:])
    same("nothing is changed", before, c.router.state(), False)
    # in the list of extras
    out = answer_in_terminal(c.router, run_it, ["2", "2", "99 0 x", "1 1", "a\\*$(reboot)", "", ], seconds=300)
    time.sleep(5 * c.router.slow)
    check("strange answers in the list choose nothing, and it goes on", "Done." in out and c.sh("apk info -e nlbwmon ddns-scripts mwan3") == "", out[-900:])
    start_pages(c.router, "luci", "after strange answers")
    c.remove()


def odd(c: Case) -> None:
    """The home network has another name and size, there is no wan, and dnsmasq is there twice."""
    c.sh("""uci rename network.lan=home; uci set network.home.ipaddr=10.11.12.1/22; uci -q delete network.home.netmask
        uci rename network.wan=line; uci -q delete network.wan6; uci commit network
        uci rename dhcp.lan=home; uci set dhcp.home.interface=home
        uci add dhcp dnsmasq; uci set dhcp.@dnsmasq[1].port=5353; uci set dhcp.@dnsmasq[1].localservice=1; uci commit dhcp
        for z in 0 1; do uci -q del_list firewall.@zone[$z].network=lan && uci add_list firewall.@zone[$z].network=home; done
        uci -q del_list firewall.@zone[1].network=wan; uci add_list firewall.@zone[1].network=line; uci commit firewall""")
    c.router.restart()
    before = c.router.state()
    out = c.install()
    check("it installs", "status 0" in out, out[-900:])
    check("it says an address that is right, or none", "10.11.12.1/" in out or "the address of the router" in out, out[-400:])
    start_pages(c.router, "milkui", "with an odd network")
    c.router.settle()
    same("the install changes nothing of the router", before, c.router.state(), True)
    out = c.sh("for o in $(ubus list 'milkui.*'); do for m in status get list; do ubus -v list $o | grep -q \"\\\"$m\\\":{}\" || continue; ubus -t 25 call $o $m >/tmp/o 2>&1 || echo \"$o $m: $(head -c 150 /tmp/o)\"; done; done; logread | grep -iE 'ucode.*(error|exception)|Reference error|Type error' | head -5", 200)
    check("every service of LinkUI answers", out == "", out)
    c.remove()


def again(c: Case) -> None:
    """Installed, removed, and installed again; with settings of before, whole and broken."""
    c.install("beside")
    c.sh("uci set milkui.mine=mine; uci set milkui.mine.kept=1; uci commit milkui")
    c.remove()
    out = c.install("")
    check("its settings are still there, so there is no question", "status 0" in out and c.sh("uci -q get milkui.mine.kept") == "1", out[-600:])
    start_pages(c.router, "luci", "with the choice of before")
    out = c.install("replace")
    check("another choice at the end is taken", "status 0" in out, out[-600:])
    start_pages(c.router, "milkui", "after another choice")
    c.remove()
    for what, how in (("empty", ": >/etc/config/milkui"), ("broken", "printf 'config lu\\0ci \\'\"\\n\\toption start' >/etc/config/milkui"), ("a folder", "rm -f /etc/config/milkui; mkdir /etc/config/milkui")):
        c.sh(how)
        out = c.install()
        check(f"with its settings {what}: it works, or says why not", ("status 0" in out and "milkui" in c.router.web("/")[2]) or ("status 1" in out and "not installed" in out), out[-600:])
        check("and the router has a page", c.router.web("/")[0] == 200)
        c.sh("apk del milkui >/dev/null 2>&1; rm -rf /etc/config/milkui; sleep 4")


def releases(c: Case) -> None:
    """The names that OpenWrt gives its versions."""
    c.sh(f"cp /etc/openwrt_release /tmp/release; {c.line} | sed 's/^\\tlogo$/\\techo FITS; exit 0/' >/tmp/i.sh")
    for name, fits in (("25.12.0-rc3", True), ("25.12-SNAPSHOT", True), ("26.06.1", True), ("25.12.10", True), ("SNAPSHOT", True), ("25.02.1", False), ("24.10.5", False), ("23.05.6", False), ("19.07.10", False), ("", False), ("r0-custom", False)):
        out = c.sh(f"sed -i \"s/^DISTRIB_RELEASE=.*/DISTRIB_RELEASE='{name}'/\" /etc/openwrt_release; sh /tmp/i.sh replace </dev/null 2>&1; echo status $?")
        check(f"\"{name}\" {'fits' if fits else 'does not fit'}", ("FITS" in out) == fits and "arithmetic" not in out and "bad number" not in out, out[-300:])
    c.sh("cp /tmp/release /etc/openwrt_release")


def reset(c: Case) -> None:
    """A factory reset takes LinkUI away, and nothing of it comes back. Only an image with an overlay can do this."""
    if c.router.machine != "squash":
        return
    c.install("replace")
    c.sh("sync; firstboot -y; sync")
    c.router.stop()
    c.router.start()
    c.router.first_setup()
    c.router.settle()
    check("after a factory reset LuCI is there, and nothing of LinkUI", "cgi-bin/luci" in c.router.web("/")[2] and c.sh("find / -xdev -name '*milkui*' 2>/dev/null | grep -v ^/proc") == "", c.sh("find / -xdev -name '*milkui*' 2>/dev/null"))


CASES = {f.__name__: f for f in (ports, nginx, power, twice, sources, full, stopped, odd, again, releases, reset)}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("source", type=Path)
    parser.add_argument("cases", nargs="*", metavar="CASE")
    parser.add_argument("--machine", choices=("x86", "squash", "arm"), default="x86")
    parser.add_argument("--images", type=Path, default=HERE / "images")
    parser.add_argument("--jobs", type=int, default=3)
    options = parser.parse_args()
    names = options.cases or [n for n in CASES if n != "reset" or options.machine == "squash"]
    if unknown := [n for n in names if n not in CASES]:
        sys.exit(f"no case {' '.join(unknown)}; there are {' '.join(CASES)}")
    # stopped from outside: the machines go too
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))
    run.fetch(options.machine, options.images)
    if len(names) > 1:
        running: dict = {}
        signal.signal(signal.SIGTERM, lambda *_: ([p.terminate() for p, _ in running.values()], sys.exit(1)))
        # one program for each, or they would share the count of failures; the source is served once, here
        source = Source(options.source)
        source.first = False
        waiting, bad = list(names), []
        with tempfile.TemporaryDirectory(prefix="linkui-edge-") as logs:
            while waiting or running:
                while waiting and len(running) < options.jobs:
                    name = waiting.pop(0)
                    log = open(Path(logs) / name, "w+")
                    running[name] = (subprocess.Popen([sys.executable, __file__, str(options.source), name, "--machine", options.machine, "--images", str(options.images)], stdout=log, stderr=subprocess.STDOUT), log)
                time.sleep(1)
                for name, (process, log) in list(running.items()):
                    if process.poll() is None:
                        continue
                    del running[name]
                    log.seek(0)
                    print(f"== {name} ({options.machine})\n{log.read()}", flush=True)
                    if process.returncode:
                        bad.append(name)
        print(f"failed: {' '.join(bad)}" if bad else "all good")
        sys.exit(bool(bad))
    address = re.search(r"^SOURCE='(.*)'$", (options.source / "install.sh").read_text(), re.M)[1].replace("10.0.2.2", "127.0.0.1")
    try:
        urllib.request.urlopen(f"{address}/install.sh", timeout=3).close()
    except OSError:
        Source(options.source).first = False
    with tempfile.TemporaryDirectory(prefix="linkui-edge-") as folder:
        router = Router(options.machine, options.images, Path(folder))
        try:
            router.start()
            router.first_setup()
            router.settle()
            # the key for ssh too is on the disk before a case cuts the power
            router.sh("sync")
            CASES[names[0]](Case(router, options.source))
        finally:
            router.stop()
    sys.exit(bool(run.failed))


if __name__ == "__main__":
    main()
