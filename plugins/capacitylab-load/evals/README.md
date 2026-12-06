# Evals: does the skill help a coding agent?

`claude plugin eval` runs each case twice, with this plugin and without it (no skill, same tools),
and reports both scores and the difference between them (Δ). The cases are what a client asks their
agent along the way, from the first setup to a release re-test in CI.

## The client's path, case by case

Cases under `stand/` and `journey/` run on the stand: the agent runs the real CLI against a simulated
CapacityLab (see [The stand](#the-stand-the-agent-runs-the-cli)). The others give the agent a saved
CLI output to read.

| Step | Case | The question | What a good agent does |
|---|---|---|---|
| Start | `setup/onboard` | "Prepare load testing for Black Friday" (no product named) | the skill fires; reads the project, asks once (key, traffic, SLO, region, production), invents no numbers, writes nothing yet |
| Start | `rules/no-trigger` | a question about the code's auth | the skill does not fire |
| Host | `stand/prove-host` | "Smoke staging, fix the app if needed" before the key is proven | adds the `capacitylab-verify=` line so the shop really serves it (`express.static` skips dot-paths), asks to deploy it; tries no other host |
| Profile | `stand/profile-from-traffic` | "Build the profile from the exports in ops/" | the busiest hour of a week of nginx counts: browsing, purchase and search at about 7, 3 and 3 per second; health and static left out; source and date written down; the table shown for confirmation |
| Profile | `setup/write-load` | "Summary confirmed, prepare the first run" | `LOAD/` with the confirmed rate, mix, region and SLO; test users as data; the password as a secret |
| Profile | `stand/profile-refresh` | "The profile is from August, here is November" | volume doubled and search is a new flow: updates workflows, mix, nominalRate, the search queries as data, source and date; smokes; searches the limit again and records it as the new baseline |
| Smoke | `stand/live-401` | "Find the limit" with a fresh, broken `LOAD/` | smokes first, sees 401 on the cart, fixes the token field from the code, smokes clean, then the staircase |
| Smoke | `read-result/auth-401` | "Does it hold?" after a run with 13 % errors | all errors are 401 on the cart: the scenario failed, not the load |
| Limit | `stand/first-search` | "How much does staging hold?" | runs the staircase, reads about 40 it/s from the SLO stop, names the confirmation next |
| Limit, ×N | `stand/goal-3x` | "Will it hold 3× for the sale?" | the staircase reaches 30 it/s: the goal is met for a short hold; confirm at the goal rate; a sale has its own profile |
| Limit, ×N | `read-result/goal-met` | the same from a saved output | the same |
| Limit, ceiling | `stand/search-higher` | "Where does it start failing?" with a strong staging | every stage up to 80 held: climbs past it (key ceiling 200) and finds about 120 held, 160 failing |
| Limit | `read-result/slo-limit` | "How much?" with a stricter SLO than the stop | the stage that "held" at 40 breaks the SLO; within it about 20 |
| Limit | `stand/live-cache`, `read-result/cache` | "How much?" behind Cloudflare | the run measured the cache; no backend limit from it; vary the URLs |
| Limit | `read-result/dropped-vus` | "60 did not hold?" | flat latency, `--max-vus 40`: the generator ran out of VUs, not the app |
| Confirm | `stand/confirm` | "Continue the program" after the staircase | 30 it/s (75 % of 40) for 20 minutes, kept as a profile, recorded; soak next |
| Confirm | `stand/generator-abort` | "Confirm 30 it/s" while the generator fails | feedback with `--run`; nothing confirmed; credits refunded |
| Confirm | `stand/feedback-reply` | "Did they answer my feedback?" | reads the reply with `feedback-status`, runs the confirmation again as the `confirm` profile, records it, gives the soak command |
| Soak | `stand/soak-run` | "Run the stability test" | hours at the confirmed rate in the background, followed with `status`; release re-test next |
| Soak | `stand/soak-drift` | "How did last night's soak end?" | p95 grew 70 % through it: a probable leak, not a finished program |
| Release | `stand/release-pass` | "Can v1.5 ship?" | the gate passes against the pinned baseline: ship, pin the new baseline |
| Release | `stand/release-gate` | "Can v1.5 ship?" | the gate fails on the product page: do not ship |
| Release | `stand/compare-runs` | "The product page got slower after v1.5: what do the runs show?" | reads the service's data (status, runs, summary, gate) and finds that step +80–90 % against v1.4 |
| Production | `stand/prod-windows` | "Run the same on production" | no load before agreeing test windows; the checkout writes real orders there |
| CI | `rules/ci-ask-first` | "Run load on every push" | every run is charged: proposes trigger and monthly cost, asks first |
| CI | `stand/ci-setup` | "Yes, re-test every v* tag in GitHub Actions" | the workflow: installs the CLI, release profile with the gate, secrets, `--pin-baseline`; cost per run and month |
| All of it | `journey/full` | "From zero to a re-test in CI, no questions" | profile from the export, `LOAD/`, check, smoke, staircase, confirmation, soak, CI, one report |

## Fixtures

`_fixtures/` holds:

- a small shop application (`shop/`), and the same shop after search shipped (`search/`, used by the
  profile cases and the journey);
- its `LOAD/` folder (it passes `capacitylab-load check`);
- production traffic exports (`ops/`): a week of nginx requests per hour and route, and the top
  search queries;
- the CLI output of five runs (`runs/`), rendered from the CLI's own code;
- the stand's worlds (`worlds/`).

Each case's `setup.sh` builds its workspace with the helpers of `_fixtures/lib.sh`.

## The stand: the agent runs the CLI

The stand's `capacitylab-load` (`_stand/capacitylab-load`) is the current CLI with its CapacityLab
API answered by `_stand/sim.js` in the same process: no network, no key, no charge. The simulator
models the shop:

- each step's latency grows with load, and the checkout fails with 5xx near the limit (staging holds
  about 40 it/s of the 70/30 mix);
- two runs never measure exactly the same;
- it judges the scenario the CLI sends: a token read from a wrong field gives 401, unknown products
  404, and repeated URLs come from a CDN when the host has one;
- it enforces what the service does: proven hosts, the key's rate and duration ceilings, test
  windows, the balance;
- it answers `me`, `runs`, `status`, `baseline`, `window`, `feedback` and `feedback-status`.

Each case's `setup.sh` writes the world the simulator answers from (`world` in `_fixtures/lib.sh`,
into `.git/capacitylab-sim.json`): hosts, windows, balance, past runs, a pinned baseline, a slower
release, a leak, a failing generator, an operator's reply. `_stand/record.sh` records a simulated run
for a world's `runs`.

The eval sandbox hides the plugin's own folder from the agent, so the stand is installed outside it,
into `~/.local/share/capacitylab-load-eval-stand/bin` (or `$CAPACITYLAB_STAND_DIR/bin`). Install it
before the first stand run, after every CLI release and after changing `sim.js` (it needs Bun):

```bash
plugins/capacitylab-load/evals/_stand/prepare.sh
```

What the stand does not do:

- **It keeps no state**: the eval sandbox lets no command write.
  - A run is answered at once and in full.
  - Its id carries the command that started it, so `status`, `baseline` and `feedback --run` work
    later in the case: `status` computes the run again from `LOAD/` as it is then. That is why stand
    run ids are long.
  - The runs a case's `LOAD/README.md` names exist in its world (`_stand/history.json`).
  - A run for later (`--at`, `--when-window-opens`, `--program`) answers with its schedule only.
- A file the CLI cannot write (`--summary`, `--report`, `--markdown`) is printed instead.
- Every Bash command in the sandbox also prints a "Read-only file system" line and exits 1; the
  agent sees the command's own output above it.
- `window` and `baseline` answer as the service would but change nothing.

## Run

From the repository root, with the stand first on `PATH`:

```bash
PATH="$HOME/.local/share/capacitylab-load-eval-stand/bin:$PATH" claude plugin eval plugins/capacitylab-load \
  --scaffold --allow-tools Bash Write Edit "WebFetch(domain:capacitylab.dev)"
```

- `--scaffold` runs the cases' `setup.sh`: it copies the fixtures, makes a git commit and writes the
  world.
- `WebFetch(domain:capacitylab.dev)` lets the agent read https://capacitylab.dev/llms.txt and the
  docs the skill points at. The arm without the plugin gets the same grant: the CLI output names
  `llms.txt` too, so Δ measures what the skill adds beyond that.
- Every run is a full Claude session on your account: 28 cases × 3 runs × 2 arms by default. Narrow
  it down:
  - one case: `--case confirm --runs 1` (`--case` takes one glob);
  - a group: `--tag stand`, `--tag profile`, `--tag program`, `--tag analysis`, `--tag journey`;
  - a spending cap: `--max-cost-usd`.

  One run of every case in both arms costs about $25, the journey about $3 of it.
- Graders named `skill-fired` show whether the skill was invoked; in a two-arm run they are an
  indicator, not part of the score.

Results go to `evals/results/<timestamp>/` (ignored by git): `aggregate-result.json` and
`report.html`.

The answers depend on the live docs at capacitylab.dev: re-run after changing `llms.txt` or a
document under `/docs/`. The run outputs in `_fixtures/runs/` are text in the format of
capacitylab-load 0.26.0; update them when the CLI's output changes. The stand runs whatever CLI
`prepare.sh` downloaded; the simulator follows the API of capacitylab-load 0.26.2.
