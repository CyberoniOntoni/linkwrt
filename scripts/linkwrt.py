#!/usr/bin/env python3
"""The guards of LinkWRT: where the firmware points, and the names of its files.

    linkwrt.py source                        no address of an old repository decides anything
    linkwrt.py boards                        the routers in targets/, as JSON
    linkwrt.py collect BOARD VERSION BIN OUT the images of one build, with the names of a release
    linkwrt.py release TAG DIR               every file of a release is right, then sha256sums.txt
    linkwrt.py tag version|kind|boards TAG   v4.0.0 is every router, v4.0.0-gl-mt6000 is one; any other tag fails
    linkwrt.py --self-test
"""

from __future__ import annotations

import hashlib
import json
import re
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REPO = "REFFIXX/LinkWRT"
# the images of each router: board -> kinds. gl-mt1300 is on hold: 32 MB of flash.
SYSUPGRADE = "squashfs-sysupgrade"
FILES = {
    "gl-be14000": (SYSUPGRADE, "squashfs-factory", "preloader", "initramfs-kernel"),
    "gl-mt6000": (SYSUPGRADE, "squashfs-factory"),
    "gl-be10000": (SYSUPGRADE,),
    "gl-mt3000": (SYSUPGRADE,),
    "gl-mt3600be": (SYSUPGRADE,),
    "gl-mt2500": (SYSUPGRADE, "squashfs-factory"),
    "gl-mt2500-airoha": (SYSUPGRADE,),
}
VERSION = re.compile(r"[0-9]+\.[0-9]+\.[0-9]+(-beta[0-9]+)?")
NAME = re.compile(rf"linkwrt-({VERSION.pattern})-({'|'.join(sorted(FILES, key=len, reverse=True))})-([a-z-]+)\.bin")
OLD = re.compile(r"(?:REFFIXX|reffixx)(?:/|%2F|\.github\.io/)(?:Milk|Glinet)\w*", re.I)
# what runs on a router, and what builds and publishes it
LIVE = ("targets", "package/milkflint/milkflint-ui", "milkflint/ui/src", ".github", "scripts", "milkflint/router-tests", "milkflint/vm-tests")
# these name the old repositories on purpose
SPARED = {"scripts/linkwrt.py", "scripts/hooks/pre-push", "milkflint/vm-tests/upgrade-from.txt"}


def old_addresses(texts: dict[str, str]) -> list[str]:
    return [f"{name}:{n}: {m[0]}" for name, text in texts.items() if name not in SPARED for n, line in enumerate(text.splitlines(), 1) for m in OLD.finditer(line)]


def own_updater(releases: str, users: dict[str, str]) -> list[str]:
    """The upgrade page and the watch service look for a new version, and only here."""
    out = []
    if re.findall(r"^export const PROJECT = '([^']+)';$", releases, re.M) != [REPO] or releases.count("api.github.com") != 1:
        out.append(f"the updater (features/upgrade/bin/releases.uc) must look at {REPO}")
    return out + [f"{name} must ask releases.uc where the releases are" for name, text in users.items() if "releases.RELEASES" not in text or "api.github.com" in text]


def source(root: Path = ROOT) -> list[str]:
    texts = {}
    for top in LIVE:
        for f in (root / top).rglob("*"):
            if f.is_file() and not f.is_symlink() and not {"node_modules", "dist", "__pycache__"} & set(f.parts):
                texts[str(f.relative_to(root))] = f.read_text(errors="replace")
    files = root / "package/milkflint/milkflint-ui/files/features"
    return old_addresses(texts) + own_updater((files / "upgrade/bin/releases.uc").read_text(), {n: (files / n).read_text() for n in ("upgrade/rpcd.uc", "watch/bin/watch")})


def boards(root: Path = ROOT) -> dict[str, list[str]]:
    """target folder -> the boards that its build makes"""
    out = {}
    for file in sorted((root / "targets").glob("*/router.json")):
        out[file.parent.name] = [d.replace("glinet_", "", 1) for d in json.loads(file.read_text())["devices"]]
    return out


def file_problems(names: set[str], version: str, wanted: list[str]) -> list[str]:
    """Exactly the images of these boards, and nothing else."""
    right = {f"linkwrt-{version}-{board}-{kind}.bin" for board in wanted for kind in FILES.get(board, ())}
    out = [f"{board} is not a router of LinkWRT" for board in wanted if board not in FILES]
    out += [f"{name} is missing" for name in sorted(right - names)]
    return out + [f"{name} may not be in a release" for name in sorted(names) if name not in right or not NAME.fullmatch(name)]


def collect(target: str, version: str, bins: Path, out: Path) -> list[str]:
    out.mkdir(parents=True, exist_ok=True)
    wanted = boards()[target]
    for board in wanted:
        for kind in FILES.get(board, ()):
            found = [f for f in bins.glob("*.bin") if f.name.endswith(f"-glinet_{board}-{kind}.bin")]
            if len(found) != 1:
                return [f"{len(found)} files for {board}, {kind}: {[f.name for f in found]}"]
            shutil.copyfile(found[0], out / f"linkwrt-{version}-{board}-{kind}.bin")
    return file_problems({f.name for f in out.iterdir()}, version, wanted)


def release(tag: str, out: Path) -> list[str]:
    parts = tag_parts(tag)
    if parts is None:
        return [f"{tag} is not a tag of a release"]
    version, _, targets = parts
    files = {f.name for f in out.iterdir()}
    problems = file_problems(files, version, [b for t in targets for b in boards()[t]])
    if not problems:
        sums = [f"{hashlib.sha256((out / name).read_bytes()).hexdigest()}  {name}\n" for name in sorted(files)]
        (out / "sha256sums.txt").write_text("".join(sums))
    return problems


def tag_parts(tag: str) -> tuple[str, str, list[str]] | None:
    """v4.0.0 is all routers, v4.0.0-gl-mt6000 is one folder in targets/: version, release or beta, folders."""
    every = list(boards())
    m = re.fullmatch(rf"v({VERSION.pattern})(?:-({'|'.join(every)}))?", tag)
    return None if m is None else (m[1], "beta" if m[2] else "release", [m[3]] if m[3] else every)


def self_test() -> int:
    v, b = "4.0.0", "linkwrt-4.0.0-gl-mt2500"
    brume = {f"{b}-squashfs-sysupgrade.bin", f"{b}-squashfs-factory.bin", f"{b}-airoha-squashfs-sysupgrade.bin"}
    both = ["gl-mt2500", "gl-mt2500-airoha"]
    good = f"export const PROJECT = '{REPO}';\n`https://api.github.com/repos/`\n", {"a": "releases.RELEASES"}
    first = next(iter(boards()))
    cases = {
        "a whole set": not file_problems(brume, v, both),
        "a beta": not file_problems({n.replace(v, "4.0.0-beta1") for n in brume}, "4.0.0-beta1", both),
        "a missing board": len(file_problems(brume, v, [*both, "gl-mt3000"])) == 1,
        "an old name": len(file_problems(brume | {"milkflint4-3.2.13-gl-be14000.bin"}, v, both)) == 1,
        "another version": len(file_problems(brume, "4.0.1", both)) == 6,
        "a router on hold": len(file_problems(set(), v, ["gl-mt1300"])) == 1,
        "no sums of one build": len(file_problems(brume | {"sha256sums.txt"}, v, both)) == 1,
        "tags": [tag_parts(t) and tag_parts(t)[1:] for t in ("v4.0.0", "v4.0.0-beta1", f"v4.0.0-{first}", "v4.0", "4.0.0", "v4.0.0-rc1", "v4.0.0-gl-mt1300", "v4.0.0\n")]
        == [("release", list(boards())), ("beta", list(boards())), ("release", [first]), None, None, None, None, None],
        "old address": len(old_addresses({"a": "https://github.com/REFFIXX/MilkFlint4/releases\nREFFIXX/LinkWRT\napi.github.com/repos/reffixx/milkui"})) == 2,
        "own updater": not own_updater(*good),
        "old updater": len(own_updater(good[0].replace(REPO, "REFFIXX/MilkFlint4"), {"a": ""})) == 2,
        "updater with two": len(own_updater(good[0] * 2, good[1])) == 1,
    }
    with tempfile.TemporaryDirectory() as tmp:
        for name in (f"linkwrt-{v}-{b2}-{k}.bin" for list in boards().values() for b2 in list for k in FILES[b2]):
            (Path(tmp) / name).write_text(name)
        cases["a release"] = not release("v" + v, Path(tmp)) and (Path(tmp) / "sha256sums.txt").is_file()
        cases["not twice"] = release("v" + v, Path(tmp)) == ["sha256sums.txt may not be in a release"]
    bad = [name for name, ok in cases.items() if not ok]
    print(f"linkwrt: self-test {'failed: ' + ', '.join(bad) if bad else 'ok'}")
    return bool(bad)


def main(args: list[str]) -> int:
    match args:
        case ["--self-test"]:
            return self_test()
        case ["source"]:
            problems = source()
        case ["boards"]:
            print(json.dumps(list(boards())))
            return 0
        case ["collect", target, version, bins, out]:
            problems = collect(target, version, Path(bins), Path(out))
        case ["release", tag, out]:
            problems = release(tag, Path(out))
        case ["tag", what, tag]:
            parts = tag_parts(tag)
            problems = [] if parts else [f"{tag} is not vX.Y.Z, vX.Y.Z-betaN, or one of them with -gl-<router>"]
            if parts:
                print({"version": parts[0], "kind": parts[1], "boards": json.dumps(parts[2])}[what])
        case _:
            print(__doc__, file=sys.stderr)
            return 2
    for p in problems:
        print(f"::error::{p}", file=sys.stderr)
    return bool(problems)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
