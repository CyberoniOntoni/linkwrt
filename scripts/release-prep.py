#!/usr/bin/env python3
"""Check (or set) the version. It is the same for every router, and is in the diffconfig of each,
in the release notes, and in the README. A beta (4.0.0-beta1) uses the notes of its release.

Usage:
  python3 scripts/release-prep.py --check
  python3 scripts/release-prep.py --self-test
  python3 scripts/release-prep.py --bump 3.0.1
"""

from __future__ import annotations

import argparse
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# the router that is built: a folder in targets/
BOARD = os.environ.get("LINKWRT_BOARD", "gl-be14000")
DIFFCONFIG = ROOT / "targets" / BOARD / "diffconfig"
README = ROOT / "README.md"
DOCS = ROOT / "docs"

REQUIRED_ROUTER_CHECKS = [
    "A wired device and a phone both show online.",
    "The WAN link is up.",
    "Settings from the previous version are still there.",
]


VERSION = re.compile(r"\d+\.\d+\.\d+(-beta\d+)?")


def read_version(text: str) -> str | None:
    m = re.search(r'^CONFIG_VERSION_NUMBER="([^"]+)"', text, re.M)
    return m.group(1) if m else None


def go_together(versions: set[str | None]) -> bool:
    """All routers have one version. A new router can be a beta of that same release."""
    if not all(v and VERSION.fullmatch(v) for v in versions):
        return False
    return len({v.split("-")[0] for v in versions}) == 1 and len({v for v in versions if "-" in v}) <= 1


def check_repo(root: Path = ROOT) -> list[str]:
    errors: list[str] = []
    diff = (root / "targets" / BOARD / "diffconfig").read_text()
    ver = read_version(diff)
    if not ver:
        errors.append(f"targets/{BOARD}/diffconfig has no CONFIG_VERSION_NUMBER")
        return errors
    if not VERSION.fullmatch(ver):
        errors.append(f"CONFIG_VERSION_NUMBER={ver!r} is not X.Y.Z or X.Y.Z-betaN")
    versions = {f.parent.name: read_version(f.read_text()) for f in sorted((root / "targets").glob("*/diffconfig"))}
    if not go_together(set(versions.values())):
        errors.append("the routers have different versions: " + ", ".join(f"{b} {v}" for b, v in versions.items()))
    ver = ver.split("-")[0]

    notes = root / "docs" / f"RELEASE-{ver}.md"
    if not notes.is_file():
        errors.append(f"Missing release notes: docs/RELEASE-{ver}.md")
    else:
        body = notes.read_text()
        for line in REQUIRED_ROUTER_CHECKS:
            if line not in body:
                errors.append(f"docs/RELEASE-{ver}.md missing required check: {line}")

    readme = (root / "README.md").read_text()
    if f"LinkWRT {ver}" not in readme:
        errors.append(f"README.md does not mention 'LinkWRT {ver}'")
    if f"RELEASE-{ver}.md" not in readme:
        errors.append(f"README.md does not link to RELEASE-{ver}.md")
    return errors


def self_test() -> int:
    assert read_version('CONFIG_VERSION_NUMBER="3.0.0"\n') == "3.0.0"
    assert read_version("# empty\n") is None
    assert VERSION.fullmatch("4.0.0") and VERSION.fullmatch("4.0.0-beta12")
    assert not any(VERSION.fullmatch(v) for v in ("4.0", "4.0.0-rc1", "4.0.0-beta", "v4.0.0", "4.0.0\n"))
    assert go_together({"4.0.4"}) and go_together({"4.0.4-beta1"}) and go_together({"4.0.4", "4.0.4-beta2"})
    for wrong in ("4.0.3", "4.0.3-beta1", "4.0.4-rc1", "4.0.40-beta1", "4.0.4-beta2\n", None):
        assert not go_together({"4.0.4", wrong}), wrong
    assert not go_together({"4.0.4", "4.0.4-beta1", "4.0.4-beta2"})
    print("release-prep: self-test ok")
    return 0


def bump_version(new_ver: str) -> int:
    if not VERSION.fullmatch(new_ver):
        print(f"error: invalid semver {new_ver!r}", file=sys.stderr)
        return 1
    diff_text = DIFFCONFIG.read_text()
    old_ver = read_version(diff_text)
    if not old_ver:
        print("error: no CONFIG_VERSION_NUMBER found", file=sys.stderr)
        return 1
    for file in (ROOT / "targets").glob("*/diffconfig"):
        file.write_text(re.sub(r'^CONFIG_VERSION_NUMBER="[^"]+"', f'CONFIG_VERSION_NUMBER="{new_ver}"', file.read_text(), flags=re.M))
    new_ver = new_ver.split("-")[0]
    notes = DOCS / f"RELEASE-{new_ver}.md"
    if not notes.exists():
        notes.write_text(
            f"# LinkWRT {new_ver}\n\n"
            "- TODO: summarize changes\n\n"
            f"Coming from 2.0.0 through {old_ver}, keep your settings.\n\n"
            "## On the router\n\n"
            "- A wired device and a phone both show online.\n"
            "- The WAN link is up.\n"
            "- Settings from the previous version are still there.\n"
        )
    print(f"Bumped {old_ver} -> {new_ver}. Update docs/RELEASE-{new_ver}.md and README.md, then run --check.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser()
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--check", action="store_true")
    group.add_argument("--self-test", action="store_true")
    group.add_argument("--bump", metavar="X.Y.Z")
    args = parser.parse_args()

    if args.self_test:
        return self_test()
    if args.bump:
        return bump_version(args.bump)
    errs = check_repo()
    if errs:
        print(f"release-prep: {len(errs)} problem(s)")
        for e in errs:
            print(f"  {e}")
        return 1
    print("release-prep: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
