"""Compares nlbwmon's table with what the client did and with the wire.

judge.py <table> <what the client did> <bytes on the wire> <share> <title>
share: the least percentage of names that must be right, "any" when some may
be missing, "none" for no names at all. No name may be there too often.
judge.py --self-test
"""
import collections, json, os, subprocess, sys, tempfile


def self_test():
    """Tables that must pass or fail, judged as run.sh's are."""
    want = {"YouTube": 5, "Steam": 5, "": 1}
    cases = [
        ("right", {"YouTube": 5, "Steam": 5, "HTTPS": 1}, "95", 0),
        ("one connection without a name", {"YouTube": 5, "Steam": 4, "HTTPS": 2}, "90", 0),
        ("too few names", {"YouTube": 5, "Steam": 1, "HTTPS": 5}, "95", 1),
        ("too many of a name", {"YouTube": 50, "Steam": 5, "HTTPS": 1}, "95", 1),
        ("a name nobody used", {"YouTube": 5, "Steam": 5, "HTTPS": 1, "Telegram": 7}, "95", 1),
        ("a name for another", {"YouTube": 6, "Steam": 5}, "95", 1),
        ("names, but none wanted", {"YouTube": 1, "HTTPS": 10}, "none", 1),
        ("no names, none wanted", {"HTTPS": 11}, "none", 0),
        ("some names, any will do", {"YouTube": 2, "HTTPS": 9}, "any", 0),
        ("any will do, but not a wrong one", {"YouTube": 2, "HTTPS": 8, "Telegram": 1}, "any", 1),
    ]
    columns, good = ["mac", "layer7", "conns", "rx_bytes", "tx_bytes"], True
    with tempfile.TemporaryDirectory() as folder:
        table, result = os.path.join(folder, "table"), os.path.join(folder, "result")
        with open(result, "w") as file:
            json.dump({"want": want, "bad": []}, file)
        for title, names, share, code in cases:
            with open(table, "w") as file:
                json.dump({"columns": columns, "data": [["m", a, n, 100, 0] for a, n in names.items()]}, file)
            got = subprocess.run([sys.executable, "-I", __file__, table, result, str(100 * len(names)), share, title],
                                 capture_output=True, text=True)
            if got.returncode != code:
                good = False
                print(f"judge.py: '{title}' should {'fail' if code else 'pass'}:\n{got.stdout}{got.stderr}")
    print("judge.py: self-test", "passed" if good else "FAILED")
    return not good


if sys.argv[1:] == ["--self-test"]:
    sys.exit(self_test())

usage, result, wire, share, title = json.load(open(sys.argv[1])), json.load(open(sys.argv[2])), int(sys.argv[3]), sys.argv[4], sys.argv[5]
col = {n: i for i, n in enumerate(usage["columns"])}
conns, size = collections.Counter(), 0
PORTS = {"HTTPS", "QUIC", "other", "HTTP", "DNS"}
macs = set()
for r in usage["data"]:
    name = r[col["layer7"]] or "other"
    conns["" if name in PORTS else name] += r[col["conns"]]
    size += r[col["rx_bytes"]] + r[col["tx_bytes"]]
    macs.add(r[col["mac"]])
want = collections.Counter(result["want"])
named = sum(want.values()) - want[""]
right = sum(min(conns[a], n) for a, n in want.items() if a)
extra = {a: (n, want[a]) for a, n in conns.items() if a and n > want[a]}
wrong = {a: (conns[a], want[a]) for a in set(conns) | set(want) if conns[a] != want[a]}
good = True
if result["bad"]:
    good = False
    print("  failed connections:", len(result["bad"]), result["bad"][:3])
if abs(size - wire) > wire * 0.01:
    good = False
if share == "none" and sum(n for a, n in conns.items() if a):
    good = False
if share.isdigit() and right * 100 < int(share) * named:
    good = False
if extra:
    good = False
    print("  too many, expected:", extra)
print("PASS" if good else "FAIL", f"{title}: {sum(want.values())} connections, {len(result['bad'])} failed;",
      f"named {right} of {named}; counted {size} of {wire} bytes ({100 * size / wire:.2f}%); devices {len(macs)}")
if wrong:
    print("  counted, expected:", dict(list(wrong.items())[:14]))
sys.exit(not good)
