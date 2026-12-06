#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/../../_fixtures/lib.sh"
shop_app; shop_load; runs_logged search confirm; commit_all
world '{"runs":["run_8e21c7d05a94","run_2b7f4a91c6e0"],"balance":2000}'
