#!/usr/bin/env bash
# Packs out/stage (node packaging/stage.mjs) as a Debian package: out/jarvis-studio-<version>-linux-x64.deb.
set -euo pipefail
cd "$(dirname "$0")/../.."
VERSION="$(node -p "require('./package.json').version")"
ROOT=out/deb
rm -rf "$ROOT"
mkdir -p "$ROOT/DEBIAN" "$ROOT/opt" "$ROOT/usr/bin" "$ROOT/usr/share/applications" "$ROOT/usr/share/icons/hicolor/256x256/apps"
cp -a out/stage "$ROOT/opt/jarvis-studio"
cp out/stage/jarvis-studio.png "$ROOT/usr/share/icons/hicolor/256x256/apps/"
cp packaging/linux/*.desktop "$ROOT/usr/share/applications/"
cat > "$ROOT/usr/bin/jarvis-studio" <<'END'
#!/bin/sh
exec /opt/jarvis-studio/runtime/node /opt/jarvis-studio/launcher.mjs "$@"
END
chmod -R u=rwX,go=rX "$ROOT"
chmod 755 "$ROOT/usr/bin/jarvis-studio" "$ROOT/opt/jarvis-studio/runtime/node"
cat > "$ROOT/DEBIAN/control" <<END
Package: jarvis-studio
Version: $VERSION
Section: graphics
Priority: optional
Architecture: amd64
Maintainer: Bi7Wis3 <Bi7Wis3@users.noreply.github.com>
Homepage: https://github.com/Bi7Wis3/Jarvis_Studio
Installed-Size: $(du -sk "$ROOT" | cut -f1)
Depends: libc6 (>= 2.28), libstdc++6, fonts-dejavu-core, fonts-liberation | fonts-liberation2, xdg-utils
Recommends: python3, python3-venv
Description: Local parametric CAD with an AI assistant
 Jarvis Studio is a single-user parametric CAD program that runs on your own
 computer and shows its window in your web browser.
END
dpkg-deb --build --root-owner-group "$ROOT" "out/jarvis-studio-$VERSION-linux-x64.deb"
