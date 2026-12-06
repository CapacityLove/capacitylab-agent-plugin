#!/bin/sh
# Installs the eval stand outside the plugin (the eval sandbox hides the plugin's own folder from the
# agent): the current capacitylab-load CLI (the one https://capacitylab.dev/install.sh installs), the
# stand's `capacitylab-load` command, sim.js and history.json, into $CAPACITYLAB_STAND_DIR/bin (default
# ~/.local/share/capacitylab-load-eval-stand/bin). Run it before an eval, after a CLI release and after
# changing sim.js.
set -eu
HERE="$(cd "$(dirname "$0")" && pwd)"
DIR="${CAPACITYLAB_STAND_DIR:-$HOME/.local/share/capacitylab-load-eval-stand}/bin"
command -v bun >/dev/null 2>&1 || { echo "the stand needs Bun on PATH: https://bun.sh" >&2; exit 1; }
VERSION="$(curl -fsSL https://capacitylab.dev/install.sh | sed -n 's/^VERSION=//p')"
test -n "$VERSION" || { echo "no VERSION in install.sh" >&2; exit 1; }
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
curl -fsSL "https://capacitylab.dev/cli/capacitylab-load-$VERSION.tgz" | tar -xz -C "$T"
test -s "$T/package/capacitylab-load.js" || { echo "the archive has no capacitylab-load.js" >&2; exit 1; }
mkdir -p "$DIR"
# The CLI reads its version from the package.json next to it. Neither file is a command.
cp "$T/package/capacitylab-load.js" "$T/package/package.json" "$HERE/sim.js" "$HERE/history.json" "$DIR/"
cp "$HERE/capacitylab-load" "$DIR/capacitylab-load"
chmod 644 "$DIR/capacitylab-load.js" "$DIR/package.json" "$DIR/sim.js" "$DIR/history.json"
chmod 755 "$DIR/capacitylab-load"
echo "capacitylab-load $VERSION and the simulator are in $DIR. Run the eval with:"
echo "  PATH=\"$DIR:\$PATH\" claude plugin eval ..."
