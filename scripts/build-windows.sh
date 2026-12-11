#!/usr/bin/env bash
# Builds the Windows installer (OpenMail-Setup-<version>-<arch>.exe).
#
#   npm run build:win                 # for this machine's CPU (on WSL, the PC's own)
#   ARCH=x64 npm run build:win        # or pick one: x64, arm64
#
# Works on Linux/WSL. Needs wine (sudo apt install wine); nsis is set up
# automatically when missing. The installer lands in
# apps/desktop/release/; on WSL its Windows path is printed so you can open it.
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
case "$(uname -m)" in aarch64|arm64) default_arch=arm64 ;; *) default_arch=x64 ;; esac
export ARCH="${ARCH:-$default_arch}"
bash "$repo/scripts/build-apps.sh" windows

installer="$(ls -t "$repo"/apps/desktop/release/*.exe | head -1)"
if command -v wslpath >/dev/null; then
  printf '\nOpen from Windows:\n  %s\n' "$(wslpath -w "$installer")"
fi
