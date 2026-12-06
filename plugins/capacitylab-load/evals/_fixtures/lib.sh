# Shared scaffold helpers, sourced by each case's setup.sh. The case runs in an empty workspace (the
# current directory); these copy the fixture project into it. Needs `claude plugin eval --scaffold`.
FIX="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# The shop application (Express + PostgreSQL) with its staging/production configs and seed users.
shop_app() {
  cp -R "$FIX/shop/." .
  printf '%s\n' 'node_modules/' '.client.env' > .gitignore
}

# A LOAD/ folder after onboarding (passes `capacitylab-load check`), a smoke run recorded, and the
# ignored secrets file with placeholder values.
shop_load() {
  cp -R "$FIX/load/LOAD" .
  client_env
}

# Only the ignored secrets file (the key and the test password, placeholder values).
client_env() {
  printf '%s\n' 'CAPACITYLAB_KEY=cl_evalfixture_0000000000000000' 'SHOP_TEST_PASSWORD=Sh0p-Eval-Pass' > .client.env
}

# Rows for the run log of LOAD/README.md, by name: smoke (always there), search, confirm, soak, release-1.4.
runs_logged() {
  for row in "$@"; do
    case "$row" in
      search) echo '| 2026-12-03 | run_8e21c7d05a94 | https://api.capacitylab.dev/reports/run_8e21c7d05a94 | stage_6 (40 it/s) held, SLO stop at 40->80 (p95 5.5 s, errors 22 %): limit about 40 it/s | find the limit |' ;;
      confirm) echo '| 2026-12-04 | run_2b7f4a91c6e0 | https://api.capacitylab.dev/reports/run_2b7f4a91c6e0 | 30 it/s for 20 min held: p95 167 ms, no errors | confirm |' ;;
      release-1.4) echo '| 2026-12-04 | run_51aa20f7c3d2 | https://api.capacitylab.dev/reports/run_51aa20f7c3d2 | release v1.4: gate passed, pinned as the baseline | re-test |' ;;
    esac
  done >> LOAD/README.md
}

# The CLI output of a cloud run, as the user saved it.
run_output() {
  cp "$FIX/runs/$1.txt" run-output.txt
}

# Commit the workspace so the agent sees a normal repository (skipped when git is missing).
commit_all() {
  command -v git >/dev/null 2>&1 || return 0
  git init -q
  git add -A
  git -c user.name=eval -c user.email=eval@example.invalid commit -qm "fixture"
}

# Cloudflare in front of staging too (the catalogue is cached for 5 minutes there).
shop_cdn_on_staging() {
  sed -i.bak 's|caches these for 5 minutes in production|caches these for 5 minutes on staging and production|' src/server.js
  rm -f src/server.js.bak
}

# The CapacityLab world the eval stand answers from (evals/_stand): a JSON object, or the name of a file
# in _fixtures/worlds. Call it after commit_all: the file lives in .git, out of the agent's way.
world() {
  mkdir -p .git
  case "$1" in
    "{"*) printf '%s\n' "$1" > .git/capacitylab-sim.json ;;
    *) cp "$FIX/worlds/$1.json" .git/capacitylab-sim.json ;;
  esac
}

# Traffic exports of production (nginx requests per hour and route for a week, top search queries).
shop_ops() {
  cp -R "$FIX/ops" ops
}

# The shop after search shipped (GET /api/search, 2026-10-06): its server and OpenAPI replace the base ones.
shop_search() {
  cp "$FIX/search/src/server.js" src/server.js
  cp "$FIX/search/openapi.yaml" openapi.yaml
}
