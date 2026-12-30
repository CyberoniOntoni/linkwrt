#!/usr/bin/env python3
"""Install LinkUI on a plain OpenWrt and see that it is a good guest.

    python3 run.py APK [NEXT-APK] [--machine x86|squash|oldest|mips|arm] [--part guest|owner|pages|wifi|radios|ap] [--images FOLDER]
    python3 run.py SOURCE-FOLDER --part install [--machine x86|mips|arm]

The machine is an untouched OpenWrt of images.txt in QEMU: a PC, one with the read-only image and
the overlay that most routers have (squash), a small MIPS router, or an ARM one. Parts:
  guest   nothing of the router changes with the install, a restart, the other start page, an
          update, and the removal
  owner   the same on a router whose owner has other packages set up
  pages   every page opens without an error, and the pages save (pages.mjs, features.txt)
  wifi    the same on a router with one radio and the basic wpad
  radios  the same on a router with three radios, one for each band
  ap      the same on a simple access point: one network, no DHCP, no firewall
  install the line of the README, with a source of build.py --key: the question, each reason to say
          no, an update, a wrong key, an upgrade of OpenWrt (x86) after which LinkUI comes back
  extras  the second question of the installer: all that fits is installed and off, and what the owner
          had already stays as it is. It needs the internet
  works   each of the extras is turned on as its page does it, and does its work, also after a restart
"""

from __future__ import annotations

import argparse
import difflib
import gzip
import hashlib
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import zlib
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
USUAL = "index_page 'index.html index.htm default.html default.htm'"
PASSWORD = "vm-test-password"
MACHINES = {"x86": (4, 256), "mips": (2, 128), "arm": (4, 256), "squash": (4, 256), "oldest": (4, 256)}  # network cards, MB of memory
failed = 0


def check(text: str, good: bool, more: str = "") -> bool:
    global failed
    print(f"{'ok' if good else 'not ok'} - {text}" + (f"\n    {more}" if more and not good else ""), flush=True)
    failed += not good
    return good


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def fetch(machine: str, images: Path) -> None:
    """The images of images.txt, checked, where they are not there yet."""
    images.mkdir(parents=True, exist_ok=True)
    for line in (HERE / "images.txt").read_text().splitlines():
        if line.startswith("#") or not line.startswith(f"{machine}."):
            continue
        name, digest, url = line.split()
        if (images / name).exists():
            continue
        with urllib.request.urlopen(url, timeout=60) as answer:
            data = answer.read()
        if hashlib.sha256(data).hexdigest() != digest:
            raise SystemExit(f"{url} is not the file of images.txt")
        if url.endswith(".gz"):
            # OpenWrt's images have some bytes after the end, which gzip.decompress refuses
            data = zlib.decompressobj(31).decompress(data)
        (images / name).write_bytes(data)
        if name == "mips.img":
            # as small as its files: room for a package
            os.truncate(images / name, 300 << 20)
            subprocess.run(["e2fsck", "-fy", images / name], capture_output=True)
            subprocess.run(["resize2fs", images / name], check=True, capture_output=True)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_args):
        return None


class Router:
    def __init__(self, machine: str, images: Path, work: Path):
        self.machine, self.work = machine, work
        self.nics, self.memory = MACHINES[machine]
        self.slow = 1 if machine in ("x86", "squash", "oldest") and os.access("/dev/kvm", os.W_OK) else 6
        self.ssh_port, self.web_port = free_port(), free_port()
        self.key = work / "key"
        subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", self.key], check=True)
        self.disk = work / "disk.img"
        shutil.copyfile(images / f"{machine}.img", self.disk)
        self.kernel = images / f"{machine}.kernel"
        self.process = None
        self.key_presses, self.console_text = b"\n", ""

    def keep_awake(self) -> None:
        """An emulated ARM machine with nothing to do can stop: no line in its log for nine minutes, and at
        the first key on the console it goes on. So a key is pressed there every few seconds."""
        process = self.process
        while process.poll() is None:
            try:
                with socket.socket(socket.AF_UNIX) as con:
                    con.connect(str(self.console))
                    con.settimeout(3)
                    while True:
                        try:
                            # what it prints has to be read, or the console fills up
                            if not (text := con.recv(65536)):
                                break
                            self.console_text = (self.console_text + text.decode("utf8", "replace"))[-4000:]
                        except TimeoutError:
                            con.sendall(self.key_presses)
                            self.key_presses = b"\n"
            except OSError:
                pass
            time.sleep(1)

    def start(self) -> None:
        nic = "pcnet" if self.machine == "mips" else "virtio-net-pci"
        net: list = []
        for i in range(self.nics + 1):
            option = f"user,id=n{i}"
            # the last one is only to reach the machine, whatever happens to its own network
            if i == self.nics:
                option += f",net=10.9.0.0/24,hostfwd=tcp:127.0.0.1:{self.ssh_port}-10.9.0.9:22,hostfwd=tcp:127.0.0.1:{self.web_port}-10.9.0.9:80"
            elif i == 0:
                option += ",net=192.168.1.0/24,host=192.168.1.250,restrict=on"
            net += ["-netdev", option, "-device", f"{nic},netdev=n{i},mac=52:54:00:00:00:{i + 1:02x},romfile="]
        fast = ["-accel", "kvm", "-cpu", "host"] if self.slow == 1 else ["-accel", "tcg"]
        base = {
            "x86": ["qemu-system-x86_64", *fast, "-smp", "2", "-drive", f"file={self.disk},format=raw,if=virtio"],
            "squash": ["qemu-system-x86_64", *fast, "-smp", "2", "-drive", f"file={self.disk},format=raw,if=virtio"],
            "oldest": ["qemu-system-x86_64", *fast, "-smp", "2", "-drive", f"file={self.disk},format=raw,if=virtio"],
            "mips": ["qemu-system-mipsel", "-M", "malta", "-cpu", "24Kc", "-kernel", self.kernel, "-drive", f"file={self.disk},format=raw", "-append", "root=/dev/sda console=ttyS0"],
            "arm": ["qemu-system-aarch64", "-M", "virt", "-cpu", "cortex-a53", "-smp", "4", "-accel", "tcg,thread=multi", "-kernel", self.kernel, "-drive", f"file={self.disk},format=raw,if=virtio", "-append", "root=/dev/vda rootwait console=ttyAMA0"],
        }[self.machine]
        self.console = self.work / "console"
        self.console.unlink(missing_ok=True)
        rest = ["-m", self.memory, "-display", "none", "-vga", "none", "-monitor", "none", "-chardev", f"socket,id=con,path={self.console},server=on,wait=off", "-serial", "chardev:con"]
        with open(self.work / "qemu.log", "w") as log:
            self.process = subprocess.Popen([str(x) for x in [*base, *rest, *net]], stderr=log)

    def stop(self) -> None:
        if self.process:
            self.process.kill()
            self.process.wait()

    def first_setup(self) -> None:
        """A key for ssh and the extra network, typed on the console. All else stays as OpenWrt ships it."""
        con = socket.socket(socket.AF_UNIX)
        for _ in range(60):
            try:
                con.connect(str(self.console))
                break
            except OSError:
                if self.process.poll() is not None:
                    break
                time.sleep(0.5)
        else:
            raise SystemExit("The machine has no console")
        if self.process.poll() is not None:
            raise SystemExit("The machine did not start: " + (self.work / "qemu.log").read_text())
        con.settimeout(1)
        seen = ""

        def until(pattern: str, seconds: float) -> bool:
            nonlocal seen
            end = time.time() + seconds
            while time.time() < end:
                try:
                    seen += con.recv(65536).decode("utf8", "replace")
                except TimeoutError:
                    con.sendall(b"\n")
                if re.search(pattern, seen):
                    return True
            return False

        if not until(r"root@[^ ]*:[^ ]*# ", 60 * self.slow):
            raise SystemExit("OpenWrt did not start:\n" + seen[-1500:])
        # the first start still writes its settings, and what is typed before that is lost.
        # Quiet for eight seconds in a row: between two services there is a gap on a slow machine.
        seen = ""
        con.sendall(b"q=0; while [ $q -lt 8 ]; do if [ -s /etc/config/network ] && [ -s /etc/config/wireless -o ! -d /sys/class/ieee80211/phy0 ] && ! ps w | grep -q '[/]etc/rc.d/S'; then q=$((q+1)); else q=0; fi; sleep 1; done; echo REA''DY\n")
        if not until("READY", 90 * self.slow):
            raise SystemExit("The first start of OpenWrt did not end:\n" + seen[-1500:])
        for line in (
            f"echo '{Path(str(self.key) + '.pub').read_text().strip()}' > /etc/dropbear/authorized_keys",
            f"uci set network.service=interface; uci set network.service.device=eth{self.nics}; uci set network.service.proto=static; uci set network.service.ipaddr=10.9.0.9/24; uci commit network",
            "uci set firewall.service=zone; uci set firewall.service.name=service; uci add_list firewall.service.network=service; uci set firewall.service.input=ACCEPT; uci set firewall.service.output=ACCEPT; uci commit firewall",
            f"printf '{PASSWORD}\\n{PASSWORD}\\n' | passwd; /etc/init.d/network restart; /etc/init.d/firewall restart; echo DO''NE",
        ):
            seen = ""
            con.sendall(line.encode() + b"\n")
            time.sleep(0.6)
        if not until("DONE", 60 * self.slow):
            raise SystemExit("The first settings were not taken:\n" + seen[-1500:])
        con.close()
        threading.Thread(target=self.keep_awake, daemon=True).start()
        try:
            self.wait()
        except SystemExit as gone:
            self.key_presses = b"ip addr; uci show network; logread | tail -n 25\n"
            time.sleep(5 * self.slow)
            raise SystemExit(f"{gone}. Its console:\n{self.console_text}") from None

    def sh(self, command: str, data: bytes | None = None, seconds: int = 100) -> str:
        run = subprocess.run(
            ["ssh", "-q", "-p", str(self.ssh_port), "-i", self.key, "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null", "-o", "ConnectTimeout=5", "root@127.0.0.1", command],
            input=data, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=seconds * self.slow,
        )
        return run.stdout.decode("utf8", "replace").strip()

    def wait(self) -> None:
        # by the clock: a machine that is gone takes seconds for each try
        end = time.time() + 90 * self.slow
        while time.time() < end:
            try:
                if self.sh("[ -z \"$(uci -q get system.@system[0].hostname)\" ] || echo up", seconds=8) == "up":
                    return
            except subprocess.TimeoutExpired:
                pass
            time.sleep(1)
        raise SystemExit("the router does not answer")

    def settle(self) -> None:
        """Until the services of the start have run (OpenWrt's 'done' is the last)."""
        # quiet for eight seconds in a row: a slow router loads its firewall in more than one go
        busy = "[/]etc/rc.d/S\\|[r]c.common\\|[f]w4\\|[f]irewall4\\|[h]otplug-call"
        self.sh(f"i=0; q=0; while [ $i -lt 240 ] && [ $q -lt 8 ]; do if ps w | grep -q '{busy}'; then q=0; else q=$((q+1)); fi; sleep 1; i=$((i+1)); done")
        self.sh("i=0; while [ -x /etc/init.d/banip ] && [ $i -lt 60 ] && ! /etc/init.d/banip status 2>/dev/null | grep -q 'status.*active'; do sleep 1; i=$((i+1)); done; [ ! -x /etc/init.d/banip ] || sleep 8")

    def grow(self, megabytes: int) -> None:
        """A bigger disk for the PC, so that every extra fits, and memory for all of them at once."""
        self.memory = 768
        with self.disk.open("r+b") as disk:
            disk.truncate(self.disk.stat().st_size + megabytes * 1048576)
        subprocess.run(["/usr/sbin/sfdisk", "-q", "--no-reread", "-N", "2", self.disk], input=", +", text=True, check=True)
        table = json.loads(subprocess.run(["/usr/sbin/sfdisk", "-J", self.disk], check=True, capture_output=True, text=True).stdout)
        start = table["partitiontable"]["partitions"][1]["start"]
        size = table["partitiontable"]["partitions"][1]["size"] * 512
        root = self.work / "root.img"
        subprocess.run(["dd", f"if={self.disk}", f"of={root}", "bs=512", f"skip={start}", "status=none"], check=True)
        os.truncate(root, size)
        subprocess.run(["/usr/sbin/e2fsck", "-fy", root], capture_output=True, check=False)
        subprocess.run(["/usr/sbin/resize2fs", root], capture_output=True, check=True)
        subprocess.run(["dd", f"if={root}", f"of={self.disk}", "bs=512", f"seek={start}", "conv=notrunc", "status=none"], check=True)
        root.unlink()

    def restart(self) -> None:
        before = self.sh("cat /proc/sys/kernel/random/boot_id")
        self.sh("sync; reboot")
        for _ in range(90 * self.slow):
            time.sleep(1)
            try:
                now = self.sh("cat /proc/sys/kernel/random/boot_id", seconds=6)
                if re.fullmatch(r"[0-9a-f-]{36}", now) and now != before:
                    break
            except subprocess.TimeoutExpired:
                continue
        else:
            raise SystemExit("the router did not come back after a restart")
        self.settle()

    def web(self, path: str) -> tuple[int, str, str]:
        """Status, where it leads to, and the text."""
        opener = urllib.request.build_opener(NoRedirect)
        for _ in range(20):
            try:
                with opener.open(f"http://127.0.0.1:{self.web_port}{path}", timeout=20) as r:
                    return r.status, "", r.read().decode("utf8", "replace")
            except urllib.error.HTTPError as e:
                return e.code, e.headers.get("Location") or "", e.read().decode("utf8", "replace")
            except OSError:
                time.sleep(1)
        return 0, "", ""

    def install(self, apk: Path) -> str:
        self.sh("cat > /tmp/milkui.apk", apk.read_bytes())
        out = self.sh("apk update >/dev/null 2>&1; apk add --allow-untrusted /tmp/milkui.apk 2>&1; echo status $?; rm /tmp/milkui.apk", seconds=170)
        time.sleep(5 * self.slow)
        return out

    def state(self) -> dict[str, str]:
        """All that belongs to the owner, as text for each subject. rc.button/BTN_0 is LinkUI's: OpenWrt has no such file."""
        out = self.sh(
            r"""
            for f in /etc/config/*; do n=${f##*/}; [ $n = milkui ] || { echo "@@config $n"; uci export $n; }; done
            echo "@@files"; find /etc /root /www/index.html /www/cgi-bin/luci /lib/preinit /lib/upgrade -type f ! -path '/etc/config/*' ! -path '*milkui*' ! -path /etc/rc.button/BTN_0 | grep -vE '^/etc/(apk/|passwd|shadow|group|urandom.seed)|^/etc/board.json' | sort | xargs sha256sum
            echo "@@start"; ls /etc/rc.d | grep -v milkui
            echo "@@accounts"; cat /etc/passwd /etc/group | grep -v adguardvpn
            echo "@@cron"; cat /etc/crontabs/* 2>/dev/null
            echo "@@firewall"; nft -s list ruleset 2>/dev/null | sed 's/counter packets [0-9]* bytes [0-9]*/counter/; s/ # handle .*//' | grep -v 'expires'
            echo "@@kernel"; sysctl -a 2>/dev/null | grep -E '^net\.(core|ipv4|ipv6|netfilter)' | grep -vE 'nf_conntrack_count|random|_id |stable_secret|dentry|netdev_rss_key|tcp_fastopen_key|inode-nr|hop_limit|mtu|fib_info|base_reachable|error_|file-nr'
            echo "@@network"; ip addr | sed 's/^[0-9]*: //' | grep -vE 'valid_lft|dynamic'; ip rule; ip route | sort; ls /sys/class/net/br-lan/brif
            # a program of a moment is not one that runs: it has to be there twice
            programs() { ps w | awk 'NR>1 && $3 != "0" {$1=$2=$3=$4=""; print}' | sed 's/^ *//' | grep -vE '^(\{|\[|ps |awk|sed|grep|sort|ash|-ash|sh |dropbear|/usr/sbin/dropbear|flock |utpl |nft |/usr/sbin/nft |sleep|/bin/ping -|udhcpc|/bin/ash|/bin/login|/usr/sbin/uhttpd|ubus call network.interface)|milkui|sshd|xargs' | sort -u; }
            echo "@@programs"; programs >/tmp/programs; sleep 2; programs | grep -Fxf /tmp/programs; rm /tmp/programs
            """,
            seconds=60,
        )
        parts = {}
        for part in out.split("@@")[1:]:
            name, _, text = part.partition("\n")
            parts[name.strip()] = text.strip()
        return parts


def same(text: str, before: dict[str, str], now: dict[str, str], ours: bool) -> None:
    """ours: LinkUI is there, so the web server may have its start page and programs of it run."""
    problems = []
    for name in sorted({*before, *now}):
        a, b = before.get(name, ""), now.get(name, "")
        if ours and name in ("config uhttpd", "firewall"):
            b = b.replace("'milkui.html ", "'")
            b = "\n".join(line for line in b.splitlines() if "milkui" not in line.lower() and '"LinkUI: ' not in line and not (USUAL in line and USUAL not in a))
        if a.split("\n") != b.split("\n"):
            lines = [d for d in difflib.unified_diff(a.splitlines(), b.splitlines(), lineterm="", n=0) if not d.startswith(("---", "+++", "@@"))]
            lines = [d for d in lines if len(d) > 1]
            if lines:
                problems.append(f"{name}:\n      " + "\n      ".join(lines[:14]))
    check(text, not problems, "\n    ".join(problems))


def start_pages(router: Router, mode: str, when: str) -> None:
    status, _, text = router.web("/")
    luci = router.web("/cgi-bin/luci/")
    page = router.web("/milkui/")
    check(f"{when}: /milkui/ opens", page[0] == 200 and "<script" in page[2], str(page)[:200])
    if mode == "milkui":
        check(f"{when}: the router's address opens LinkUI", status == 200 and "milkui" in text, text[:300])
        if router.machine == "oldest":
            # its web server does not start with the uhttpd-mod-ucode of today (start-page)
            check(f"{when}: LuCI stays open on this old version", luci[0] in (200, 403) and "luci" in luci[2].lower(), str(luci)[:200])
        else:
            check(f"{when}: LuCI leads to LinkUI", luci[0] == 303 and luci[1] == "/milkui/", str(luci)[:200])
    else:
        check(f"{when}: the router's address opens LuCI", status == 200 and "cgi-bin/luci" in text, text[:300])
        check(f"{when}: LuCI opens", luci[0] in (200, 403) and "luci" in luci[2].lower(), str(luci)[:200])


def ubus(router: Router, call: str, arguments: dict) -> dict:
    out = router.sh(f"ubus -t 60 call {call} '{json.dumps(arguments)}'")
    time.sleep(4 * router.slow)
    try:
        return json.loads(out)
    except ValueError:
        return {"error": out}


def guest(router: Router, apk: Path, following: Path | None, owner: bool) -> None:
    if owner:
        out = router.sh((HERE / "owner.sh").read_text(), seconds=180)
        check("the owner's packages are set up", out.endswith("ready"), out[-600:])
        router.restart()
    before = router.state()
    out = router.install(apk)
    if not check("LinkUI installs", "status 0" in out and "rror" not in out, out[-1500:]):
        return
    start_pages(router, "milkui", "installed")
    others = router.sh("sed 's/$//' /lib/apk/packages/milkui.list | while read -r f; do case $f in /etc/uci-defaults/*) continue;; esac; [ -e \"$f\" ] || echo \"$f is not there\"; [ ! -e \"$f\" ] || [ \"$(stat -c %u:%g \"$f\" 2>/dev/null || ls -ln \"$f\" | awk '{print $3\":\"$4}')\" = 0:0 ] || echo \"$f is not of root\"; done")
    check("its files belong to root", others == "", others[:600])
    router.settle()
    same("the install changes nothing of the router", before, router.state(), True)
    router.restart()
    start_pages(router, "milkui", "after a restart")
    same("a restart with LinkUI changes nothing of the router", before, router.state(), True)

    answer = ubus(router, "milkui.luci enable", {"minutes": 60})
    status = router.web("/cgi-bin/luci/")
    check("LuCI Access opens LuCI", answer.get("enabled") is True and status[0] in (200, 403) and "luci" in status[2].lower(), f"{answer} {status}"[:300])
    check("and the start page stays LinkUI", "milkui" in router.web("/")[2])
    ubus(router, "milkui.luci disable", {})
    start_pages(router, "milkui", "LuCI Access off again")

    answer = ubus(router, "milkui.luci set_start", {"start": "luci"})
    check("the start page can be LuCI", answer.get("start") == "luci", str(answer))
    start_pages(router, "luci", "beside LuCI")
    same("beside LuCI, the web server is as it was", before, router.state(), True)
    if following:
        version = router.sh("cat /usr/share/milkui/addon")
        router.sh("uci set milkui.mine=mine; uci set milkui.mine.kept=1; uci commit milkui")
        out = router.install(following)
        check("an update installs", "status 0" in out and router.sh("cat /usr/share/milkui/addon") != version, out[-800:])
        check("an update keeps the settings", router.sh("uci -q get milkui.mine.kept") == "1")
        start_pages(router, "luci", "after an update")
        same("an update changes nothing of the router", before, router.state(), True)
    ubus(router, "milkui.luci set_start", {"start": "milkui"})
    start_pages(router, "milkui", "LinkUI again")

    # an OpenWrt upgrade keeps /etc and takes the package away
    router.sh("mkdir /tmp/away; mv /www/milkui.html /usr/share/milkui/luci-closed.uc /tmp/away; /etc/init.d/uhttpd restart; sleep 2")
    text, luci = router.web("/")[2], router.web("/cgi-bin/luci/")
    check("when an OpenWrt upgrade takes LinkUI away, LuCI is there", "cgi-bin/luci" in text and luci[0] in (200, 403), f"{text[:200]} {luci[:2]}")
    router.sh("mv /tmp/away/milkui.html /www/; mv /tmp/away/luci-closed.uc /usr/share/milkui/; /etc/init.d/uhttpd restart")

    check("linkui says its version", re.fullmatch(r"\d+\.\d+\.\d+\S*", router.sh("linkui version").strip()) is not None, router.sh("linkui version"))
    check("linkui explains its commands", "linkui remove" in router.sh("linkui") and "status 1" in router.sh("linkui nonsense; echo status $?"))
    out = router.sh("linkui remove -y 2>&1; echo status $?", seconds=60)
    time.sleep(5 * router.slow)
    check("LinkUI can be removed", "status 0" in out and "rror" not in out, out[-800:])
    same("the removal leaves the router as it was", before, router.state(), False)
    left = router.sh("find / -xdev \\( -name '*milkui*' -o -name '*linkui*' -o -path /etc/rc.button/BTN_0 \\) ! -path '/proc/*' ! -path '/etc/config/*' ! -path '/etc/milkui*' ! -path '/overlay/*' ! -path '/tmp/*' 2>/dev/null; ps w | grep '[m]ilkui' | grep -v ' ash -c '")
    check("and nothing of LinkUI but its settings", left == "", left)
    status, _, text = router.web("/")
    check("and LuCI is the start page", "cgi-bin/luci" in text and router.web("/cgi-bin/luci/")[0] in (200, 403), text[:200])
    router.restart()
    same("also after a restart", before, router.state(), False)


def pages(router: Router, apk: Path, kind: str) -> None:
    if kind != "pages":
        out = router.sh((HERE / f"{kind}.sh").read_text(), seconds=120)
        check(f"it is a router of the kind {kind}", out.endswith("ready"), out[-600:])
        router.restart()
    before = router.state()
    out = router.install(apk)
    if not check("LinkUI installs", "status 0" in out, out[-1500:]):
        return
    same("the install changes nothing of the router", before, router.state(), True)
    run = subprocess.run(["node", HERE / "pages.mjs", str(router.web_port), str(router.slow), kind], env={**os.environ, "PASSWORD": PASSWORD, "SSH": f"ssh -q -p {router.ssh_port} -i {router.key} -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null root@127.0.0.1"})
    check("the pages", run.returncode == 0)
    if kind != "pages":
        return
    # the page tests of the firmware, with LinkUI's names: one test for both
    sys.path.insert(0, str(HERE.parent))
    import build  # noqa: PLC0415

    source = ROOT / "milkflint/vm-tests/vm"
    names = [line for line in (HERE / "features.txt").read_text().split("\n") if line and not line.startswith("#")]
    for name in names:
        router.sh(f"mkdir -p /root/t/features; cat > /root/t/features/{name}.sh", build.rename((source / "features" / f"{name}.sh").read_bytes()))
    router.sh("cat > /root/t/lib.sh", build.rename((source / "lib.sh").read_bytes()))
    each = "cd /root/t; patience=120; . ./lib.sh; feature=%s; on() { :; }; check() { :; }; . ./features/%s.sh; %s"
    out = ""
    for name in names:
        out += router.sh(each % (name, name, "on >/tmp/on.log 2>&1 </dev/null || not_ok 'cannot be turned on'"), seconds=60) + "\n"
    router.restart()
    for name in names:
        out += router.sh(each % (name, name, "check"), seconds=400) + "\n"
    print(out)
    check(f"the page tests of the firmware ({len(names)})", "not ok" not in out and out.count("ok - ") >= len(names))


class Source:
    """The folder of build.py --key --source http://10.0.2.2:PORT, as a web address for the router."""

    def __init__(self, folder: Path):
        # the first version, until the test asks for the next one
        self.folder, self.answers, self.first = folder, True, True
        self.address = re.search(r"^SOURCE='(.*)'$", (folder / "install.sh").read_text(), re.M)[1]
        outer = self

        class Handler(SimpleHTTPRequestHandler):
            def translate_path(self, path: str) -> str:
                name = path.rsplit("/", 1)[-1]
                return str(outer.folder / ("packages-first.adb" if outer.first and name == "packages.adb" else name))

            def do_GET(self) -> None:
                if outer.answers:
                    super().do_GET()
                else:
                    self.send_error(503)

            def log_message(self, *_args) -> None:
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", int(self.address.rsplit(":", 1)[1])), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()


def answer_in_terminal(router: Router, run: str, answers: str | list[str], command_line: str = "", leave: bool = False, seconds: int = 170) -> str:
    """The installer in a terminal, with a person who types these answers."""
    if "LINKUI_SHOW" in os.environ:
        # for the picture in the README: a router, and not the machine of the test
        router.sh("echo 'OpenWrt One' >/tmp/sysinfo/model")
    command = ["ssh", "-tt", "-q", "-p", str(router.ssh_port), "-i", router.key, "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null", "root@127.0.0.1", command_line or run]
    talk = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env={**os.environ, "TERM": "xterm-256color"})
    time.sleep(6 * router.slow)
    for answer in answers:
        talk.stdin.write(answer.encode() + b"\r")
        talk.stdin.flush()
        time.sleep(1)
    if leave:
        # the window is closed while it installs
        router.sh("i=0; while [ $i -lt 60 ] && ! ps w | grep -q '[a]pk add milkui'; do sleep 1; i=$((i+1)); done")
        talk.kill()
        talk.wait()
        router.sh("i=0; while [ $i -lt 90 ] && [ \"$(uci -q get milkui.luci.start)\" != luci ]; do sleep 1; i=$((i+1)); done; sleep 5")
        return ""
    # the terminal stays open until the end
    limit = threading.Timer(seconds * router.slow, talk.kill)
    limit.start()
    shown = talk.stdout.read().decode("utf8", "replace")
    if "LINKUI_SHOW" in os.environ:
        Path(os.environ["LINKUI_SHOW"]).write_text(shown)
    # without the colours, and of a line that was drawn again only its last text
    out = re.sub(r"\x1b\[[0-9;]*[mK]", "", shown).replace("\r\n", "\n")
    out = "\n".join(line.rsplit("\r", 1)[-1] for line in out.split("\n"))
    limit.cancel()
    talk.wait()
    return out


def install(router: Router, folder: Path, images: Path) -> None:
    source = Source(folder)
    line = f"wget -qO- {source.address}/install.sh"
    run = f'sh -c "$({line})"'
    before = router.state()

    def refuses(text: str, change: str, back: str, words: str, how: str = f"{run} sh replace") -> None:
        # ssh with no command opens a shell, and that can wait for ever
        router.sh(change or ":")
        out = router.sh(f"{how} </dev/null; echo status $?", seconds=90)
        router.sh(back or ":")
        left = router.sh("ls /etc/apk/keys/milkui.pem /etc/apk/repositories.d/milkui.list /www/milkui.html /etc/config/milkui 2>/dev/null")
        check(f"it says no: {text}", words in out and "status 1" in out and left == "", f"{out[-500:]} {left}")

    release = "cp /etc/openwrt_release /tmp/release; sed -i \"s/^DISTRIB_%s=.*/DISTRIB_%s='%s'/\" /etc/openwrt_release"
    again = "cp /tmp/release /etc/openwrt_release"
    refuses("an older OpenWrt", release % ("RELEASE", "RELEASE", "24.10.5"), again, "needs OpenWrt 25.12")
    refuses("the firmware of GL.iNet", release % ("RELEASE", "RELEASE", "21.02-SNAPSHOT"), again, "needs OpenWrt 25.12")
    refuses("a MilkFlint router", release % ("ID", "ID", "MilkFlint4"), again, "has it already")
    refuses("a switch without DSA", "printf '#!/bin/sh\\necho Found: switch0\\n' >/usr/bin/swconfig; chmod +x /usr/bin/swconfig", "rm /usr/bin/swconfig", "old swconfig")
    refuses("a choice it does not know", "", "", "is not a choice", f"{run} sh perhaps")
    refuses("an extra it does not know", "", "", "is not a choice", f"{run} sh replace some")
    refuses("nobody to answer", "", "", "nobody can answer", run)
    script = (folder / "install.sh").read_bytes()
    router.sh("cat >/tmp/i.sh", script)
    source.answers = False
    refuses("the source is away", "", "", "source does not answer", "sh /tmp/i.sh replace")
    source.answers = True
    # a list that somebody else signed
    other = subprocess.run(["sh", "-c", "openssl ecparam -name prime256v1 -genkey -noout | openssl ec -pubout 2>/dev/null"], check=True, capture_output=True, text=True).stdout.strip()
    wrong = re.sub(rb"-----BEGIN PUBLIC KEY-----.*?-----END PUBLIC KEY-----", other.replace("\n", "\n\t").encode(), script, flags=re.S)
    router.sh("cat >/tmp/other.sh", wrong)
    refuses("a source with the wrong key", "", "", "source does not answer", "sh /tmp/other.sh replace")
    router.sh("rm -f /tmp/*.sh /tmp/release /tmp/milkui-install.log")
    same("after all of that the router is as it was", before, router.state(), False)

    # as a person does it: the line of the README in a terminal, a wrong answer, and then 2 and 2
    ask = partial(answer_in_terminal, router, run)

    out = ask("723")
    check("each text has a line of its own", all(re.search(rf"^{line}", out, re.M) for line in ("  Memory  ", "  Free room  ", "     LuCI stays on", "Done")) and max(map(len, out.splitlines())) < 110, out[:1500])
    check("the questions, a wrong answer, and next to LuCI", "Type 1 or 2" in out and "the extras too" in out and "Installing the extras" not in out and "Done." in out and "/milkui/" in out, out[-1200:])
    time.sleep(5 * router.slow)
    router.settle()
    start_pages(router, "luci", "installed next to LuCI")
    same("the install changes nothing of the router", before, router.state(), True)
    first = router.sh("cat /usr/share/milkui/addon")
    out = router.sh("apk del milkui 2>&1; echo status $?; ls /etc/apk/keys/milkui.pem /etc/apk/repositories.d/milkui.list /etc/init.d/milkui-back /etc/rc.d/*milkui* 2>/dev/null; rm -rf /etc/config/milkui", seconds=60)
    check("removed, with its source and key", out.endswith("status 0"), out[-500:])

    ask("23", leave=True)
    start_pages(router, "luci", "the terminal was closed in the middle")
    router.sh("apk del milkui; rm -rf /etc/config/milkui", seconds=60)

    out = ask("13", f"{line} | sh")
    check("also with the script as the input, and in the place of LuCI", "Done." in out, out[-1200:])
    time.sleep(5 * router.slow)
    start_pages(router, "milkui", "installed in the place of LuCI")

    # an update comes with OpenWrt's own package manager, or with the line again
    source.first = False
    out = router.sh(f"{run}; echo status $?", seconds=100)
    newest = router.sh("cat /usr/share/milkui/addon")
    check("the line again: no question, and the newest version", "status 0" in out and "How do you" not in out and newest != first, f"{newest} {out[-600:]}")
    time.sleep(5 * router.slow)
    start_pages(router, "milkui", "after the update")

    if router.machine == "x86":
        router.sh("uci set milkui.mine=mine; uci set milkui.mine.kept=1; uci commit milkui; sync")
        # the way of a person: OpenWrt's own upgrade, with the settings kept
        router.sh("cat >/tmp/new.img.gz", gzip.compress((images / "x86.img").read_bytes(), 1))
        test = router.sh("sysupgrade -T /tmp/new.img.gz 2>&1; echo status $?")
        check("OpenWrt takes its image", "status 0" in test, test)
        boot = router.sh("cat /proc/sys/kernel/random/boot_id")
        source.answers = False
        router.sh("(sleep 1; sysupgrade /tmp/new.img.gz) >/dev/null 2>&1 &")
        gone = False
        for _ in range(120):
            time.sleep(1)
            try:
                now = router.sh("cat /proc/sys/kernel/random/boot_id", seconds=6)
                if re.fullmatch(r"[0-9a-f-]{36}", now) and now != boot:
                    gone = router.sh("[ -e /usr/share/milkui/addon ] || echo gone") == "gone"
                    break
            except subprocess.TimeoutExpired:
                continue
        check("the upgrade took LinkUI away", gone)
        text, luci = router.web("/")[2], router.web("/cgi-bin/luci/")
        check("until it is back, LuCI is there", "cgi-bin/luci" in text and luci[0] in (200, 403), f"{text[:200]} {luci[:2]}")
        time.sleep(15)
        source.answers = True
        for _ in range(80):
            time.sleep(1)
            if router.sh("cat /usr/share/milkui/addon 2>/dev/null") == newest:
                break
        else:
            check("LinkUI comes back by itself", False, router.sh("ps w | grep -i milkui; cat /tmp/milkui-back.log; logread | grep -v dropbear | tail -20"))
        time.sleep(6)
        start_pages(router, "milkui", "back after the upgrade")
        check("with its settings", router.sh("uci -q get milkui.mine.kept") == "1", router.sh("cat /etc/config/milkui"))
        router.settle()
        same("and the router is as it was", before, router.state(), True)


def all_off(router: Router, text: str) -> None:
    on = router.sh("""for s in mwan3 miniupnpd nlbwmon dnsproxy adguardhome tailscale banip; do
        [ -x /etc/init.d/$s ] || continue
        [ $s = miniupnpd ] && [ "$(uci -q get upnpd.config.enabled)" = 1 ] && continue
        /etc/init.d/$s enabled && echo "$s starts with the router"
    done
    for p in nlbwmon dnsproxy AdGuardHome tailscaled mwan3track; do pidof $p >/dev/null && echo "$p runs"; done
    uci -q show sqm | grep "enabled='1'"; uci -q show ddns | grep "enabled='1'"; uci -q get banip.global.ban_enabled | grep 1; true""")
    check(text, on == "", on)


def extras(router: Router, folder: Path) -> None:
    """The second question: everything that fits, and nothing of it changes the network by itself."""
    source = Source(folder)
    source.first = False
    # an owner with a program of their own: it stays as they have it. Needs the packages of OpenWrt.
    mine = router.sh("apk --wait 60 update >/dev/null 2>&1; apk add miniupnpd-nftables 2>&1 | tail -2; uci set upnpd.config.enabled=1; uci commit upnpd; /etc/init.d/miniupnpd enable; /etc/init.d/miniupnpd restart; sleep 2; pidof miniupnpd >/dev/null; echo status $?", seconds=170)
    check("the owner has a program already", "status 0" in mine, mine)
    time.sleep(5)
    router.settle()
    routes = router.sh("busybox ip route | sort")
    before = router.state()
    # an extra can restart the service that the installer asks (mwan3 does): here that happens all the time
    if "LINKUI_SHOW" not in os.environ:
        router.sh("(while [ ! -e /tmp/enough ]; do sleep 6; ubus list milkui.packages >/dev/null 2>&1 && /etc/init.d/rpcd restart; done) </dev/null >/dev/null 2>&1 &")
    out = answer_in_terminal(router, f'sh -c "$(wget -qO- {source.address}/install.sh)"', "11" if "LINKUI_SHOW" in os.environ else "21", seconds=900)
    router.sh("touch /tmp/enough; sleep 8; i=0; while [ $i -lt 30 ] && ! ubus list milkui.packages >/dev/null 2>&1; do sleep 1; i=$((i+1)); done")
    print("   " + "\n   ".join(out.splitlines()[-22:]))
    offered = out[out.find("the extras too"):out.find("3  Only LinkUI")]
    check("the extras are offered with their room, without what is there", "Smart Queue" in offered and "MB more" in offered and "banIP" in offered and "UPnP" not in offered, offered)
    check("all of them are installed", "Done." in out and "all of them are OFF" in out and "not now" not in out and "no room left" not in out, out[-900:])
    there = router.sh("apk info 2>/dev/null").splitlines()
    for name in ("kmod-sched-flower", "kmod-sched-act-police", "nlbwmon", "banip", "ddns-scripts", "ddns-scripts-cloudflare", "mwan3", "sqm-scripts", "miniupnpd-nftables", "kmod-wireguard", "wireguard-tools"):
        check(f"{name} is there", name in there)
    for page, package in (("Encrypted DNS", "dnsproxy"), ("AdGuard Home", "adguardhome"), ("Tailscale", "tailscale")):
        check(f"{page}: installed, or said that it has no room", (package in there) != (page in out[out.rfind("room for:"):] and "room for:" in out), out[-600:])
    all_off(router, "all of them are off")
    check("the owner's own program is as it was", router.sh("uci -q get upnpd.config.enabled; /etc/init.d/miniupnpd enabled && pidof miniupnpd >/dev/null && echo on") == "1\non")
    free = int(router.sh("df -k /etc | awk 'END { print $(NF-2) }'"))
    check("there is room left on the router", free >= 7000, f"{free} KB")
    router.settle()
    now = router.state()
    for name in ("config network", "config wireless", "config dhcp", "config firewall"):
        same(f"unchanged: {name}", {name: before.get(name, "")}, {name: now.get(name, "")}, True)
    # with the same ip as before: an extra brings a bigger one, which writes more
    check("unchanged: the routes", routes == router.sh("busybox ip route | sort"), routes)
    check("the DNS of the router answers as before", router.sh("nslookup downloads.openwrt.org 127.0.0.1 >/dev/null 2>&1 && echo yes") == "yes")
    router.restart()
    router.settle()
    all_off(router, "after a restart they are still off")
    start_pages(router, "luci", "with the extras")

    # single ones: 1 and 2 on, 2 off again, and nothing else comes
    router.sh("apk del milkui kmod-sched-flower kmod-sched-act-police nlbwmon ddns-scripts ddns-scripts-cloudflare ddns-scripts-noip mwan3; rm -r /etc/config/milkui", seconds=90)
    out = answer_in_terminal(router, f'sh -c "$(wget -qO- {source.address}/install.sh)"', ["2", "2", "1 3", "3", ""], seconds=500)
    print("   " + "\n   ".join(out.splitlines()[-40:]))
    there = router.sh("apk info 2>/dev/null").splitlines()
    check("only the one that was chosen", "Done." in out and "nlbwmon" in there and "ddns-scripts" not in there and "mwan3" not in there, out[-900:])
    all_off(router, "and it is off")


# An owner who has the programs already, set up by hand. AdGuard Home answers on port 53, dnsmasq on 54.
MINE = r"""
apk --wait 60 update >/dev/null 2>&1
apk --wait 60 add adguardhome ddns-scripts mwan3 tailscale banip sqm-scripts wireguard-tools kmod-wireguard curl 2>&1 | tail -n 3
if [ "@OPT@" = 1 ]; then
	# as with the installer of adguard.com: a folder and a service that apk does not know
	mkdir -p /opt/AdGuardHome && cp /usr/bin/AdGuardHome /opt/AdGuardHome/
	apk del adguardhome ddns-scripts mwan3 tailscale banip sqm-scripts wireguard-tools kmod-wireguard 2>&1 | tail -n 1
	rm -rf /etc/adguardhome /var/lib/adguardhome /etc/config/adguardhome*
	printf '#!/bin/sh /etc/rc.common\nUSE_PROCD=1\nSTART=99\nstart_service() {\n\tprocd_open_instance\n\tprocd_set_param command /opt/AdGuardHome/AdGuardHome -c /opt/AdGuardHome/AdGuardHome.yaml -w /opt/AdGuardHome --no-check-update\n\tprocd_set_param respawn\n\tprocd_close_instance\n}\n' >/etc/init.d/AdGuardHome
	chmod +x /etc/init.d/AdGuardHome
	/etc/init.d/AdGuardHome enable; /etc/init.d/AdGuardHome start
else
	/etc/init.d/adguardhome enable; /etc/init.d/adguardhome restart
	uci batch <<-X
		set ddns.mine=service
		set ddns.mine.enabled='1'
		set ddns.mine.lookup_host='mine.example.org'
		set ddns.mine.domain='mine.example.org'
		set ddns.mine.update_url='http://127.0.0.1/none'
		set ddns.mine.ip_source='network'
		set ddns.mine.ip_network='wan'
		commit ddns
		set mwan3.wan.enabled='1'
		set mwan3.balanced.last_resort='unreachable'
		commit mwan3
		set banip.global.ban_enabled='1'
		set banip.global.ban_autodetect='1'
		commit banip
		set sqm.@queue[0].enabled='1'
		set sqm.@queue[0].interface='eth1'
		set sqm.@queue[0].download='80000'
		set sqm.@queue[0].upload='20000'
		commit sqm
	X
	uci del_list banip.global.ban_logterm='Exit before auth from'; uci commit banip
	echo 198.51.100.7 >>/etc/banip/banip.blocklist
	for one in ddns mwan3 tailscale banip sqm; do /etc/init.d/$one enable; /etc/init.d/$one restart; done >/dev/null 2>&1
fi
uci set network.mywg=interface
uci set network.mywg.proto=none
uci commit network
uci set dhcp.@dnsmasq[0].port=54
uci commit dhcp
/etc/init.d/dnsmasq restart
i=0; until curl -s -o /dev/null -m 3 http://127.0.0.1:3000/ || [ $i -gt 40 ]; do sleep 1; i=$((i+1)); done
curl -s -m 60 -H 'Content-Type: application/json' -d '{"web":{"ip":"0.0.0.0","port":3000},"dns":{"ip":"0.0.0.0","port":53},"username":"owner","password":"owner-test-pass"}' http://127.0.0.1:3000/control/install/configure
sleep 4
api() { curl -s -m 20 -u owner:owner-test-pass -H 'Content-Type: application/json' -d "$2" "http://127.0.0.1:3000/control/$1"; }
api dns_config '{"upstream_dns":["10.0.2.3"],"bootstrap_dns":["10.0.2.3"]}'
api filtering/set_rules '{"rules":["||blocked.example.org^"]}'
echo ready
"""
# what it does, and every file of theirs
MINE_NOW = r"""
for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do nslookup downloads.openwrt.org 127.0.0.1 >/dev/null 2>&1 && break; sleep 2; done
echo "lookup $(nslookup downloads.openwrt.org 127.0.0.1 >/dev/null 2>&1 && echo yes)"
echo "blocked $(nslookup blocked.example.org 127.0.0.1 2>&1 | grep -c '0\.0\.0\.0$')"
echo "adguard $(pidof AdGuardHome | wc -w) $(tr '\0' ' ' </proc/$(pidof AdGuardHome | cut -d' ' -f1)/cmdline | cut -c1-60)"
echo "login $(curl -s -o /dev/null -w '%{http_code}' -m 9 -u owner:owner-test-pass http://127.0.0.1:3000/control/status)"
for one in adguardhome AdGuardHome ddns mwan3 tailscale banip sqm; do [ "@OPT@" = 1 ] && [ $one != AdGuardHome ] && continue; [ -x /etc/init.d/$one ] && echo "$one $(/etc/init.d/$one enabled && echo on)"; done
[ "@OPT@" = 1 ] || { echo "tailscaled $(pidof tailscaled | wc -w)"; echo "mwan3 $(mwan3 status 2>/dev/null | grep -c 'interface wan is')"; echo "queue $(tc qdisc show dev eth1 | grep -c cake)"; echo "banip $(nft list table inet banIP 2>/dev/null | grep -c '198.51.100.7')"; }
for one in ddns mwan3 tailscale banip sqm adguardhome dhcp network firewall; do [ "@OPT@" = 1 ] && case $one in dhcp | network | firewall) ;; *) continue ;; esac; [ -f /etc/config/$one ] && echo "$one $(md5sum </etc/config/$one)"; done
for one in /etc/adguardhome/adguardhome.yaml /opt/AdGuardHome/AdGuardHome.yaml; do [ -f $one ] && echo "$one $(grep -v '^ *last_updated\|^schema' $one | md5sum)"; done
"""


def mine(router: Router, folder: Path, opt: bool) -> None:
    """The programs were here first, and are in use: the installer with everything leaves them alone."""
    source = Source(folder)
    source.first = False
    fill = lambda text: text.replace("@OPT@", "1" if opt else "0")  # noqa: E731
    out = router.sh(fill(MINE), seconds=400)
    check("the owner has set it all up", out.endswith("ready"), out[-900:])
    router.restart()
    router.settle()
    time.sleep(15)
    before = router.sh(fill(MINE_NOW), seconds=200)
    print("   " + before.replace("\n", "\n   "))
    check("and it works", "lookup yes" in before and "blocked 1" in before and "adguard 1" in before and "login 200" in before and (opt or ("queue 1" in before and "mwan3 1" in before)), before)

    def as_before(text: str) -> None:
        time.sleep(15)
        router.settle()
        now = router.sh(fill(MINE_NOW), seconds=200)
        old, new = before.splitlines(), now.splitlines()
        check(text, old == new, "\n    ".join([f"- {x}" for x in old if x not in new] + [f"+ {x}" for x in new if x not in old]))

    out = answer_in_terminal(router, f'sh -c "$(wget -qO- {source.address}/install.sh)"', "11", seconds=900)
    offered = out[out.find("the extras too"):out.find("3  Only LinkUI")]
    print("   " + "\n   ".join(out.splitlines()[-34:]))
    check("everything goes in", "Done." in out and "not now" not in out and "no room" not in out.lower(), out[-900:])
    names = ("AdGuard Home", "Dynamic DNS", "Multi-WAN", "Tailscale", "banIP", "Smart Queue", "WireGuard")
    check("what is there is not offered", all((name in offered) == opt for name in names) and "Encrypted DNS" in offered, offered)
    as_before("after the install all of theirs is as it was")
    page = router.sh("ubus -t 20 call milkui.adguardhome status 2>&1", seconds=40)
    check("the page sees that AdGuard Home is theirs", opt or '"theirs"' in page and '"running": true' in page, page[:900])
    print("   " + page[:700].replace("\n", "\n   "))
    router.restart()
    as_before("after a restart too")
    out = router.sh(f'sh -c "$(wget -qO- {source.address}/install.sh)" sh replace all </dev/null 2>&1; echo status $?', seconds=400)
    check("the line a second time", "status 0" in out and "not now" not in out, out[-900:])
    as_before("after the second time too")
    router.sh("apk del milkui 2>&1 | tail -n 3", seconds=120)
    as_before("and after LinkUI is removed")


# Pages whose program comes with their Install button, and what stands on it. Turned on as the page does it.
WORKS = ("adguardhome", "content-filtering", "dns", "banip", "sqm", "mwan3", "upnp", "vpn-client", "statistics", "device-control", "clients", "remote-access", "tailscale")


def works(router: Router, folder: Path) -> None:
    """What the extras bring does its work when it is turned on: the page tests of the firmware, with its
    pretend internet, a VPN server there, and two devices at home. It needs the internet."""
    sys.path.insert(0, str(HERE.parent))
    import build  # noqa: PLC0415

    source = Source(folder)
    source.first = False
    out = router.sh(f'sh -c "$(wget -qO- {source.address}/install.sh)" sh replace all </dev/null 2>&1; echo status $?', seconds=900)
    check("LinkUI with everything", "status 0" in out and "not now" not in out and "no room" not in out.lower(), out[-1500:])
    all_off(router, "everything is off")
    # what the pretend internet is made of
    out = router.sh("apk --wait 60 add ip-full kmod-veth curl coreutils-sleep 2>&1 | tail -3; modprobe veth; ip link add t0 type veth peer name t1 && ip link del t0; echo status $?", seconds=200)
    check("the pretend internet can be made", "status 0" in out, out)
    source_folder = ROOT / "milkflint/vm-tests/vm"

    def scripts(names: tuple[str, ...] | list[str] = WORKS) -> None:
        # /tmp is empty after a restart
        router.sh("rm -rf /tmp/vm; mkdir -p /tmp/vm/features")
        for name in ("lib.sh", "network.sh", "run.sh"):
            text = (source_folder / name).read_bytes()
            # everything out there is behind the pretend line wanb. In the machine of the firmware wan has no way
            # out at all; here the extras came over it, so it gives that up now
            router.sh(f"cat >/tmp/vm/{name}", build.rename(text.replace(b"set network.wan.metric='10'", b"set network.wan.metric='10'\n\t\tset network.wan.defaultroute='0'")))
        for name in names:
            text = (source_folder / "features" / f"{name}.sh").read_bytes()
            if name == "remote-access":
                # OpenWrt has no AmneziaWG: the same phone, with plain WireGuard
                text = re.sub(rb"^DISGUISE=.*$", b"DISGUISE=", text, flags=re.M)
                text = re.sub(rb"^.*packets that do not look like.*\n", b"", text, flags=re.M).replace(b"amneziawg", b"wireguard").replace(b" awg ", b" wg ").replace(b"phone awg", b"phone wg")
            if name == "tailscale":
                # Multi-WAN is OpenWrt's here, without the repair that our firmware has in mwan3 itself
                # (110-keep-tailscale-reachable.patch). So LinkUI does not promise these two.
                text, n = re.subn(rb"^.*(?:share its address|finds the way to a peer).*\n", b"", text, flags=re.M)
                assert n == 2, "tailscale.sh changed: look at this again"
            router.sh(f"cat >/tmp/vm/features/{name}.sh", build.rename(text))

    scripts()
    # what the pages of Device Control and Data Usage write when they are used; the firmware has it from its first start
    router.sh("cat >/etc/uci-defaults/91-milkui-device-control", build.rename((ROOT / "package/milkflint/milkflint-ui/files/features/device-control/uci-defaults").read_bytes()))
    router.sh("uci set milkui.datastats.enabled=1; uci commit milkui; /etc/init.d/milkui-data-statistics restart")
    for step, seconds in (("setup", 200), ("on", 400)):
        out = router.sh(f"sh /tmp/vm/run.sh {step} </dev/null 2>&1; echo status $?", seconds=seconds)
        print("   " + out.replace("\n", "\n   "))
        check(f"turned on ({step})", "status 0" in out and "not ok" not in out)
    router.sh("rm -f /etc/uci-defaults/91-milkui-device-control")
    router.restart()
    router.settle()
    for name in WORKS:
        scripts([name])
        out = router.sh("sh /tmp/vm/run.sh check </dev/null 2>&1; echo status $?", seconds=600)
        mine = [line for line in out.splitlines() if re.match(rf"(not )?ok - {re.escape(name)}: ", line)]
        if not check(f"{name} works after a restart ({len(mine)})", bool(mine) and "status 0" in out and not any(line.startswith("not") for line in mine), "\n    ".join(line for line in mine if line.startswith("not")) or "no answer"):
            print("   " + out.replace("\n", "\n   "))


def live(router: Router) -> None:
    """What people get now: the line of the README in REFFIXX/LinkUI, from the internet."""
    readme = urllib.request.urlopen("https://raw.githubusercontent.com/REFFIXX/LinkUI/main/README.md", timeout=30).read().decode()
    line = re.search(r"^sh -c .*install\.sh.*$", readme, re.M)
    if not check("the README has the line to install", line is not None):
        return
    before = router.state()
    out = router.sh(f"{line[0]} sh replace </dev/null 2>&1; echo status $?", seconds=170)
    check("the line installs LinkUI", "status 0" in out, out[-900:])
    start_pages(router, "milkui", "from the internet")
    print("   " + router.sh("apk list -I milkui"))
    check("removed", "status 0" in router.sh("apk del milkui >/dev/null 2>&1; echo status $?"))
    time.sleep(6 * router.slow)
    same("the router is as it was", before, router.state(), False)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("apk", type=Path, help="a package; for install the folder of a source; for live anything")
    parser.add_argument("next", type=Path, nargs="?")
    parser.add_argument("--machine", choices=MACHINES, default="x86")
    parser.add_argument("--part", choices=("guest", "owner", "pages", "wifi", "radios", "ap", "install", "extras", "works", "mine", "opt", "live"), default="guest")
    parser.add_argument("--images", type=Path, default=HERE / "images")
    options = parser.parse_args()
    # stopped from outside: the machine goes too
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))
    fetch(options.machine, options.images)
    with tempfile.TemporaryDirectory(prefix="milkui-vm-") as folder:
        router = Router(options.machine, options.images, Path(folder))
        if options.part in ("works", "mine", "opt") or "LINKUI_SHOW" in os.environ:
            router.grow(400)
        try:
            router.start()
            router.first_setup()
            router.settle()
            if options.part == "install":
                install(router, options.apk, options.images)
            elif options.part == "extras":
                extras(router, options.apk)
            elif options.part in ("mine", "opt"):
                mine(router, options.apk, options.part == "opt")
            elif options.part == "works":
                works(router, options.apk)
                hold = Path(os.environ.get("LINKUI_HOLD", "/nonexistent"))
                if hold.exists():
                    # to look at the router by hand: it goes when this file goes
                    hold.write_text(f"ssh -q -p {router.ssh_port} -i {router.key} -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null root@127.0.0.1\n")
                    while hold.exists():
                        time.sleep(1)
            elif options.part == "live":
                live(router)
            elif options.part in ("pages", "wifi", "radios", "ap"):
                pages(router, options.apk, options.part)
            else:
                guest(router, options.apk, options.next, options.part == "owner")
        finally:
            router.stop()
    print(f"{failed} failed" if failed else "all good")
    sys.exit(bool(failed))


if __name__ == "__main__":
    main()
