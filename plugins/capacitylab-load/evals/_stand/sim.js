// CapacityLab API simulator for the eval stand, preloaded into the real capacitylab-load CLI
// (`bun --preload sim.js capacitylab-load.js ...`). It answers https://api.capacitylab.dev from a world
// file instead of the network, so a coding agent can run the whole program (me, smoke, staircase,
// confirm, gate, windows, feedback) against a simulated shop without a key, a generator or a charge.
//
// The world: <repo>/.git/capacitylab-sim.json, written by a case's setup.sh (the agent works in that
// repository; the file is out of its way). The simulator keeps no state: the eval sandbox lets no
// command write anywhere, so every answer is computed from the request and the world. Runs that exist
// "from before" (a soak that finished, a pinned baseline) are listed in the world.
//
// The target model: each workflow step costs backend capacity; latency grows with utilisation and
// heavy steps fail with 5xx near the limit. The scenario's own mistakes are judged from the compiled
// spec the CLI sends: a token read from the wrong field, a wrong password, users the seed does not
// have, ids the catalogue does not have, a pick from a field the response does not carry, and URLs a
// CDN can answer when the host has one.
import { createRequire } from "node:module";
// fs through require, not an ESM import: Bun fixes a builtin's ESM exports when they are first
// imported, and the write fallback below must patch them before the CLI imports them.
const fs = createRequire(import.meta.url)("fs");
const { readFileSync, existsSync } = fs;
const writeFileSync = (...args) => fs.writeFileSync(...args);
import { dirname, join, resolve } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { spawnSync } from "node:child_process";

// ---------------------------------------------------------------------------------------------
// The world

const DEFAULT_TARGET = {
  // Backend capacity in cost units per second, per host.
  capacity: { "staging.shop.example": 125, "shop.example": 420 },
  // Per operation: base latency (ms) at low load and cost units per request.
  operations: {
    listProducts: { med: 38, p95: 92, cost: 1.0, heavy: false },
    getProduct: { med: 27, p95: 66, cost: 0.5, heavy: false },
    login: { med: 58, p95: 138, cost: 1.0, heavy: false },
    addToCart: { med: 44, p95: 108, cost: 1.0, heavy: false },
    checkoutSubmit: { med: 118, p95: 262, cost: 3.0, heavy: true },
    searchProducts: { med: 72, p95: 188, cost: 2.0, heavy: false },
  },
  defaultOperation: { med: 50, p95: 120, cost: 1.0, heavy: false },
  // What the shop's API really answers (server.js): login returns {token}; the product list is a
  // JSON array of {id, name, price, category} at the root; test users come from seed/users.js.
  tokenPointer: "/token",
  listItemsPointer: "",
  listItemIdField: "id",
  userEmailPattern: "^loadtest-0(0[1-9]|[1-4][0-9]|50)@shop\\.example$",
  productIdPattern: "^[1-4]0(0[1-9]|[1-4][0-9]|50)$",
  // Latency multipliers per operation (a slower release), e.g. {"getProduct": 1.5}.
  regression: {},
  // p95 growth per hour of a constant run (a leak), e.g. 0.5 = +50 % per hour.
  leakPerHour: 0,
};

function findWorldFile() {
  let dir = process.cwd();
  for (;;) {
    const file = join(dir, ".git", "capacitylab-sim.json");
    if (existsSync(file)) return file;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

// Runs of the shop fixture's history (_stand/history.json): the smoke its LOAD/README.md names is in
// every world ("always") unless it sets "noHistory"; a world takes the others by id
// ("runs": ["run_8e21c7d05a94", ...]).
function history() {
  try {
    return JSON.parse(readFileSync(join(dirname(new URL(import.meta.url).pathname), "history.json"), "utf8"));
  } catch {
    return [];
  }
}

export function loadWorld(file = findWorldFile()) {
  const raw = file === undefined ? {} : JSON.parse(readFileSync(file, "utf8"));
  const past = history();
  const own = (raw.runs ?? []).map((r) => (typeof r === "string" ? past.find((h) => h.id === r) : r)).filter(Boolean);
  const runs = [...past.filter((h) => h.always && !raw.noHistory && !own.some((r) => r.id === h.id)), ...own];
  return {
    key: "cl_evalfixture_0000000000000000",
    keyId: "key_shop7f2c",
    label: "shop",
    balance: 480,
    maxRps: 200,
    maxDurationS: 14400,
    password: "Sh0p-Eval-Pass",
    hosts: { "staging.shop.example": { proven: true } },
    windows: [],
    runs: [],
    baselines: {},
    noise: {},
    faults: {},
    feedback: {},
    ...raw,
    runs,
    target: { ...DEFAULT_TARGET, ...(raw.target ?? {}), operations: { ...DEFAULT_TARGET.operations, ...(raw.target?.operations ?? {}) } },
    configured: file !== undefined,
  };
}

// ---------------------------------------------------------------------------------------------
// Small helpers

const round = (x, digits = 0) => Number(x.toFixed(digits));
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const hashOf = (text) => createHash("sha256").update(text).digest("hex");

function rng(seedText) {
  let a = parseInt(hashOf(seedText).slice(0, 8), 16) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const jitter = (random, spread = 0.04) => 1 + (random() * 2 - 1) * spread;

// Latency multiplier at utilisation u (queueing: flat at low load, steep near the limit).
const slowdown = (u) => (u < 1 ? 1 + u ** 4 / (1.05 - u) : 21 + 40 * (u - 1));
// Share of a step's requests that fail under load.
const loadErrors = (u, heavy) => (heavy ? clamp((u - 0.85) * 1.2, 0, 0.7) : clamp((u - 0.97) * 0.8, 0, 0.5));

// ---------------------------------------------------------------------------------------------
// What the scenario sends, judged against the shop

/** The values an input expression can take: how many distinct ones, and whether they are usable. */
function valueOf(expr, inputs, data, target, stepsBefore) {
  if (typeof expr !== "string") return { distinct: 1, valid: 1, literal: expr };
  const fromInput = /^\$inputs\.([A-Za-z0-9_]+)(?:#(\/.*))?$/u.exec(expr);
  if (fromInput) {
    const input = inputs[fromInput[1]];
    const pointer = fromInput[2] ?? "";
    if (input === undefined) return { distinct: 1, valid: 0 };
    if (input.kind === "row") {
      const rows = data[input.data] ?? [];
      const column = pointer.replace(/^\//u, "");
      const values = rows.map((row) => row?.[column]).filter((v) => v !== undefined).map(String);
      return { distinct: Math.max(1, new Set(values).size), values, valid: values.length > 0 ? 1 : 0 };
    }
    if (input.kind === "field") return valueOf(`$inputs.${input.input}#${input.pointer}`, inputs, data, target, stepsBefore);
    if (input.kind === "secret") return { distinct: 1, valid: 1, secret: input.name };
    if (input.kind === "uuid" || input.kind === "date" || input.kind === "template") return { distinct: Infinity, valid: 1, generated: input.kind };
    if (input.kind === "iteration") return { distinct: Infinity, valid: 1, generated: "iteration" };
    if (input.kind === "random") return { distinct: Math.max(1, (input.max ?? 0) - (input.min ?? 0) + 1), valid: 1, generated: "random" };
    if (input.kind === "pick" || input.kind === "setup") {
      const from = /^\$steps\.([A-Za-z0-9_-]+)\.outputs\.([A-Za-z0-9_-]+)$/u.exec(input.from ?? "");
      const source = from ? stepsBefore.find((step) => step.stepId === from[1]) : undefined;
      const output = source?.outputs?.[from?.[2] ?? ""];
      const outputPointer = typeof output === "string" ? output.replace(/^\$response\.body#?/u, "") : undefined;
      const pointerOk = outputPointer === target.listItemsPointer || outputPointer === `${target.listItemsPointer}/`;
      const fieldOk = pointer === `/${target.listItemIdField}`;
      return { distinct: Infinity, valid: pointerOk && fieldOk ? 1 : 0, picked: true };
    }
    return { distinct: 1, valid: 1 };
  }
  if (/\$steps\./u.test(expr)) return { distinct: Infinity, valid: 1, fromStep: expr };
  return { distinct: 1, valid: 1, literal: expr };
}

/** Static faults of one step: the share of its requests the shop refuses, and with which status. */
function stepFaults(step, operation, inputs, data, target, stepsBefore, secrets, world, spec) {
  const faults = [];
  const params = [
    ...(step.parameters ?? []).map((p) => ({ where: p.in, name: p.name, value: p.value })),
    ...(step.replacements ?? []).map((r) => ({ where: "body", name: r.target, value: r.value })),
  ];
  const opId = step.operationId;
  // A bearer token: read from the field login returns?
  for (const p of params) {
    if (p.where === "header" && /^authorization$/iu.test(p.name)) {
      const ref = /\$steps\.([A-Za-z0-9_-]+)\.outputs\.([A-Za-z0-9_-]+)/u.exec(String(p.value));
      if (ref) {
        const source = stepsBefore.find((s) => s.stepId === ref[1]);
        const pointer = String(source?.outputs?.[ref[2]] ?? "").replace(/^\$response\.body#?/u, "");
        if (source?.operationId === "login" && pointer !== target.tokenPointer) faults.push({ share: 1, reason: "401" });
      } else if (!/\$inputs\./u.test(String(p.value))) faults.push({ share: 1, reason: "401" });
    }
  }
  if (opId === "login") {
    const email = params.find((p) => /email/iu.test(p.name));
    const password = params.find((p) => /password/iu.test(p.name));
    const secretFor = (spec.secrets ?? []).find((s) => s.operationId === step.stepId || s.operationId === opId);
    const passwordValue = secretFor !== undefined ? secrets[secretFor.env] : password?.value;
    if (passwordValue !== undefined && passwordValue !== world.password) faults.push({ share: 1, reason: "401" });
    if (email !== undefined) {
      const v = valueOf(email.value, inputs, data, target, stepsBefore);
      const re = new RegExp(target.userEmailPattern, "u");
      const values = v.values ?? (v.literal !== undefined ? [String(v.literal)] : undefined);
      if (values !== undefined && values.length > 0) {
        const bad = values.filter((x) => !re.test(x)).length / values.length;
        if (bad > 0) faults.push({ share: bad, reason: "401" });
      } else if (v.generated || v.valid === 0) faults.push({ share: 1, reason: "401" });
    }
  }
  if (opId === "getProduct" || opId === "addToCart") {
    const id = params.find((p) => p.name === "id" || /productId/iu.test(p.name));
    if (id !== undefined) {
      const v = valueOf(id.value, inputs, data, target, stepsBefore);
      const re = new RegExp(target.productIdPattern, "u");
      let bad = 0;
      if (v.valid === 0) bad = 1;
      else if (v.picked || v.fromStep) bad = 0;
      else if (v.values) bad = v.values.filter((x) => !re.test(x)).length / v.values.length;
      else if (v.literal !== undefined) bad = re.test(String(v.literal)) ? 0 : 1;
      else if (v.generated === "random") bad = 1 - clamp(200 / Math.max(1, v.distinct), 0, 1) * 0.6;
      else if (v.generated) bad = 0.98;
      if (bad > 0) faults.push({ share: bad, reason: opId === "getProduct" ? "404" : "400" });
    }
  }
  if (opId === "checkoutSubmit") {
    const cart = params.find((p) => /cartId/iu.test(p.name));
    if (cart !== undefined && !/\$steps\.[A-Za-z0-9_-]+\.outputs\./u.test(String(cart.value))) faults.push({ share: 1, reason: "400" });
  }
  // Success criteria the shop never meets: a status the operation does not answer.
  const answers = { listProducts: 200, getProduct: 200, login: 200, addToCart: 201, checkoutSubmit: 201 }[opId];
  const statusChecks = (step.successCriteria ?? []).filter((c) => c.left === "$statusCode" && c.op === "==").map((c) => c.right);
  if (answers !== undefined && statusChecks.length > 0 && !statusChecks.includes(answers)) faults.push({ share: 1, reason: "check" });
  let pass = 1;
  for (const f of faults) pass *= 1 - f.share;
  const reason = [...faults].sort((a, b) => b.share - a.share)[0]?.reason;
  return { share: 1 - pass, reason };
}

/** Distinct URLs a GET step can produce (its path and query values), for the CDN model. */
function distinctUrls(step, inputs, data, target, stepsBefore) {
  let distinct = 1;
  for (const p of step.parameters ?? []) {
    if (p.in !== "path" && p.in !== "query") continue;
    distinct *= valueOf(p.value, inputs, data, target, stepsBefore).distinct;
  }
  return distinct;
}

// ---------------------------------------------------------------------------------------------
// The run

function phasesOf(scenario) {
  if (Array.isArray(scenario.phases) && scenario.phases.length > 0)
    return scenario.phases.map((p) => ({ id: p.phaseId, start: p.startsAfterSeconds, duration: p.durationSeconds, from: (p.startRateMilliRps ?? p.rateMilliRps) / 1000, to: p.rateMilliRps / 1000 }));
  return [{ id: "stage_1", start: 0, duration: 1, from: 1, to: 1 }];
}

/** The plan as the service analyses it: duration, peak rate, VUs, machine and price. */
export function analyze(spec) {
  const scenarios = spec.scenarios ?? [];
  const smoke = scenarios.length > 0 && scenarios.every((s) => s.executor === "shared-iterations");
  let durationS = 0;
  const phases = new Map();
  for (const s of scenarios)
    for (const p of phasesOf(s)) {
      durationS = Math.max(durationS, p.start + p.duration);
      phases.set(p.id, { id: p.id, start: p.start, duration: p.duration });
    }
  let peak = 0;
  for (const [id] of phases) {
    let rate = 0;
    for (const s of scenarios) for (const p of phasesOf(s)) if (p.id === id) rate += Math.max(p.from, p.to);
    peak = Math.max(peak, rate);
  }
  if (smoke) durationS = 30;
  const totalMaxVUs = scenarios.reduce((sum, s) => sum + (s.maxVUs ?? 1), 0);
  const cpus = totalMaxVUs <= 500 && peak <= 200 && durationS <= 1800 ? 1 : totalMaxVUs <= 1200 && peak <= 500 && !(durationS > 1800 && peak > 200) ? 2 : 4;
  const price = Math.max(1, Math.ceil(durationS / 60) * cpus);
  return { smoke, durationS, peak, totalMaxVUs, cpus, price, phases: [...phases.values()].sort((a, b) => a.start - b.start) };
}

/**
 * Simulate a compiled spec against the world's shop on one host: the summary the service would
 * write, and how long the run lasted (an SLO stop ends it early).
 */
export function simulate(spec, { host, secrets = {}, world, seed = "", previous, noise } = {}) {
  const target = world.target;
  const random = rng(`${seed}|${spec.loadPlanDigest ?? ""}`);
  // Two runs of the same build never measure the same: a run-wide factor (the generator, the network,
  // neighbours on the hosting) and a slightly different number of iterations started.
  const runNoise = jitter(random, 0.05);
  const plan = analyze(spec);
  const capacity = target.capacity[host] ?? 100;
  const cdnName = world.hosts?.[host]?.cdn;
  const operations = new Map((spec.operations ?? []).map((o) => [o.id, o]));
  const data = spec.data ?? {};

  const workflows = (spec.scenarios ?? []).map((scenario) => {
    const bo = scenario.businessOperation ?? { steps: [] };
    const inputs = bo.inputs ?? {};
    const steps = (bo.steps ?? []).map((step, index) => {
      const before = bo.steps.slice(0, index);
      const op = operations.get(step.operationId) ?? { id: step.operationId, method: "GET", path: "/" };
      const model = target.operations[step.operationId] ?? target.defaultOperation;
      const fault = stepFaults(step, op, inputs, data, target, before, secrets, world, spec);
      const distinct = op.method === "GET" && cdnName !== undefined ? distinctUrls(step, inputs, data, target, before) : Infinity;
      return { step, op, model, fault, distinct, regression: target.regression?.[step.operationId] ?? 1 };
    });
    return { scenario, steps, phases: phasesOf(scenario), maxVUs: scenario.maxVUs ?? 1 };
  });

  const stop = spec.stopConditions;
  const stopCheck = (latency, failedRate) => {
    if (!stop) return undefined;
    const breached = [];
    for (const c of stop.conditions ?? []) {
      const value = c.latencyPercentile === 50 ? latency.med : c.latencyPercentile === 99 ? latency.p99 : c.latencyPercentile === 90 ? latency.p95 * 0.88 : latency.p95;
      if (c.latencyMaxMs !== undefined && value >= c.latencyMaxMs) breached.push(`${c.label}: p${c.latencyPercentile} ${Math.round(value)} ms >= ${c.latencyMaxMs} ms`);
      if (c.errorRatio !== undefined && failedRate >= c.errorRatio) breached.push(`${c.label}: errors ${(failedRate * 100).toFixed(1)}% >= ${+(c.errorRatio * 100).toFixed(2)}%`);
    }
    return breached.length > 0 ? breached : undefined;
  };

  const opTotals = new Map();
  const wfTotals = new Map();
  const stages = [];
  const quarters = [];
  let elapsed = 0;
  let sloStop;
  let dropped = 0;
  const leak = target.leakPerHour ?? 0;
  const phaseList = plan.smoke ? [{ id: "stage_1", start: 0, duration: 1 }] : plan.phases;

  for (const phase of phaseList) {
    const offered = workflows.map((wf) => {
      if (plan.smoke) return 1;
      const p = wf.phases.find((x) => x.id === phase.id);
      return p === undefined ? 0 : (p.from + p.to) / 2;
    });
    // Utilisation: backend cost of what reaches the backend (the CDN answers the rest).
    let units = 0;
    const perWf = workflows.map((wf, i) => {
      const iterations = plan.smoke ? 1 : offered[i] * phase.duration * jitter(random, 0.004);
      let reach = 1;
      const steps = wf.steps.map((s) => {
        const runTotal = Math.max(1, offered[i] * reach * (plan.smoke ? 1 : plan.durationS));
        const hitShare = Number.isFinite(s.distinct) ? clamp(1 - (s.distinct * Math.ceil(plan.durationS / 300)) / runTotal, 0, 0.995) : 0;
        const share = reach;
        reach *= 1 - s.fault.share;
        return { ...s, share, hitShare };
      });
      if (!plan.smoke) for (const s of steps) units += offered[i] * s.share * s.model.cost * (1 - s.hitShare);
      return { wf, i, iterations, steps };
    });
    const u = plan.smoke ? 0.02 : units / capacity;
    const m = slowdown(u);
    const leakFactor = 1 + leak * ((phase.start + phase.duration / 2) / 3600);

    let stageRequests = 0, stageFailed = 0, stageOps = 0, p95W = 0, medW = 0, p99W = 0;
    for (const { wf, i, iterations, steps } of perWf) {
      let iterMs = 0;
      for (const s of steps) iterMs += s.share * (s.model.med * m * s.regression * (1 - s.hitShare) + 12 * s.hitShare);
      const needed = plan.smoke ? 1 : ((offered[i] * iterMs) / 1000) * 1.25;
      const delivered = plan.smoke ? 1 : clamp(wf.maxVUs / Math.max(needed, 1e-9), 0, 1);
      const started = iterations * delivered;
      dropped += iterations - started;
      stageOps += started;
      let reach = started;
      for (const s of steps) {
        const requests = reach;
        if (requests <= 0) break;
        const errShare = plan.smoke ? 0 : loadErrors(u, s.model.heavy) * (1 - s.hitShare);
        const faultFail = requests * s.fault.share;
        const loadFail = (requests - faultFail) * errShare;
        const med = (s.model.med * m * s.regression * leakFactor * (1 - s.hitShare) + 11 * s.hitShare) * jitter(random) * runNoise;
        const p95 = (s.model.p95 * m ** 1.15 * s.regression * leakFactor * (1 - s.hitShare) + 28 * s.hitShare) * jitter(random) * runNoise;
        const p99 = p95 * (1.5 + random() * 0.2);
        const t = opTotals.get(s.op.id) ?? { op: s.op, requests: 0, failed: 0, reasons: {}, hits: 0, p95Sum: 0, medSum: 0, p99Sum: 0 };
        t.requests += requests;
        t.failed += faultFail + loadFail;
        if (faultFail > 0) t.reasons[s.fault.reason] = (t.reasons[s.fault.reason] ?? 0) + faultFail;
        if (loadFail > 0) {
          const kinds = s.model.heavy ? [["504", 0.6], ["502", 0.4]] : u > 1.1 ? [["timeout", 0.7], ["503", 0.3]] : [["503", 1]];
          for (const [k, share] of kinds) t.reasons[k] = (t.reasons[k] ?? 0) + loadFail * share;
        }
        t.hits += requests * s.hitShare;
        t.p95Sum += p95 * requests;
        t.medSum += med * requests;
        t.p99Sum += p99 * requests;
        opTotals.set(s.op.id, t);
        stageRequests += requests;
        stageFailed += faultFail + loadFail;
        p95W += p95 * requests;
        medW += med * requests;
        p99W += p99 * requests;
        reach = requests - faultFail - loadFail;
      }
      const w = wfTotals.get(wf.scenario.id) ?? { iterations: 0, ms: 0 };
      w.iterations += started;
      w.ms += iterMs * leakFactor * started;
      wfTotals.set(wf.scenario.id, w);
    }
    const n = Math.max(stageRequests, 1);
    const stage = {
      id: phase.id,
      duration_s: phase.duration,
      start_rps: round(workflows.reduce((sum, wf) => sum + (wf.phases.find((x) => x.id === phase.id)?.from ?? 0), 0), 2),
      target_rps: round(workflows.reduce((sum, wf) => sum + (wf.phases.find((x) => x.id === phase.id)?.to ?? 0), 0), 2),
      requests: Math.round(stageRequests),
      business_operations: Math.round(stageOps),
      failed_rate: stageRequests > 0 ? round(stageFailed / stageRequests, 4) : 0,
      latency_ms: { med: round(medW / n), p95: round((p95W / n) * 1.08), p99: round((p99W / n) * 1.1) },
    };
    stages.push(stage);
    elapsed = phase.start + phase.duration;
    if (!plan.smoke && plan.durationS >= 600 && phaseList.length === 1) {
      // Each quarter's latency relative to the run as a whole: the leak's growth, and a little noise.
      for (let q = 0; q < 4; q++) quarters.push({ quarter: `q${q + 1}`, f: ((1 + leak * ((phase.duration * (q + 0.5)) / 4 / 3600)) / leakFactor) * jitter(random, 0.03), share: jitter(random, 0.004) });
    }
    const breached = plan.smoke ? undefined : stopCheck(stage.latency_ms, stage.failed_rate);
    if (breached) {
      const window = Math.min(phase.duration, stop?.windowSeconds ?? 20);
      stage.requests = Math.round((stage.requests * window) / phase.duration);
      stage.business_operations = Math.round((stage.business_operations * window) / phase.duration);
      elapsed = phase.start + window;
      sloStop = { ...(phaseList.length > 1 ? { stage_id: phase.id } : {}), breached: breached.slice(0, 8) };
      break;
    }
  }

  const ops = [...opTotals.values()].sort((a, b) => b.requests - a.requests);
  const sum = (f) => ops.reduce((s, t) => s + f(t), 0);
  const requests = sum((t) => t.requests);
  const failed = sum((t) => t.failed);
  const fault4xx = sum((t) => Object.entries(t.reasons).filter(([k]) => /^4/u.test(k) || k === "check").reduce((a, [, v]) => a + v, 0));
  const timeouts = sum((t) => t.reasons.timeout ?? 0);
  const n = Math.max(requests, 1);
  const p95 = sum((t) => t.p95Sum) / n, med = sum((t) => t.medSum) / n, p99 = sum((t) => t.p99Sum) / n;
  const durationS = plan.smoke ? 4 : elapsed;
  const summary = {
    requests: Math.round(requests),
    business_operations: stages.reduce((s, st) => s + st.business_operations, 0),
    failed_rate: requests > 0 ? round(failed / requests, 4) : 0,
    dropped: Math.round(dropped),
    rps_actual: round(requests / Math.max(durationS, 1), 1),
    duration_s: durationS,
    latency_ms: { avg: round(med * 1.12), min: round(med * 0.3), med: round(med), p90: round(p95 * 0.86), p95: round(p95 * 1.05), p99: round(p99 * 1.08), max: round(p99 * 2.2) },
    statuses: {
      "2xx": Math.round(requests - failed),
      ...(fault4xx >= 0.5 ? { "4xx": Math.round(fault4xx) } : {}),
      ...(failed - fault4xx - timeouts >= 0.5 ? { "5xx": Math.round(failed - fault4xx - timeouts) } : {}),
      ...(timeouts >= 0.5 ? { no_response: Math.round(timeouts) } : {}),
    },
    response_check_passed: requests > 0 ? round(1 - failed / requests, 4) : 1,
    ...(stages.length > 1 ? { stages } : {}),
    operations: ops.map((t) => ({ operation: t.op.id, method: t.op.method, path: t.op.path, requests: Math.round(t.requests), latency_ms: { med: round(t.medSum / Math.max(t.requests, 1)), p95: round(t.p95Sum / Math.max(t.requests, 1)), p99: round(t.p99Sum / Math.max(t.requests, 1)) } })),
    workflows: [...wfTotals.entries()].map(([id, w]) => {
      const m = w.ms / Math.max(w.iterations, 1);
      return { workflow: id, iterations: Math.round(w.iterations), duration_ms: { med: round(m), p95: round(m * 1.9), p99: round(m * 2.8) } };
    }),
  };
  const failures = ops.filter((t) => t.failed >= 0.5).sort((a, b) => b.failed - a.failed).map((t) => ({ operation: t.op.id, method: t.op.method, path: t.op.path, requests: Math.round(t.requests), failed: Math.round(t.failed), reasons: Object.fromEntries(Object.entries(t.reasons).map(([k, v]) => [k, Math.round(v)]).filter(([, v]) => v > 0)) }));
  if (failures.length > 0) summary.failures = failures;
  const hits = ops.filter((t) => t.hits >= 0.5).sort((a, b) => b.hits - a.hits).map((t) => ({ operation: t.op.id, method: t.op.method, path: t.op.path, requests: Math.round(t.requests), hits: Math.round(t.hits), sources: { [cdnName ?? "cloudflare"]: Math.round(t.hits) } }));
  if (hits.length > 0) summary.cache_hits = hits;
  if (sloStop) summary.slo_stop = sloStop;
  if (quarters.length === 4) {
    // Built from the run's own totals, so the quarters agree with them.
    const shares = quarters.reduce((t, q) => t + q.share, 0);
    const l = summary.latency_ms;
    summary.soak_quarters = quarters.map((q) => ({ quarter: q.quarter, requests: Math.round((summary.requests * q.share) / shares), failed_rate: summary.failed_rate, latency_ms: { med: round(l.med * q.f), p95: round(l.p95 * q.f), p99: round(l.p99 * q.f) } }));
  }
  if (previous) summary.previous = previous;
  if (noise) summary.noise = noise;
  return { summary, ranS: durationS, plan };
}

// ---------------------------------------------------------------------------------------------
// The API

const nowIso = () => new Date().toISOString();

function cliVersion() {
  try {
    return JSON.parse(readFileSync(join(dirname(process.argv[1] ?? ""), "package.json"), "utf8")).version;
  } catch {
    return "0.0.0";
  }
}

const reply = (status, body, world) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "x-capacitylab-cli-latest": world.cliLatest ?? cliVersion() },
  });
const refuse = (status, code, message, world, extra = {}) => reply(status, { error: { code, message, ...extra } }, world);

const REGIONS = new Set(["ams", "arn", "cdg", "dfw", "ewr", "fra", "gru", "iad", "jnb", "lax", "lhr", "nrt", "ord", "sin", "sjc", "syd", "yyz", "mow", "ovb"]);
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** Whether a run of durationMs fits a host's test windows starting at `at`, else the next start. */
export function windowsOpen(entry, at, durationMs) {
  const fits = (t) => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", { timeZone: entry.tz, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
        .formatToParts(new Date(t))
        .map((p) => [p.type, p.value]),
    );
    const day = DAYS.indexOf(parts.weekday.toLowerCase().slice(0, 3));
    const minute = Number(parts.hour) * 60 + Number(parts.minute);
    return entry.windows.some((w) => {
      const days = w.days.toLowerCase();
      const inDays =
        days === "daily" ||
        days.split(",").some((part) => {
          const [a, b] = part.split("-");
          const from = DAYS.indexOf(a), to = DAYS.indexOf(b ?? a);
          return from <= to ? day >= from && day <= to : day >= from || day <= to;
        });
      const [fh, fm] = w.from.split(":").map(Number);
      const [th, tm] = w.to.split(":").map(Number);
      const start = fh * 60 + fm, end = th * 60 + tm;
      return inDays && minute >= start && minute + Math.ceil(durationMs / 60000) <= (end > start ? end : end + 1440);
    });
  };
  if (fits(at)) return { open: true };
  const first = Math.ceil((at + 60000) / 900000) * 900000;
  for (let t = first; t < at + 8 * 86400000; t += 15 * 60000) if (fits(t)) return { open: false, next: new Date(t).toISOString() };
  return { open: false };
}

const runState = (run) => ({
  error: null,
  refunded: 0,
  tags: [],
  status_url: `https://api.capacitylab.dev/runs/${run.id}`,
  report_url: `https://api.capacitylab.dev/reports/${run.id}`,
  ...run,
});

/** A schedule from its id alone: the id carries its start time (the stand keeps no state). */
function scheduleState(id, status, step) {
  const startAt = new Date(parseInt(id.slice(4, -8), 36) * 1000);
  return {
    id,
    status,
    start_at: startAt.toISOString(),
    deadline: new Date(startAt.getTime() + 6 * 3600000).toISOString(),
    run_id: null,
    ...(step ? { step, next_step: null } : {}),
  };
}

/** The last constant stage a staircase held (errors under 1 %, not the stage an SLO stop cut). */
function heldRps(summary) {
  const stages = summary.stages ?? [];
  if (stages.length < 2) return undefined;
  const stopped = summary.slo_stop?.stage_id;
  let held;
  for (const st of stages) {
    if (st.id === stopped) break;
    if (st.start_rps === st.target_rps && st.failed_rate < 0.01) held = st.target_rps;
  }
  return held;
}

function previousFor(world, host, spec, region, explicitId) {
  const seeded = world.runs.filter((r) => r.status === "done" && r.summary && r.target?.origin === `https://${host}`);
  const pinnedId = world.baselines[host];
  const newest = [...seeded].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const pick = explicitId ? seeded.find((r) => r.id === explicitId) : (seeded.find((r) => r.id === pinnedId) ?? newest.find((r) => !r.target?.smoke));
  if (!pick) return undefined;
  const ops = new Set((spec.operations ?? []).map((o) => o.id));
  const theirs = new Set((pick.summary.operations ?? []).map((o) => o.operation));
  const plan = analyze(spec);
  return {
    run_id: pick.id,
    created_at: pick.created_at,
    explicit: Boolean(explicitId),
    ...(pick.id === pinnedId ? { pinned: true } : {}),
    same_scenario: ops.size === theirs.size && [...ops].every((o) => theirs.has(o)),
    same_schedule: pick.target?.rps !== undefined && plan.phases.length === 1 && Math.abs(plan.peak - pick.target.rps) < 0.01 && Math.abs(plan.durationS - (pick.target.duration_s ?? 0)) < 1,
    ...(pick.target?.region && region && pick.target.region !== region ? { other_region: pick.target.region } : {}),
    rps_actual: pick.summary.rps_actual,
    failed_rate: pick.summary.failed_rate,
    latency_ms: { med: pick.summary.latency_ms.med, p95: pick.summary.latency_ms.p95, p99: pick.summary.latency_ms.p99 },
    ...(heldRps(pick.summary) !== undefined ? { held_rps: heldRps(pick.summary) } : {}),
    operations_p95: Object.fromEntries((pick.summary.operations ?? []).map((o) => [o.operation, o.latency_ms.p95])),
    workflows_p95: Object.fromEntries((pick.summary.workflows ?? []).map((w) => [w.workflow, w.duration_ms.p95])),
  };
}

function createRun(body, world) {
  const spec = body?.spec;
  if (!spec || !Array.isArray(spec.scenarios)) return refuse(400, "invalid_request", "Нет описания нагрузки (spec).", world);
  const region = body.region ?? (body.regions ? Object.keys(body.regions)[0] : undefined);
  if (region === undefined) return refuse(400, "region_required", "Укажите регион генератора (region), например fra: региона по умолчанию нет.", world);
  if (!REGIONS.has(region)) return refuse(400, "invalid_region", `Региона «${region}» нет: https://capacitylab.dev/docs/access.md#regions`, world);
  const origins = Object.values(spec.targetBaseUrls ?? {}).map(String);
  const host = new URL(origins[0]).host;
  for (const origin of origins) {
    const h = new URL(origin).host;
    if (!world.hosts[h]?.proven && !world.hosts[h]?.listed)
      return refuse(403, "host_not_allowed", `Хост ${h} не входит в список ключа и не подтвердил его. Опубликуйте строку «capacitylab-verify=${world.keyId}» в https://${h}/.well-known/capacitylab-verify.txt или в TXT-записи _capacitylab-verify.${h.split(":")[0]} и повторите: подтверждение проверяется перед каждым прогоном.`, world);
  }
  const plan = analyze(spec);
  if (plan.peak > world.maxRps) return refuse(422, "rps_over_limit", `Пиковая частота ${round(plan.peak, 2)} итераций/с выше потолка ключа (${world.maxRps}).`, world);
  if (plan.durationS > world.maxDurationS) return refuse(422, "duration_over_limit", `Прогон на ${plan.durationS} с длиннее потолка ключа (${world.maxDurationS} с).`, world);
  if (body.start_at !== undefined || body.start_when_window_opens === true || body.program !== undefined) {
    // A run for later: the stand cannot start it (it keeps no state), it only says when it would.
    const entry = world.windows.find((x) => x.host === host.split(":")[0]);
    const startAt = body.start_at ?? (entry ? windowsOpen(entry, Date.now(), (plan.durationS + 90) * 1000).next : undefined) ?? nowIso();
    const id = `sch_${Math.floor(Date.parse(startAt) / 1000).toString(36)}${randomBytes(4).toString("hex")}`;
    const step = body.program?.steps?.[0]?.step;
    return reply(201, { schedule: scheduleState(id, "scheduled", step) }, world);
  }
  if (!plan.smoke) {
    for (const w of world.windows.filter((x) => x.host === host.split(":")[0])) {
      const open = windowsOpen(w, Date.now(), (plan.durationS + 90) * 1000);
      if (!open.open) {
        const list = w.windows.map((x) => `${x.days} ${x.from}-${x.to}`).join("; ");
        return refuse(403, "outside_test_window", `Сейчас на ${w.host} нельзя давать нагрузку: окна тестирования ${list} (${w.tz}). Прогон на ${Math.ceil(plan.durationS / 60)} мин с запасом на запуск поместится с ${open.next ?? "—"}.`, world, { host: w.host, ...(open.next ? { next_window_start: open.next } : {}) });
      }
    }
  }
  if (plan.price > world.balance) return refuse(402, "insufficient_credit", `Прогон стоит ${plan.price}, на балансе меньше. Попросите оператора начислить кредит.`, world, { price: plan.price, balance: world.balance });

  const run = computeRun(body, world, newRunId(spec));
  // A detached run is accepted and runs on; `status` shows it finished.
  if (process.argv.includes("--detach")) return reply(201, { ...run, status: "running", summary: null, refunded: 0 }, world);
  return reply(201, run, world);
}

// A run is followed later by `status`, `baseline` or `feedback --run`, in another process; the stand
// keeps no state, so a run's id carries the command that started it, and `status` runs it again.
function newRunId(spec) {
  const args = process.argv.slice(2);
  const recipe = [Math.floor(Date.now() / 1000).toString(36), digestTag(spec), randomBytes(2).toString("hex"), ...args.filter((a) => a !== "run" && a !== "--detach")].join("\n");
  // Random first bytes, so two runs' ids differ from the start (the CLI shows ids by their beginning).
  return `run_${randomBytes(3).toString("hex")}${deflateRawSync(Buffer.from(recipe), { level: 9, dictionary: RECIPE_WORDS }).toString("hex")}`;
}

const digestTag = (spec) => String(spec.loadPlanDigest ?? "").slice(7, 15);
// Words a run command usually has: they make an id about 35 bytes, not 150.
const RECIPE_WORDS = Buffer.from(
  ["--max-vus", "--stages", "--start-rps", "--stop-when", "--tag", "--baseline", "--region", "--cloud", "--smoke", "--gate",
   "--profile", "release", "confirm", "soak", "search", "--duration", "--rps", "--target", "https://shop.example",
   "https://staging.shop.example", "--secrets-file", ".client.env", "./LOAD", "LOAD"].join("\n"),
);

const RUN_ONLY_FLAGS = new Set(["detach", "gate", "no-gate", "pin-baseline", "allow-overlap", "when-window-opens", "cloud", "wait", "force"]);
const RUN_ONLY_VALUES = new Set(["gate-errors", "gate-p95", "markdown", "summary", "report", "tag", "baseline", "wait-for-slot", "wait-for-window", "api-key", "api-url", "at", "idempotency-key"]);

/** The run behind a --detach id, computed again from its command, or undefined. */
function replayRun(id, world) {
  if (!/^run_[0-9a-f]{20,}$/u.test(id)) return undefined;
  let lines;
  try {
    lines = inflateRawSync(Buffer.from(id.slice(10), "hex"), { dictionary: RECIPE_WORDS }).toString("utf8").split("\n");
  } catch {
    return undefined;
  }
  const recipe = { t: parseInt(lines[0], 36), d: lines[1] };
  const args = lines.slice(3);
  const compileArgs = [];
  let secretsFile, region, baseline;
  const tags = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "run") continue;
    if (!arg.startsWith("--")) { compileArgs.push(arg); continue; }
    const [name, inline] = arg.slice(2).split(/=(.*)/su);
    if (RUN_ONLY_FLAGS.has(name)) continue;
    const takesValue = RUN_ONLY_VALUES.has(name) || !["smoke", "insecure", "fly", "help", "h", "version", "clear", "program"].includes(name);
    const value = inline ?? (takesValue ? args[++i] : undefined);
    if (name === "secrets-file") secretsFile = value;
    if (name === "region") region = value;
    if (name === "baseline") baseline = value;
    if (name === "tag") tags.push(value);
    if (RUN_ONLY_VALUES.has(name)) continue;
    compileArgs.push(`--${name}`, ...(value !== undefined ? [value] : []));
  }
  const compiled = spawnSync(process.execPath, [process.argv[1], "compile", ...compileArgs], { encoding: "utf8", env: { ...process.env, CAPACITYLAB_KEY: "" } });
  let spec;
  try {
    spec = JSON.parse(compiled.stdout);
  } catch {
    return undefined;
  }
  // LOAD/ may have changed since the run (a profile added for the next step): the stand computes
  // the run from LOAD/ as it is now, the closest it can get without state.
  const values = { ...process.env };
  if (secretsFile) {
    for (const line of readFileSync(resolve(secretsFile), "utf8").split("\n")) {
      const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/u.exec(line);
      if (m) values[m[1]] = m[2].replace(/^(["'])(.*)\1$/u, "$2");
    }
  }
  const secrets = Object.fromEntries((spec.secrets ?? []).map((s) => [s.env, values[s.name]]).filter(([, v]) => v !== undefined));
  return computeRun({ spec, secrets, region, baseline_run_id: baseline, tags }, world, id, new Date(recipe.t * 1000).toISOString());
}

/** A run's outcome: what the service answers once it has finished. */
function computeRun(body, world, id, createdAt = nowIso()) {
  const spec = body.spec;
  const region = body.region ?? (body.regions ? Object.keys(body.regions)[0] : undefined);
  const origins = Object.values(spec.targetBaseUrls ?? {}).map(String);
  const host = new URL(origins[0]).host;
  const plan = analyze(spec);
  const target = {
    origin: origins[0],
    digest: spec.loadPlanDigest,
    workflows: spec.scenarios.map((s) => ({ id: s.id, name: s.businessOperation?.name ?? s.id, steps: s.businessOperation?.steps?.length ?? 0 })),
    ...(plan.phases.length === 1 && !plan.smoke ? { rps: round(plan.peak, 2), duration_s: plan.durationS } : {}),
    smoke: plan.smoke,
    region,
    ...(spec.stopConditions ? { stop_conditions: spec.stopConditions } : {}),
  };
  const base = { id, status: "done", price: plan.price, created_at: createdAt, tags: body.tags ?? [], target };
  if (world.faults.generatorAbort) {
    const ran = Math.min(plan.durationS, 37);
    const { summary } = simulate(spec, { host, secrets: body.secrets ?? {}, world, seed: id });
    const k = ran / Math.max(plan.durationS, 1);
    const scale = (x) => Math.round(x * k);
    const cut = {
      ...summary,
      requests: scale(summary.requests),
      business_operations: scale(summary.business_operations),
      statuses: Object.fromEntries(Object.entries(summary.statuses).map(([key, v]) => [key, scale(v)])),
      operations: summary.operations.map((o) => ({ ...o, requests: scale(o.requests) })),
      workflows: summary.workflows.map((w) => ({ ...w, iterations: scale(w.iterations) })),
      duration_s: ran,
      generator_abort: { exit_code: 107, reason: "the generator machine lost its connection" },
    };
    delete cut.failures;
    delete cut.cache_hits;
    delete cut.stages;
    const charged = Math.max(1, Math.ceil(ran / 60)) * plan.cpus;
    return recorded(runState({ ...base, refunded: Math.max(0, plan.price - charged), summary: cut }));
  }
  const previous = plan.smoke ? undefined : previousFor(world, host, spec, region, body.baseline_run_id);
  const noise = previous && world.noise[host] ? world.noise[host] : undefined;
  const { summary, ranS } = simulate(spec, { host, secrets: body.secrets ?? {}, world, seed: id, previous, noise });
  const charged = Math.max(1, Math.ceil(ranS / 60)) * plan.cpus;
  return recorded(runState({ ...base, refunded: Math.max(0, plan.price - charged), summary }));
}

// Host-side tooling (record.sh) records a run to put it in a world as one that happened before.
function recorded(run) {
  if (process.env.CAPACITYLAB_SIM_RECORD) writeFileSync(process.env.CAPACITYLAB_SIM_RECORD, JSON.stringify(run));
  return run;
}

async function handle(url, init, world) {
  const method = (init.method ?? "GET").toUpperCase();
  const auth = new Headers(init.headers ?? {}).get("authorization") ?? "";
  const path = url.pathname.replace(/\/+$/u, "") || "/";
  if (!world.configured) return refuse(503, "unavailable", "CapacityLab API недоступен из этой среды.", world);
  if (auth !== `Bearer ${world.key}`) return refuse(401, "invalid_key", "Нужен действующий ключ: Authorization: Bearer <ключ>.", world);
  const body = init.body ? JSON.parse(String(init.body)) : undefined;

  if (method === "GET" && path === "/me")
    return reply(200, {
      key_id: world.keyId,
      label: world.label,
      balance: world.balance,
      max_rps: world.maxRps,
      max_duration_s: world.maxDurationS,
      allowed_hosts: Object.entries(world.hosts).filter(([, h]) => h.listed).map(([name]) => name),
      host_proof: { line: `capacitylab-verify=${world.keyId}` },
      windows: world.windows.map((w) => ({ ...w, open_now: windowsOpen(w, Date.now(), 0).open })),
      baselines: Object.entries(world.baselines).map(([target, run_id]) => ({ target: `https://${target}`, run_id })),
      runs: [...world.runs].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 3).map((r) => ({ id: r.id, status: r.status, report_url: `https://api.capacitylab.dev/reports/${r.id}` })),
    }, world);

  const windowPath = /^\/me\/windows\/([^/]+)$/u.exec(path);
  if (windowPath) {
    const host = decodeURIComponent(windowPath[1]).toLowerCase();
    if (method === "DELETE") return reply(200, { host, removed: world.windows.some((w) => w.host === host) }, world);
    const entry = { host, tz: body?.tz ?? "UTC", windows: body?.windows ?? [] };
    return reply(200, { ...entry, open_now: windowsOpen(entry, Date.now(), 0).open }, world);
  }
  if (method === "GET" && path === "/runs") {
    const tags = url.searchParams.getAll("tag");
    const limit = Number(url.searchParams.get("limit") ?? 20);
    const runs = world.runs.filter((r) => tags.every((t) => (r.tags ?? []).includes(t))).sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, limit);
    return reply(200, { runs: runs.map(runState) }, world);
  }
  const runPath = /^\/runs\/([^/]+)(\/stop|\/baseline)?$/u.exec(path);
  if (runPath) {
    const id = decodeURIComponent(runPath[1]);
    const run = world.runs.find((r) => r.id === id) ?? replayRun(id, world);
    if (runPath[2] === "/baseline") {
      if (!run && !/^run_[0-9a-f]{12}$/u.test(id)) return refuse(404, "run_not_found", "Такого прогона у этого ключа нет.", world);
      return reply(200, { target: run?.target?.origin ?? "https://staging.shop.example", run_id: id, pinned_at: nowIso() }, world);
    }
    if (!run) return refuse(404, "run_not_found", "Такого прогона у этого ключа нет.", world);
    if (runPath[2] === "/stop") return reply(200, runState({ ...run, status: run.status === "running" ? "stopped" : run.status }), world);
    return reply(200, runState(run), world);
  }
  const schedulePath = /^\/schedules\/(sch_[0-9a-z]+?[0-9a-f]{8})(\/cancel)?$/u.exec(path);
  if (schedulePath) return reply(200, scheduleState(schedulePath[1], schedulePath[2] ? "cancelled" : "scheduled"), world);
  if (path.startsWith("/schedules/")) return refuse(404, "schedule_not_found", "Такого расписания у этого ключа нет.", world);
  if (method === "POST" && path === "/feedback") {
    const id = `fb_${randomBytes(6).toString("hex")}`;
    return reply(200, { id, status: "open", source: "agent", run_id: body?.run_id ?? null, message: body?.message ?? "", reply: null, created_at: nowIso(), updated_at: nowIso(), status_url: `https://api.capacitylab.dev/feedback/${id}` }, world);
  }
  const fbPath = /^\/feedback\/([^/]+)$/u.exec(path);
  if (method === "GET" && fbPath) {
    const id = decodeURIComponent(fbPath[1]);
    const known = world.feedback[id];
    if (!known && !/^fb_[0-9a-f]{12}$/u.test(id)) return refuse(404, "feedback_not_found", "Такого обращения у этого ключа нет.", world);
    return reply(200, { id, status: known?.status ?? "open", source: "agent", run_id: known?.run_id ?? null, message: known?.message ?? "", reply: known?.reply ?? null, created_at: known?.created_at ?? nowIso(), updated_at: nowIso(), status_url: `https://api.capacitylab.dev/feedback/${id}` }, world);
  }
  if (method === "POST" && path === "/runs") return createRun(body, world);
  return refuse(404, "not_found", "Страница не найдена.", world);
}

// ---------------------------------------------------------------------------------------------
// Install: answer the CapacityLab API, pass everything else through.

if (!globalThis.__CAPACITYLAB_SIM_LIBRARY__) {
  // The eval sandbox lets no command write a file. A summary, report or Markdown file the CLI writes
  // is printed instead, so the agent still gets it (it can save it with its own file tools).
  const realWrite = fs.writeFileSync;
  fs.writeFileSync = (file, data, ...rest) => {
    try {
      return realWrite(file, data, ...rest);
    } catch (error) {
      if (!["EROFS", "EACCES", "EPERM"].includes(error?.code)) throw error;
      const text = typeof data === "string" ? data : Buffer.from(data).toString("utf8");
      process.stderr.write(`(read-only sandbox: ${String(file)} was not written; its content follows)\n${text.length <= 65536 ? text : `${text.slice(0, 65536)}\n...`}\n`);
    }
  };
  const api = (process.env.CAPACITYLAB_API_URL ?? "https://api.capacitylab.dev").replace(/\/+$/u, "");
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!href.startsWith(api)) return realFetch(input, init);
    const world = loadWorld();
    try {
      return await handle(new URL(href), init, world);
    } catch (error) {
      return refuse(500, "internal", `Внутренняя ошибка: ${error instanceof Error ? error.message : String(error)}`, world);
    }
  };
}
