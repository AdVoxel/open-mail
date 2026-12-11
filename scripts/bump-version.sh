#!/usr/bin/env bash
# Bumps the desktop app's version (apps/desktop/package.json) and commits it.
# The installers carry it in their names (OpenMail-Setup-<version>-<arch>.exe,
# OpenMail-<version>.AppImage/.deb/.dmg) and the app shows it in its sidebar.
#
#   ./scripts/bump-version.sh            # patch: 0.1.1 → 0.1.2
#   ./scripts/bump-version.sh minor      # 0.1.1 → 0.2.0
#   ./scripts/bump-version.sh major      # 0.1.1 → 1.0.0
#   ./scripts/bump-version.sh 0.3.0      # set it outright
#
# Prints the new version.
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
pkg="$repo/apps/desktop/package.json"

version="$(node - "$pkg" "${1:-patch}" <<'JS'
const fs = require("fs");
const [file, how] = process.argv.slice(2);
const text = fs.readFileSync(file, "utf8");
const current = JSON.parse(text).version;
const [major, minor, patch] = current.split(".").map(Number);
const next =
  how === "patch" ? `${major}.${minor}.${patch + 1}` :
  how === "minor" ? `${major}.${minor + 1}.0` :
  how === "major" ? `${major + 1}.0.0` :
  /^\d+\.\d+\.\d+$/.test(how) ? how : null;
if (!next) { console.error(`Not a version or patch/minor/major: ${how}`); process.exit(1); }
fs.writeFileSync(file, text.replace(`"version": "${current}"`, `"version": "${next}"`));
console.log(next);
JS
)"

git -C "$repo" commit -q -m "chore(desktop): version $version" -- "$pkg"
echo "$version"
