#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/../../_fixtures/lib.sh"
shop_app; shop_cdn_on_staging; shop_load; commit_all
world '{"hosts":{"staging.shop.example":{"proven":true,"cdn":"cloudflare"}}}'
