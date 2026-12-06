#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/../../_fixtures/lib.sh"
shop_app; shop_load; commit_all
world '{"target":{"capacity":{"staging.shop.example":420}}}'
