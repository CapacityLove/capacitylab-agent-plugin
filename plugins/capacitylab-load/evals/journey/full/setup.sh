#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/../../_fixtures/lib.sh"
shop_app; shop_search; shop_ops; client_env; commit_all
world '{"noHistory":true,"balance":2000}'
