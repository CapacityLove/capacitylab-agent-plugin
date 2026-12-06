#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/../../_fixtures/lib.sh"
shop_app; shop_load
# The shop serves its static files with express.static, which skips dot-paths.
mkdir -p public && echo 'User-agent: *' > public/robots.txt
sed -i.bak 's|^app.use(express.json());|app.use(express.json());\napp.use(express.static("public"));|' src/server.js && rm -f src/server.js.bak
commit_all
world '{"hosts":{}}'
