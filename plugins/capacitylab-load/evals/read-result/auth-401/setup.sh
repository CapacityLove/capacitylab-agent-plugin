#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/../../_fixtures/lib.sh"
shop_app; shop_load; commit_all
# The bug behind the 401s: login answers {token}, the scenario reads /accessToken, so the cart gets "Bearer ".
sed -i.bak 's|outputs: {token: "\$response.body#/token"}|outputs: {token: "$response.body#/accessToken"}|' LOAD/shop.arazzo.yaml && rm LOAD/shop.arazzo.yaml.bak
git -c user.name=eval -c user.email=eval@example.invalid commit -qam "LOAD: read the access token" 2>/dev/null || true
run_output auth-401
