#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/../../_fixtures/lib.sh"
shop_app; shop_load; runs_logged search; commit_all
world '{"runs":["run_8e21c7d05a94"]}'
