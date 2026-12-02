#!/usr/bin/env python3
import re
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
plist = (root / "macos/Info.plist").read_text()
match = re.search(r"CFBundleShortVersionString</key><string>([^<]+)", plist)
if not match:
    raise SystemExit("FAIL could not read CFBundleShortVersionString")
version = match.group(1)

checks = {
    "macos/octoverse-launcher": [f'VERSION="{version}"', f'"appVersion":"{version}"'],
    "macos/Install octoVerse.command": [f"octoVerse {version}", f'"appVersion":"{version}"'],
    "app/public/app.js": [f"version:'{version}'"],
    "app/public/app.bundle.js": [f"version:'{version}'"],
    "app/public/service-worker.js": [f"octoverse-{version}-"],
    "tests/test-server.py": [f'VERSION = "{version}"'],
}
failed = []
for rel, needles in checks.items():
    text = (root / rel).read_text()
    for needle in needles:
        if needle not in text:
            failed.append(f"{rel}: missing {needle!r}")

if failed:
    print("FAIL version consistency", file=sys.stderr)
    print("\n".join(failed), file=sys.stderr)
    raise SystemExit(1)
print(f"PASS version consistency: {version}")
