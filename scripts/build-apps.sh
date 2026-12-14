#!/usr/bin/env bash
# Builds the installable apps.
#
#   ./scripts/build-apps.sh windows          # or: npm run build:apps -- windows
#   ./scripts/build-apps.sh linux mac        # several at once
#   ./scripts/build-apps.sh all              # windows, linux, mac (on a Mac) and android
#
# Targets:
#   windows   OpenMail-Setup-<version>-<arch>.exe (installer) → apps/desktop/release/
#   linux     OpenMail-<version>.AppImage and .deb (x64)      → apps/desktop/release/
#   mac       OpenMail-<version>-arm64.dmg; only on a Mac     → apps/desktop/release/
#   android   APK, built in the cloud by Expo (EAS)           → download link printed at the end
#
# Settings from the environment:
#   ARCH            desktop CPU: x64 (default) or arm64
#   ANDROID_PROFILE preview (APK to install directly, default) or production (Play Store bundle)
#   BUMP            desktop version bump before building: patch (default), minor, major,
#                   a version such as 0.3.0, or none. Committed; see scripts/bump-version.sh
#
# Needs, per target:
#   windows on Linux/WSL: wine (apt install wine). On an ARM machine nsis is fetched
#                         into ~/.local/nsis automatically (the bundled makensis is x86 only).
#   android:              an Expo account; run `npx eas-cli login` once. The first build
#                         asks to create the Expo project and an Android signing key.
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
desktop="$repo/apps/desktop"
arch="${ARCH:-x64}"

usage() { sed -n '2,24p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }

targets=()
for arg in "$@"; do
  case "$arg" in
    win|windows) targets+=(windows) ;;
    linux) targets+=(linux) ;;
    mac|macos|darwin) targets+=(mac) ;;
    android) targets+=(android) ;;
    all)
      targets+=(windows linux android)
      [ "$(uname -s)" = Darwin ] && targets+=(mac)
      ;;
    -h|--help) usage ;;
    *) echo "Unknown target: $arg" >&2; usage 1 ;;
  esac
done
[ ${#targets[@]} -gt 0 ] || usage 1

has() { [[ " ${targets[*]} " == *" $1 "* ]]; }
step() { printf '\n\033[1m▶ %s\033[0m\n' "$*"; }

# Check every target's requirements before spending minutes building.
if has mac && [ "$(uname -s)" != Darwin ]; then
  echo "A Mac app (.dmg) can only be built on a Mac." >&2; exit 1
fi
win_extra=()
if has windows && [ "$(uname -s)" = Linux ]; then
  command -v wine >/dev/null || { echo "Building for Windows on Linux needs wine: sudo apt install wine" >&2; exit 1; }
  # On ARM the makensis bundled with electron-builder is x86 only and can't run.
  # Use a native one instead: the system's (apt install nsis), or else Ubuntu's
  # nsis packages unpacked into ~/.local/nsis (no sudo needed).
  if [ "$(uname -m)" != x86_64 ]; then
    nsis="$HOME/.local/nsis"
    if command -v makensis >/dev/null; then
      makensis="$(command -v makensis)"
      nsisdir=/usr/share/nsis
    else
      makensis="$nsis/root/usr/bin/makensis"
      nsisdir="$nsis/root/usr/share/nsis"
      if [ ! -x "$makensis" ]; then
        step "Fetching nsis into $nsis"
        rm -rf "$nsis/debs" "$nsis/root" && mkdir -p "$nsis/debs"
        (cd "$nsis/debs" && apt-get download nsis nsis-common) \
          || { echo "Couldn't download nsis; install it instead: sudo apt install nsis" >&2; exit 1; }
        for deb in "$nsis"/debs/*.deb; do dpkg -x "$deb" "$nsis/root"; done
      fi
    fi
    # electron-builder takes a custom nsis as a folder holding makensis and elevate.exe.
    # makensis must run with the stubs of its own NSIS version: the installer it writes
    # with another version's stubs crashes on launch without a word.
    tools="$nsis/electron-builder"
    mkdir -p "$tools"
    bundle="$(cd "$desktop" && node -e 'require("app-builder-lib/out/toolsets/windows").getNsisElevatePath().then((p) => console.log(require("path").dirname(p)))')"
    cp "$bundle/elevate.exe" "$tools/elevate.exe"
    printf '#!/bin/sh\nNSISDIR="%s" exec "%s" "$@"\n' "$nsisdir" "$makensis" > "$tools/makensis"
    chmod +x "$tools/makensis"
    export ELECTRON_BUILDER_NSIS_DIR="$tools"
    # Its newer language files lack a few of electron-builder's strings (they fall back
    # to English), which electron-builder would otherwise treat as an error.
    win_extra+=(-c.nsis.warningsAsErrors=false)
    # electron-builder gets the uninstaller by running the x86 installer under wine,
    # which ARM wine can't do. This stand-in wine reads it out of the installer instead;
    # anything else goes to the real wine.
    wine="$tools/wine"
    mkdir -p "$wine/bin" "$wine/lib" "$wine/wine-home"
    cat > "$wine/bin/wine" <<WINE
#!/bin/sh
case "\$1" in
  */OpenMail-Setup-*.exe)
    exec node "$repo/scripts/nsis-uninstaller.cjs" "\$1" "\$(echo "\$1" | sed 's/exe\$/__uninstaller.exe/')" ;;
esac
unset WINEPREFIX LD_LIBRARY_PATH
exec "$(command -v wine)" "\$@"
WINE
    chmod +x "$wine/bin/wine"
    export ELECTRON_BUILDER_WINE_TOOLSET_DIR="$wine"
  fi
fi

built=()

# The desktop apps share one build of the UI and the Electron code.
if has windows || has linux || has mac; then
  # Every build gets a new version, so installers and the app's sidebar tell builds apart.
  if [ "${BUMP:-patch}" != none ]; then
    step "Bumping the desktop version (${BUMP:-patch})"
    echo "Version $(bash "$repo/scripts/bump-version.sh" "${BUMP:-patch}")"
  fi
  step "Building the desktop app (UI + Electron)"
  (cd "$repo" && npm run build --workspace @mail-app/desktop)

  # Only this build's installers are left in release/: the older ones go first.
  step "Removing older installers from release/"
  rm -f "$desktop"/release/*.dmg "$desktop"/release/*.exe "$desktop"/release/*.dmg.blockmap "$desktop"/release/*.exe.blockmap

  builder() { (cd "$desktop" && npx electron-builder "$@"); }
  if has windows; then
    step "Packaging for Windows ($arch)"
    builder --win nsis "--$arch" ${win_extra[@]+"${win_extra[@]}"}
    built+=("Windows: $(ls -t "$desktop"/release/*.exe | head -1)")
  fi
  if has linux; then
    step "Packaging for Linux ($arch)"
    builder --linux AppImage deb "--$arch"
    built+=("Linux:   $(ls -t "$desktop"/release/*.AppImage | head -1)")
    built+=("Linux:   $(ls -t "$desktop"/release/*.deb | head -1)")
  fi
  if has mac; then
    step "Packaging for macOS (arm64)"
    builder --mac dmg --arm64
    built+=("macOS:   $(ls -t "$desktop"/release/*.dmg | head -1)")
  fi
fi

if has android; then
  profile="${ANDROID_PROFILE:-preview}"
  step "Building for Android in the cloud (EAS, profile $profile)"
  (cd "$repo/apps/mobile" && npx --yes eas-cli@latest build --platform android --profile "$profile" --wait)
  built+=("Android: download link above (also at https://expo.dev under Builds)")
fi

step "Done"
printf '  %s\n' "${built[@]}"
