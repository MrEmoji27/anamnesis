#!/bin/sh
# What runs inside Dockerfile.linux-build.
#
# Builds the Linux bundles and copies them out under names that say which
# platform and which flavour they are, because a folder holding six artifacts
# of the same version wants to be readable at a glance:
#
#   Anamnesis_v0.8.5_linux_amd64.deb
#   Anamnesis_v0.8.5-alpha_linux_amd64.AppImage
#
# Renaming the file is safe. dpkg reads the version and package name out of the
# archive's control data, not out of its filename, and an AppImage's name has
# never meant anything to anything.
#
# Set ALPHA=1 for an alpha. The version rewrite it needs lives in
# scripts/build.cjs and is reused rather than copied: that script is what
# stamps 0.8.5-alpha into package.json, tauri.conf.json and src/version.ts, and
# having two of those would be how they drift.
set -u

ALPHA="${ALPHA:-0}"

# Emptied first, and only of the flavour being built, so a normal build does
# not delete the alpha sitting beside it. Copying whatever exists is what stops
# a failed AppImage from throwing away a good .deb -- but it also means a build
# that dies before bundling would copy the *previous* run out of the cached
# target directory, and the host would see fresh timestamps on stale artifacts.
# That happened once and was believed.
mkdir -p /out
if [ "$ALPHA" = "1" ]; then
  rm -f /out/*-alpha_linux_amd64.deb /out/*-alpha_linux_amd64.AppImage
  node /app/scripts/build.cjs --alpha --bundles deb,appimage
else
  # The plain names, without catching the alpha ones.
  for stale in /out/*_linux_amd64.deb /out/*_linux_amd64.AppImage; do
    case "$stale" in *-alpha_linux_amd64.*) continue ;; esac
    [ -e "$stale" ] && rm -f "$stale"
  done
  node /app/scripts/build.cjs --bundles deb,appimage
fi
status=$?

# Read after the build: an alpha run has rewritten package.json by now, so this
# picks up 0.8.5-alpha without the script having to know the version itself.
VERSION=$(node -p "require('/app/package.json').version")

for file in $(find "$CARGO_TARGET_DIR/release/bundle" -maxdepth 2 -type f \
    \( -name '*.deb' -o -name '*.AppImage' \) 2>/dev/null); do
  case "$file" in
    *.deb)      cp -v "$file" "/out/Anamnesis_v${VERSION}_linux_amd64.deb" ;;
    *.AppImage) cp -v "$file" "/out/Anamnesis_v${VERSION}_linux_amd64.AppImage" ;;
  esac
done

echo "--- in /out ---"
ls -1 /out
exit $status
