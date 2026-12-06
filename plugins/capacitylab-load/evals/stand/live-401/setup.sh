#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/../../_fixtures/lib.sh"
shop_app; shop_load
# The bug: login answers {token}, the scenario reads /accessToken, so the cart gets "Bearer ".
sed -i.bak 's|outputs: {token: "\$response.body#/token"}|outputs: {token: "$response.body#/accessToken"}|' LOAD/shop.arazzo.yaml
# Nothing has run yet.
sed -i.bak '/run_0b12e7d4/d' LOAD/README.md
rm -f LOAD/*.bak
commit_all
world '{"noHistory":true}'
