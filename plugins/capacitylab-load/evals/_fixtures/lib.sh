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
  printf '%s\n' 'CAPACITYLAB_KEY=cl_evalfixture_0000000000000000' 'SHOP_TEST_PASSWORD=Sh0p-Eval-Pass' > .client.env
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
