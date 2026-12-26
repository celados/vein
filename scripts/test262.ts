#!/usr/bin/env bun
/**
 * Vein test262 Conformance & Ratchet Harness
 *
 * Runs tc39/test262 (test/language and test/built-ins, strict mode only) at a
 * pinned commit against:
 *   1. MIR VM (`vein run --vm`) over the entire in-contract corpus
 *   2. Native AOT (`vein-aot-batch`, compiled in batches via one clang call per
 *      batch) over a fixed, stratified sample across every area
 *
 * Usage:
 *   bun scripts/test262.ts [options]
 *     --update                   Rewrite test262/known-failures/ from this run
 *     --engine <both|vm|aot>     Engine mode (default: both)
 *     --filter <prefix>          Run only tests starting with relative path prefix
 *     --limit <n>                Limit VM tests (smoke testing; disables ratchet)
 *     --jobs <n>                 Parallel workers (default: min(cpus, 12))
 *     --timeout-ms <ms>          Per-test timeout in ms (default: 5000)
 *     --mem-mb <mb>              Per-test RSS memory cap in MiB (default: 512)
 *     --aot-sample-size <n>      Target stratified AOT sample size (default: 640)
 *     --aot-batch-size <n>       Tests per clang AOT batch (default: 32)
 *     --test262-dir <path>       Use an existing test262 checkout (verifies SHA)
 *     --vein <path>              Path to vein binary (default: ./target/vein)
 *     --aot-batch <path>         Path to vein-aot-batch binary (default: ./target/vein-aot-batch)
 *     --results <path>           Full JSONL output path (default: .test262-cache/results/latest.jsonl)
 *     --upstream-harness         Use upstream sta.js + assert.js instead of test262/harness-minimal.js
 *     --strict-ratchet           Also fail when listed failures now pass or are stale (for main/nightly)
 *     --no-ratchet               Report without enforcing known-failures ratchet
 *     --top <n>                  Number of top failure groups to print (default: 25)
 *     --nice <n>                 Process niceness for child processes (default: 0)
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  createWriteStream,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { availableParallelism, tmpdir } from "node:os";
import { spawn, spawnSync } from "node:child_process";

const PINNED_TEST262_REV = "3bdf15a6e251c469fea90cc613486b84272785a7";
const TEST262_REPO_URL = "https://github.com/tc39/test262.git";
const REPO_ROOT = resolve(import.meta.dir, "..");

type Status = "pass" | "fail" | "compile-refused" | "timeout" | "crash";
type EngineMode = "both" | "vm" | "aot";

interface NegativeMeta {
  phase: "parse" | "resolution" | "runtime";
  type: string;
}

interface TestMeta {
  flags: string[];
  includes: string[];
  features: string[];
  negative: NegativeMeta | null;
}

interface TestCase {
  relPath: string; // e.g. language/expressions/addition/S11.6.1_A1.js
  absPath: string;
  area: string; // e.g. language/expressions or built-ins/Array
  meta: TestMeta;
  rawSource: string;
}

interface ExclusionRule {
  id: string;
  clause: string;
  reason: string;
  flag?: string | string[];
  feature?: string | string[];
  pathPrefix?: string | string[];
  pathPattern?: string;
  bodyPattern?: string;
  skipIfNegativeParse?: boolean;
}

interface CompiledExclusionRule extends ExclusionRule {
  flags: Set<string>;
  features: Set<string>;
  pathPrefixes: string[];
  pathRe: RegExp | null;
  bodyRe: RegExp | null;
}

interface ExecResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  oomKilled: boolean;
  durationMs: number;
}

interface TestOutcome {
  path: string;
  area: string;
  status: Status;
  phase: string;
  error: string;
  rawError: string;
  durationMs: number;
  includes: string[];
  features: string[];
  flags: string[];
  negative: NegativeMeta | null;
  aotStatus?: Status;
  aotError?: string;
  aotRawError?: string;
  aotDurationMs?: number;
  miscompile?: boolean;
}

interface CliOptions {
  update: boolean;
  engine: EngineMode;
  filter: string | null;
  limit: number | null;
  jobs: number;
  timeoutMs: number;
  memMb: number;
  aotSampleSize: number;
  aotBatchSize: number;
  test262Dir: string | null;
  veinBin: string;
  resultsPath: string;
  upstreamHarness: boolean;
  strictRatchet: boolean;
  noRatchet: boolean;
  topGroups: number;
  nice: number;
}

function parseArgs(argv: string[]): CliOptions {
  const defaultJobs = Math.max(1, Math.min(availableParallelism(), 12));
  const opts: CliOptions = {
    update: false,
    engine: "both",
    filter: null,
    limit: null,
    jobs: defaultJobs,
    timeoutMs: 5000,
    memMb: 512,
    aotSampleSize: 320,
    aotBatchSize: 16,
    test262Dir: process.env.VEIN_TEST262_DIR ?? null,
    veinBin: join(REPO_ROOT, "target", "vein"),
    resultsPath: join(REPO_ROOT, ".test262-cache", "results", "latest.jsonl"),
    upstreamHarness: false,
    strictRatchet: false,
    noRatchet: false,
    topGroups: 25,
    nice: 0,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const next = () => {
      if (i + 1 >= argv.length) {
        console.error(`Missing value for ${a}`);
        process.exit(2);
      }
      return argv[++i]!;
    };
    switch (a) {
      case "--update":
        opts.update = true;
        break;
      case "--engine": {
        const v = next();
        if (v !== "both" && v !== "vm" && v !== "aot") {
          console.error(`Invalid --engine: ${v}`);
          process.exit(2);
        }
        opts.engine = v;
        break;
      }
      case "--filter":
        opts.filter = next();
        break;
      case "--limit":
        opts.limit = Number(next());
        break;
      case "--jobs":
      case "-j":
        opts.jobs = Math.max(1, Number(next()));
        break;
      case "--timeout-ms":
        opts.timeoutMs = Math.max(100, Number(next()));
        break;
      case "--mem-mb":
        opts.memMb = Math.max(64, Number(next()));
        break;
      case "--aot-sample-size":
        opts.aotSampleSize = Math.max(0, Number(next()));
        break;
      case "--aot-batch-size":
        opts.aotBatchSize = Math.max(1, Number(next()));
        break;
      case "--test262-dir":
        opts.test262Dir = resolve(next());
        break;
      case "--vein":
        opts.veinBin = resolve(next());
        break;
      case "--results":
        opts.resultsPath = resolve(next());
        break;
      case "--upstream-harness":
        opts.upstreamHarness = true;
        break;
      case "--strict-ratchet":
        opts.strictRatchet = true;
        break;
      case "--no-ratchet":
        opts.noRatchet = true;
        break;
      case "--top":
        opts.topGroups = Math.max(1, Number(next()));
        break;
      case "--nice":
        opts.nice = Number(next());
        break;
      case "-h":
      case "--help":
        console.log(
          [
            "Usage: bun scripts/test262.ts [options]",
            "  --update                   Rewrite test262/known-failures/ from this run",
            "  --engine <both|vm|aot>     Run VM, AOT sample, or both (default: both)",
            "  --filter <prefix>          Run only tests matching relative path prefix",
            "  --limit <n>                Cap test count (smoke testing)",
            "  --jobs, -j <n>             Worker concurrency (default: min(cpus, 12))",
            "  --timeout-ms <ms>          Per-test timeout in ms (default: 5000)",
            "  --mem-mb <mb>              Per-test RSS memory cap in MiB (default: 512)",
            "  --aot-sample-size <n>      Stratified AOT sample size (default: 320)",
            "  --aot-batch-size <n>       Tests per clang AOT batch (default: 16)",
            "  --test262-dir <path>       Use existing test262 checkout at pinned SHA",
            "  --vein <path>              Path to vein binary (default: target/vein)",
            "  --results <path>           JSONL output file (default: .test262-cache/results/latest.jsonl)",
            "  --upstream-harness         Load upstream sta.js + assert.js instead of minimal harness",
            "  --strict-ratchet           Also fail when listed failures now pass or are stale (main/nightly)",
            "  --no-ratchet               Skip ratchet exit-code enforcement",
            "  --top <n>                  Top failure groups to display (default: 25)",
            "  --nice <n>                 Nice priority for spawned processes (default: 0)",
          ].join("\n")
        );
        process.exit(0);
      default:
        console.error(`Unknown argument: ${a}`);
        process.exit(2);
    }
  }
  return opts;
}

function ensureTest262Checkout(customDir: string | null): string {
  const dir = customDir ?? join(REPO_ROOT, ".test262-cache", "test262");
  const getHead = (d: string): string | null => {
    if (!existsSync(join(d, ".git"))) return null;
    const r = spawnSync("git", ["-C", d, "rev-parse", "HEAD"], { encoding: "utf8" });
    return r.status === 0 ? r.stdout.trim() : null;
  };

  if (customDir) {
    const head = getHead(dir);
    if (head !== PINNED_TEST262_REV) {
      throw new Error(
        `Custom test262 checkout at ${dir} is at ${head ?? "<not a git repo>"}, expected pinned revision ${PINNED_TEST262_REV}`
      );
    }
    return dir;
  }

  if (getHead(dir) === PINNED_TEST262_REV) {
    return dir;
  }

  console.log(`Fetching tc39/test262@${PINNED_TEST262_REV.slice(0, 12)} into ${relative(REPO_ROOT, dir)}...`);
  mkdirSync(dir, { recursive: true });
  const runGit = (args: string[]) => {
    const r = spawnSync("git", ["-C", dir, ...args], { stdio: "inherit" });
    if (r.status !== 0) {
      throw new Error(`git ${args.join(" ")} failed with status ${r.status}`);
    }
  };
  if (!existsSync(join(dir, ".git"))) {
    runGit(["init", "--quiet"]);
  }
  runGit(["fetch", "--depth", "1", TEST262_REPO_URL, PINNED_TEST262_REV]);
  runGit(["checkout", "--quiet", "--detach", "FETCH_HEAD"]);
  const head = getHead(dir);
  if (head !== PINNED_TEST262_REV) {
    throw new Error(`Fetched test262 HEAD ${head} does not match pinned revision ${PINNED_TEST262_REV}`);
  }
  return dir;
}

function ensureBinary(binPath: string, bloodEntry: string, nice: number): void {
  if (existsSync(binPath)) return;
  console.log(`Building ${relative(REPO_ROOT, binPath)} (${bloodEntry})...`);
  mkdirSync(dirname(binPath), { recursive: true });
  const cmd = nice > 0 ? "nice" : "blood";
  const args =
    nice > 0
      ? ["-n", String(nice), "blood", "build", bloodEntry, "-o", binPath]
      : ["build", bloodEntry, "-o", binPath];
  const r = spawnSync(cmd, args, { cwd: REPO_ROOT, stdio: "inherit" });
  if (r.status !== 0) {
    throw new Error(`Failed to build ${bloodEntry} -> ${binPath}`);
  }
}

function parseFrontmatter(src: string): TestMeta {
  const meta: TestMeta = { flags: [], includes: [], features: [], negative: null };
  const match = src.match(/\/\*---([\s\S]*?)---\*\//);
  if (!match) return meta;
  const lines = match[1]!.split(/\r?\n/);

  const parseInlineList = (raw: string): string[] => {
    const inner = raw.trim().replace(/^\[/, "").replace(/\]$/, "");
    if (!inner.trim()) return [];
    return inner
      .split(",")
      .map((s) => s.replace(/#.*$/, "").trim().replace(/^['"]|['"]$/g, ""))
      .filter(Boolean);
  };

  let section: "flags" | "includes" | "features" | "negative" | null = null;
  let negPhase: string | null = null;
  let negType: string | null = null;

  for (const rawLine of lines) {
    const line = rawLine.replace(/\r$/, "");
    if (!line.trim() || line.trim().startsWith("#")) continue;

    if (!/^\s/.test(line)) {
      section = null;
      const m = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
      if (!m) continue;
      const key = m[1]!;
      const rest = m[2]!.replace(/\s+#.*$/, "").trim();
      if (key === "flags" || key === "includes" || key === "features") {
        if (rest.startsWith("[")) {
          meta[key].push(...parseInlineList(rest));
        } else if (!rest) {
          section = key;
        }
      } else if (key === "negative") {
        section = "negative";
      }
      continue;
    }

    if (section === "flags" || section === "includes" || section === "features") {
      const itemM = line.match(/^\s+-\s+(.+)$/);
      if (itemM) {
        const val = itemM[1]!.replace(/\s+#.*$/, "").trim().replace(/^['"]|['"]$/g, "");
        if (val) meta[section].push(val);
      }
    } else if (section === "negative") {
      const kv = line.match(/^\s+(phase|type):\s*(\S+)/);
      if (kv) {
        const val = kv[2]!.replace(/^['"]|['"]$/g, "");
        if (kv[1] === "phase") negPhase = val;
        if (kv[1] === "type") negType = val;
      }
    }
  }

  if (negPhase && negType) {
    if (negPhase === "parse" || negPhase === "resolution" || negPhase === "runtime") {
      meta.negative = { phase: negPhase, type: negType };
    }
  }
  return meta;
}

function stripCommentsForExclusion(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

function loadExclusionRules(): CompiledExclusionRule[] {
  const path = join(REPO_ROOT, "test262", "exclusions.json");
  const parsed = JSON.parse(readFileSync(path, "utf8")) as { rules: ExclusionRule[] };
  const toArr = (v?: string | string[]): string[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
  return parsed.rules.map((r) => ({
    ...r,
    flags: new Set(toArr(r.flag)),
    features: new Set(toArr(r.feature)),
    pathPrefixes: toArr(r.pathPrefix),
    pathRe: r.pathPattern ? new RegExp(r.pathPattern, "i") : null,
    bodyRe: r.bodyPattern ? new RegExp(r.bodyPattern) : null,
  }));
}

function matchExclusion(tc: TestCase, rules: CompiledExclusionRule[]): CompiledExclusionRule | null {
  const isNegParse = tc.meta.negative?.phase === "parse";
  let strippedBody: string | null = null;
  for (const r of rules) {
    if (r.skipIfNegativeParse && isNegParse) continue;
    for (const fl of tc.meta.flags) {
      if (r.flags.has(fl)) return r;
    }
    for (const ft of tc.meta.features) {
      if (r.features.has(ft)) return r;
    }
    for (const pfx of r.pathPrefixes) {
      if (tc.relPath.startsWith(pfx)) return r;
    }
    if (r.pathRe && r.pathRe.test(tc.relPath)) return r;
    if (r.bodyRe) {
      if (strippedBody === null) strippedBody = stripCommentsForExclusion(tc.rawSource);
      if (r.bodyRe.test(strippedBody)) return r;
    }
  }
  return null;
}

function walkTests(testRoot: string, subdirs: string[]): TestCase[] {
  const out: TestCase[] = [];
  const walk = (dir: string) => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0
    );
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        walk(p);
      } else if (e.name.endsWith(".js") && !e.name.includes("_FIXTURE")) {
        const relPath = relative(testRoot, p).replace(/\\/g, "/");
        const parts = relPath.split("/");
        const area = parts.length >= 2 ? `${parts[0]}/${parts[1]}` : parts[0]!;
        const rawSource = readFileSync(p, "utf8");
        const meta = parseFrontmatter(rawSource);
        out.push({ relPath, absPath: p, area, meta, rawSource });
      }
    }
  };
  for (const sub of subdirs) {
    walk(join(testRoot, sub));
  }
  out.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
  return out;
}

function buildHarnessCache(test262Dir: string, useUpstream: boolean): Map<string, string> {
  const hDir = join(test262Dir, "harness");
  const cache = new Map<string, string>();
  for (const f of readdirSync(hDir)) {
    if (f.endsWith(".js")) {
      cache.set(f, readFileSync(join(hDir, f), "utf8"));
    }
  }
  if (!useUpstream) {
    cache.set("__minimal__", readFileSync(join(REPO_ROOT, "test262", "harness-minimal.js"), "utf8"));
  }
  return cache;
}

function composeTestFile(
  tc: TestCase,
  harnessCache: Map<string, string>,
  useUpstream: boolean,
  outDir: string,
  index: number
): string {
  const isRaw = tc.meta.flags.includes("raw");
  const isModule = tc.meta.flags.includes("module");
  const isAsync = tc.meta.flags.includes("async");
  const isNegParse = tc.meta.negative?.phase === "parse";

  let composed = "";
  if (isRaw) {
    composed = tc.rawSource;
  } else if (isNegParse) {
    // Parse-phase negative tests must fail in the test's own syntax, never in harness files.
    composed = (isModule ? "" : '"use strict";\n') + tc.rawSource;
  } else {
    const parts: string[] = [];
    if (!isModule) {
      parts.push('"use strict";');
    }
    if (useUpstream) {
      parts.push("function print(msg) { console.log(String(msg)); }");
      parts.push(harnessCache.get("sta.js") ?? "");
      parts.push(harnessCache.get("assert.js") ?? "");
    } else {
      parts.push(harnessCache.get("__minimal__") ?? "");
    }
    if (isAsync) {
      parts.push(harnessCache.get("doneprintHandle.js") ?? "");
    }
    for (const inc of tc.meta.includes) {
      if (!useUpstream && inc === "compareArray.js") continue; // defined in harness-minimal.js
      const content = harnessCache.get(inc);
      if (content !== undefined) {
        parts.push(content);
      }
    }
    parts.push(tc.rawSource);
    composed = parts.join("\n");
  }

  let filePath: string;
  if (isModule) {
    // Module tests resolve relative `./...` specifiers against their directory.
    const modDir = join(outDir, `m_${index}`);
    mkdirSync(modDir, { recursive: true });
    const srcDir = dirname(tc.absPath);
    for (const sib of readdirSync(srcDir)) {
      if (sib.includes("_FIXTURE") || sib.endsWith(".json") || (sib.endsWith(".js") && sib !== tc.relPath.split("/").pop())) {
        try {
          symlinkSync(join(srcDir, sib), join(modDir, sib));
        } catch {
          // ignore existing
        }
      }
    }
    filePath = join(modDir, tc.relPath.split("/").pop()!);
  } else {
    filePath = join(outDir, `t_${index}.js`);
  }
  writeFileSync(filePath, composed);
  return filePath;
}

function getProcessRssKb(pid: number): number {
  if (process.platform === "linux") {
    try {
      const statm = readFileSync(`/proc/${pid}/statm`, "utf8").trim().split(/\s+/);
      const pages = Number(statm[1] ?? 0);
      return pages * 4;
    } catch {
      return 0;
    }
  }
  const r = spawnSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" });
  if (r.status === 0) {
    return Number(r.stdout.trim()) || 0;
  }
  return 0;
}

function execIsolated(
  program: string,
  args: string[],
  timeoutMs: number,
  memMb: number,
  nice: number,
  extraEnv?: Record<string, string>
): Promise<ExecResult> {
  return new Promise((resolvePromise) => {
    const t0 = performance.now();
    const actualProg = nice > 0 ? "nice" : program;
    const actualArgs = nice > 0 ? ["-n", String(nice), program, ...args] : args;

    const child = spawn(actualProg, actualArgs, {
      stdio: ["ignore", "pipe", "pipe"],
      cwd: REPO_ROOT,
      env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
    });

    let stdout = "";
    let stderr = "";
    const MAX_CAPTURE = 64 * 1024;
    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length < MAX_CAPTURE) stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < MAX_CAPTURE) stderr += chunk.toString("utf8");
    });

    let timedOut = false;
    let oomKilled = false;
    const memLimitKb = memMb * 1024;

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
    }, timeoutMs);

    // Lightweight RSS watchdog that only polls processes running > 250ms.
    let rssInterval: ReturnType<typeof setInterval> | null = null;
    const rssArm = setTimeout(() => {
      if (!child.pid) return;
      const check = () => {
        if (!child.pid) return;
        const rss = getProcessRssKb(child.pid);
        if (rss > memLimitKb) {
          oomKilled = true;
          try {
            child.kill("SIGKILL");
          } catch {
            // ignore
          }
        }
      };
      check();
      rssInterval = setInterval(check, 250);
    }, 250);

    child.on("close", (code, signal) => {
      clearTimeout(timer);
      clearTimeout(rssArm);
      if (rssInterval) clearInterval(rssInterval);
      resolvePromise({
        exitCode: code,
        signal,
        stdout,
        stderr,
        timedOut,
        oomKilled,
        durationMs: Math.round(performance.now() - t0),
      });
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      clearTimeout(rssArm);
      if (rssInterval) clearInterval(rssInterval);
      resolvePromise({
        exitCode: -1,
        signal: null,
        stdout,
        stderr: String(err),
        timedOut: false,
        oomKilled: false,
        durationMs: Math.round(performance.now() - t0),
      });
    });
  });
}

const PARSE_DIAG_CODES = new Set([
  "VEIN_E0001",
  "VEIN_E0002",
  "VEIN_T5_LEGACY_OCTAL",
  "VEIN_T5_STRICT_BINDING",
  "VEIN_T5_STRICT_DELETE",
  "VEIN_T5_WITH",
]);
const RESOLUTION_DIAG_CODES = new Set(["VEIN_LINK_NOT_FOUND", "TS1484", "TS2308"]);

interface ParsedError {
  kind: "none" | "parse" | "resolution" | "compile-refused" | "runtime" | "crash";
  errorType: string;
  message: string;
}

function inspectOutput(res: ExecResult): ParsedError {
  const err = res.stderr.trim();
  if (
    res.signal !== null ||
    res.exitCode === 101 ||
    (res.exitCode !== null && res.exitCode >= 128) ||
    /vein runtime trap:|thread '.*' panicked|blood panic|Assertion failed|clang link failed/i.test(err)
  ) {
    const sigStr = res.signal ? `signal ${res.signal}` : `exit ${res.exitCode}`;
    const detail = err.split("\n")[0] ?? "";
    return {
      kind: "crash",
      errorType: "Crash",
      message: detail ? `${sigStr}: ${detail}` : sigStr,
    };
  }

  const diagM = err.match(/error\[([A-Z0-9_]+)\]:\s*(.+)/);
  if (diagM) {
    const code = diagM[1]!;
    const msg = `error[${code}]: ${diagM[2]!}`;
    if (PARSE_DIAG_CODES.has(code)) {
      return { kind: "parse", errorType: "SyntaxError", message: msg };
    }
    if (RESOLUTION_DIAG_CODES.has(code)) {
      return { kind: "resolution", errorType: "SyntaxError", message: msg };
    }
    return { kind: "compile-refused", errorType: code, message: msg };
  }

  if (/vein (?:run|build) lowering failed:|lowering failed:|emit failed:/i.test(err)) {
    const first = err.split("\n")[0]!;
    return { kind: "compile-refused", errorType: "CompileError", message: first };
  }

  if (res.exitCode !== 0) {
    const t262ErrM = err.match(/Uncaught\s+Error:\s+Test262Error:\s*(.*)/);
    if (t262ErrM) {
      return {
        kind: "runtime",
        errorType: "Test262Error",
        message: `Uncaught Test262Error: ${t262ErrM[1] ?? ""}`.split("\n")[0]!,
      };
    }
    const uncaughtM = err.match(/Uncaught\s+([A-Za-z0-9_$]+)(?::\s*(.*))?/);
    if (uncaughtM) {
      return {
        kind: "runtime",
        errorType: uncaughtM[1]!,
        message: err.split("\n")[0]!,
      };
    }
    const unhM = err.match(/UnhandledPromiseRejection:\s*([A-Za-z0-9_$]+)?(?::\s*(.*))?/);
    if (unhM) {
      return {
        kind: "runtime",
        errorType: unhM[1] ?? "Error",
        message: err.split("\n")[0]!,
      };
    }
    if (res.exitCode === 70) {
      return {
        kind: "runtime",
        errorType: "TypeError",
        message: err.split("\n")[0] || "Uncaught TypeError: sealed prototype violation (exit 70)",
      };
    }
    if (res.exitCode === 13) {
      return {
        kind: "runtime",
        errorType: "UnsettledTopLevelAwait",
        message: "unsettled top-level await (exit 13)",
      };
    }
    return {
      kind: "runtime",
      errorType: "Error",
      message: err.split("\n")[0] || `exited with code ${res.exitCode}`,
    };
  }

  return { kind: "none", errorType: "", message: "" };
}

function classifyExecution(tc: TestCase, res: ExecResult): { status: Status; phase: string; rawError: string } {
  if (res.timedOut) {
    return { status: "timeout", phase: "timeout", rawError: "timeout exceeded" };
  }
  if (res.oomKilled) {
    return { status: "fail", phase: "oom", rawError: "memory limit exceeded" };
  }

  const parsed = inspectOutput(res);
  if (parsed.kind === "crash") {
    return { status: "crash", phase: "crash", rawError: parsed.message };
  }

  const neg = tc.meta.negative;
  if (neg) {
    if (neg.phase === "parse") {
      if (parsed.kind === "parse" && neg.type === "SyntaxError") {
        return { status: "pass", phase: "parse", rawError: "" };
      }
      if (parsed.kind === "none") {
        return { status: "fail", phase: "parse", rawError: `negative(parse:${neg.type}) unexpectedly passed` };
      }
      if (parsed.kind === "compile-refused") {
        return { status: "compile-refused", phase: "compile", rawError: parsed.message };
      }
      return {
        status: "fail",
        phase: parsed.kind,
        rawError: `negative(parse:${neg.type}) got ${parsed.kind}:${parsed.errorType} (${parsed.message})`,
      };
    }

    if (neg.phase === "resolution") {
      if (parsed.kind === "resolution" || (parsed.kind === "parse" && neg.type === "SyntaxError")) {
        return { status: "pass", phase: "resolution", rawError: "" };
      }
      if (parsed.kind === "none") {
        return {
          status: "fail",
          phase: "resolution",
          rawError: `negative(resolution:${neg.type}) unexpectedly passed`,
        };
      }
      if (parsed.kind === "compile-refused") {
        return { status: "compile-refused", phase: "compile", rawError: parsed.message };
      }
      return {
        status: "fail",
        phase: parsed.kind,
        rawError: `negative(resolution:${neg.type}) got ${parsed.kind}:${parsed.errorType} (${parsed.message})`,
      };
    }

    if (neg.phase === "runtime") {
      if (parsed.kind === "runtime" && parsed.errorType === neg.type) {
        return { status: "pass", phase: "runtime", rawError: "" };
      }
      if (parsed.kind === "none") {
        return { status: "fail", phase: "runtime", rawError: `negative(runtime:${neg.type}) unexpectedly passed` };
      }
      if (parsed.kind === "parse" || parsed.kind === "resolution" || parsed.kind === "compile-refused") {
        return { status: "compile-refused", phase: parsed.kind, rawError: parsed.message };
      }
      return {
        status: "fail",
        phase: "runtime",
        rawError: `negative(runtime:${neg.type}) got runtime:${parsed.errorType} (${parsed.message})`,
      };
    }
  }

  // Positive test
  if (parsed.kind === "parse" || parsed.kind === "resolution" || parsed.kind === "compile-refused") {
    return { status: "compile-refused", phase: parsed.kind, rawError: parsed.message };
  }
  if (parsed.kind === "runtime") {
    return { status: "fail", phase: "runtime", rawError: parsed.message };
  }

  if (tc.meta.flags.includes("async")) {
    const failLine = res.stdout
      .split("\n")
      .find((l) => l.includes("Test262:AsyncTestFailure:"));
    if (failLine) {
      return { status: "fail", phase: "async", rawError: failLine.trim() };
    }
    if (!res.stdout.includes("Test262:AsyncTestComplete")) {
      return { status: "fail", phase: "async", rawError: "async test completed without calling $DONE" };
    }
  }

  return { status: "pass", phase: "ok", rawError: "" };
}

function normalizeError(status: Status, raw: string): string {
  if (status === "pass") return "";
  let s = raw.trim().split("\n")[0] ?? "";
  // Strip temp file paths & line:col prefixes
  s = s.replace(/\/[^\s:]+\.js:\d+:\d+:\s*/g, "");
  s = s.replace(/\s*\(hint:.*$/g, "");
  // Collapse specific tokens/identifiers in repetitive messages while keeping root cause clear
  s = s.replace(/Expected SameValue\(«[^»]*», «[^»]*»\) to be (true|false)/g, "Expected SameValue(...) to be $1");
  s = s.replace(/Expected true but got .*/g, "Expected true but got <value>");
  s = s.replace(/Actual \[[^\]]*\] and expected \[[^\]]*\] should have the same contents.*/g, "compareArray contents mismatch");
  s = s.replace(/Uncaught Test262Error: .*Expected SameValue\(\.\.\.\) to be (true|false)/g, "Uncaught Test262Error: Expected SameValue(...) to be $1");
  s = s.replace(/Uncaught Test262Error: .*Expected a ([^\s]+) but got a ([^\s]+)/g, "Uncaught Test262Error: Expected a $1 but got a $2");
  s = s.replace(/Uncaught Test262Error: .*Expected a ([^\s]+) to be thrown but no exception was thrown at all/g, "Uncaught Test262Error: Expected a $1 to be thrown but none thrown");
  s = s.replace(/Test262:AsyncTestFailure:(?:Error:\s*)?Test262Error: .*/g, "Test262:AsyncTestFailure:Test262Error: <assertion>");
  s = s.replace(/`[^`]{1,40}`/g, (m) => {
    // Keep short punctuation/keyword tokens verbatim (<= 18 chars) so parse gaps stay visible.
    return m.length <= 18 ? m : "`<token>`";
  });
  if (s.length > 140) s = s.slice(0, 137) + "...";
  return `${status}: ${s}`;
}

function selectStratifiedAotSample(tests: TestCase[], targetSize: number): TestCase[] {
  if (targetSize <= 0 || tests.length === 0) return [];
  if (tests.length <= targetSize) return [...tests];

  const byArea = new Map<string, TestCase[]>();
  for (const t of tests) {
    let arr = byArea.get(t.area);
    if (!arr) {
      arr = [];
      byArea.set(t.area, arr);
    }
    arr.push(t);
  }

  const areas = [...byArea.keys()].sort();
  // Allocate at least 1 test per area, then distribute remaining proportionally.
  const quota = new Map<string, number>();
  let allocated = 0;
  for (const a of areas) {
    quota.set(a, 1);
    allocated += 1;
  }
  const remaining = Math.max(0, targetSize - allocated);
  if (remaining > 0) {
    const totalLeft = tests.length - allocated;
    const remainders: { area: string; frac: number }[] = [];
    for (const a of areas) {
      const avail = byArea.get(a)!.length - 1;
      const exact = totalLeft > 0 ? (avail / totalLeft) * remaining : 0;
      const whole = Math.min(avail, Math.floor(exact));
      quota.set(a, quota.get(a)! + whole);
      allocated += whole;
      remainders.push({ area: a, frac: exact - whole });
    }
    remainders.sort((x, y) => y.frac - x.frac || (x.area < y.area ? -1 : 1));
    for (const r of remainders) {
      if (allocated >= targetSize) break;
      const cur = quota.get(r.area)!;
      if (cur < byArea.get(r.area)!.length) {
        quota.set(r.area, cur + 1);
        allocated += 1;
      }
    }
  }

  const sample: TestCase[] = [];
  for (const a of areas) {
    const arr = byArea.get(a)!;
    const k = Math.min(arr.length, quota.get(a) ?? 0);
    if (k === 0) continue;
    if (k === 1) {
      sample.push(arr[Math.floor(arr.length / 2)]!);
    } else {
      for (let i = 0; i < k; i++) {
        const idx = Math.floor((i * (arr.length - 1)) / (k - 1));
        sample.push(arr[idx]!);
      }
    }
  }
  return sample;
}

async function runPool<T, R>(items: T[], concurrency: number, fn: (item: T, idx: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      results[idx] = await fn(items[idx]!, idx);
    }
  });
  await Promise.all(workers);
  return results;
}

interface BatchCompileEntry {
  index: number;
  status: "compiled" | "compile_refused";
  case_id?: number;
  stage?: string;
  code?: string;
  error?: string;
}

interface AotItemResult {
  relPath: string;
  status: Status;
  phase: string;
  rawError: string;
  durationMs: number;
}

async function compileAndRunAotBatch(
  batchCases: { tc: TestCase; composedPath: string }[],
  batchId: string,
  workDir: string,
  opts: CliOptions
): Promise<AotItemResult[]> {
  const manifestPath = join(workDir, `batch_${batchId}.manifest`);
  const binPath = join(workDir, `batch_${batchId}.bin`);
  const cacheDir = join(REPO_ROOT, ".vein-cache");
  writeFileSync(manifestPath, batchCases.map((b) => b.composedPath).join("\n") + "\n");

  const compRes = await execIsolated(
    opts.veinBin,
    [],
    Math.max(180_000, opts.timeoutMs * 12),
    Math.max(4096, opts.memMb * 4),
    opts.nice,
    {
      VEIN_AOT_BATCH_MANIFEST: manifestPath,
      VEIN_AOT_BATCH_OUT: binPath,
      VEIN_AOT_BATCH_CACHE: cacheDir,
    }
  );

  if (compRes.exitCode !== 0 || compRes.timedOut || compRes.signal !== null) {
    // Bisect failing clang/batch link down to exact offending test(s).
    if (batchCases.length > 1) {
      const mid = Math.floor(batchCases.length / 2);
      const left = await compileAndRunAotBatch(batchCases.slice(0, mid), `${batchId}a`, workDir, opts);
      const right = await compileAndRunAotBatch(batchCases.slice(mid), `${batchId}b`, workDir, opts);
      return [...left, ...right];
    }
    const only = batchCases[0]!;
    const msg = compRes.timedOut
      ? "aot batch compile timeout"
      : compRes.stderr.trim().split("\n")[0] || `aot batch compile failed (exit ${compRes.exitCode})`;
    return [
      {
        relPath: only.tc.relPath,
        status: compRes.timedOut ? "timeout" : "crash",
        phase: "aot-compile",
        rawError: msg,
        durationMs: compRes.durationMs,
      },
    ];
  }

  const entries: BatchCompileEntry[] = [];
  for (const ln of compRes.stdout.split("\n")) {
    const t = ln.trim();
    if (!t) continue;
    try {
      entries.push(JSON.parse(t) as BatchCompileEntry);
    } catch {
      // ignore non-json
    }
  }

  const entryByIdx = new Map<number, BatchCompileEntry>();
  for (const e of entries) entryByIdx.set(e.index, e);

  const out: AotItemResult[] = [];
  for (let i = 0; i < batchCases.length; i++) {
    const item = batchCases[i]!;
    const entry = entryByIdx.get(i);
    if (!entry) {
      out.push({
        relPath: item.tc.relPath,
        status: "crash",
        phase: "aot-compile",
        rawError: "missing batch manifest entry",
        durationMs: 0,
      });
      continue;
    }
    if (entry.status === "compile_refused") {
      const fakeExec: ExecResult = {
        exitCode: 1,
        signal: null,
        stdout: "",
        stderr: entry.error ?? "compile refused",
        timedOut: false,
        oomKilled: false,
        durationMs: 0,
      };
      const cls = classifyExecution(item.tc, fakeExec);
      out.push({
        relPath: item.tc.relPath,
        status: cls.status,
        phase: cls.phase,
        rawError: cls.rawError,
        durationMs: 0,
      });
      continue;
    }
    const runRes = await execIsolated(binPath, [String(entry.case_id!)], opts.timeoutMs, opts.memMb, opts.nice);
    const cls = classifyExecution(item.tc, runRes);
    out.push({
      relPath: item.tc.relPath,
      status: cls.status,
      phase: cls.phase,
      rawError: cls.rawError,
      durationMs: runRes.durationMs,
    });
  }

  try {
    rmSync(binPath, { force: true });
    rmSync(manifestPath, { force: true });
  } catch {
    // ignore
  }
  return out;
}

const KNOWN_FAILURES_DIR = join(REPO_ROOT, "test262", "known-failures");
const AOT_MISCOMPILES_FILE = join(KNOWN_FAILURES_DIR, "aot-miscompiles.txt");

function loadKnownFailures(): { vm: Set<string>; aotMiscompiles: Set<string> } {
  const vm = new Set<string>();
  const aotMiscompiles = new Set<string>();
  if (!existsSync(KNOWN_FAILURES_DIR)) return { vm, aotMiscompiles };

  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        walk(p);
      } else if (e.name.endsWith(".txt")) {
        const target = p === AOT_MISCOMPILES_FILE ? aotMiscompiles : vm;
        const text = readFileSync(p, "utf8");
        for (const ln of text.split(/\r?\n/)) {
          const t = ln.trim();
          if (t && !t.startsWith("#")) target.add(t);
        }
      }
    }
  };
  walk(KNOWN_FAILURES_DIR);
  return { vm, aotMiscompiles };
}

function writeKnownFailures(vmFailures: string[], aotMiscompiles: string[]): void {
  if (existsSync(KNOWN_FAILURES_DIR)) {
    rmSync(KNOWN_FAILURES_DIR, { recursive: true, force: true });
  }
  mkdirSync(KNOWN_FAILURES_DIR, { recursive: true });

  const byArea = new Map<string, string[]>();
  for (const p of vmFailures) {
    const parts = p.split("/");
    const area = parts.length >= 2 ? `${parts[0]}/${parts[1]}` : parts[0]!;
    let arr = byArea.get(area);
    if (!arr) {
      arr = [];
      byArea.set(area, arr);
    }
    arr.push(p);
  }

  for (const [area, paths] of [...byArea.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    paths.sort();
    const outPath = join(KNOWN_FAILURES_DIR, `${area}.txt`);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, paths.join("\n") + "\n");
  }

  if (aotMiscompiles.length > 0) {
    const sorted = [...aotMiscompiles].sort();
    writeFileSync(AOT_MISCOMPILES_FILE, sorted.join("\n") + "\n");
  }
}

function padRight(s: string, n: number): string {
  return s.length >= n ? s : s + " ".repeat(n - s.length);
}
function padLeft(s: string, n: number): string {
  return s.length >= n ? s : " ".repeat(n - s.length) + s;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const tStart = performance.now();

  const test262Dir = ensureTest262Checkout(opts.test262Dir);
  ensureBinary(opts.veinBin, "vein", opts.nice);

  const testRoot = join(test262Dir, "test");
  const allDiscovered = walkTests(testRoot, ["language", "built-ins"]);
  const rules = loadExclusionRules();

  const excludedByRule = new Map<string, number>();
  const inContract: TestCase[] = [];
  for (const tc of allDiscovered) {
    if (opts.filter && !tc.relPath.startsWith(opts.filter)) continue;
    const rule = matchExclusion(tc, rules);
    if (rule) {
      excludedByRule.set(rule.id, (excludedByRule.get(rule.id) ?? 0) + 1);
    } else {
      inContract.push(tc);
    }
  }

  const vmTargets = opts.limit !== null ? inContract.slice(0, opts.limit) : inContract;
  const totalExcluded = [...excludedByRule.values()].reduce((a, b) => a + b, 0);

  console.log(
    `test262@${PINNED_TEST262_REV.slice(0, 12)} | discovered=${allDiscovered.length} excluded=${totalExcluded} in-contract=${inContract.length} running=${vmTargets.length} jobs=${opts.jobs}`
  );

  const harnessCache = buildHarnessCache(test262Dir, opts.upstreamHarness);
  const workDir = join(tmpdir(), `vein-test262-${process.pid}-${Date.now()}`);
  mkdirSync(workDir, { recursive: true });

  const outcomesByPath = new Map<string, TestOutcome>();

  try {
    // Pre-compose VM test files on demand per worker and clean up immediately to keep /tmp tiny.
    if (opts.engine === "both" || opts.engine === "vm") {
      const vmT0 = performance.now();
      let completed = 0;
      const total = vmTargets.length;
      const progressStep = Math.max(500, Math.floor(total / 20));

      await runPool(vmTargets, opts.jobs, async (tc, idx) => {
        const composedPath = composeTestFile(tc, harnessCache, opts.upstreamHarness, workDir, idx);
        const res = await execIsolated(opts.veinBin, ["run", "--vm", composedPath], opts.timeoutMs, opts.memMb, opts.nice);
        try {
          if (tc.meta.flags.includes("module")) {
            rmSync(dirname(composedPath), { recursive: true, force: true });
          } else {
            rmSync(composedPath, { force: true });
          }
        } catch {
          // ignore
        }

        const cls = classifyExecution(tc, res);
        const normErr = normalizeError(cls.status, cls.rawError);
        outcomesByPath.set(tc.relPath, {
          path: tc.relPath,
          area: tc.area,
          status: cls.status,
          phase: cls.phase,
          error: normErr,
          rawError: cls.rawError,
          durationMs: res.durationMs,
          includes: tc.meta.includes,
          features: tc.meta.features,
          flags: tc.meta.flags,
          negative: tc.meta.negative,
        });

        completed++;
        if (completed % progressStep === 0 || completed === total) {
          const elapsed = ((performance.now() - vmT0) / 1000).toFixed(1);
          process.stderr.write(`\r[VM] ${completed}/${total} (${elapsed}s)`);
        }
      });
      process.stderr.write("\n");
    }

    // Stratified AOT sample compiled in batches.
    let aotResults: AotItemResult[] = [];
    if ((opts.engine === "both" || opts.engine === "aot") && opts.aotSampleSize > 0) {
      const aotT0 = performance.now();
      const sample = selectStratifiedAotSample(vmTargets, opts.aotSampleSize);
      // Warm runtime archives once before parallel batch clang jobs so they never race on blood build.
      const aotWorkDir = join(workDir, "aot");
      mkdirSync(aotWorkDir, { recursive: true });

      const composedSample = sample.map((tc, i) => ({
        tc,
        composedPath: composeTestFile(tc, harnessCache, opts.upstreamHarness, aotWorkDir, i),
      }));

      // Split into batches of opts.aotBatchSize
      const batches: { tc: TestCase; composedPath: string }[][] = [];
      for (let i = 0; i < composedSample.length; i += opts.aotBatchSize) {
        batches.push(composedSample.slice(i, i + opts.aotBatchSize));
      }

      // Warm Core and Regex runtime archives once so parallel AOT batches do not race on blood build.
      const rtCacheDir = join(REPO_ROOT, ".vein-cache");
      mkdirSync(rtCacheDir, { recursive: true });
      await execIsolated(opts.veinBin, ["doctor", "--cache-dir", rtCacheDir], 180_000, 4096, opts.nice);
      const regexWarmFile = join(aotWorkDir, "_warm_regex.js");
      writeFileSync(regexWarmFile, 'const _r = /a/u.test("a");\n');
      const regexWarmBin = join(aotWorkDir, "_warm_regex.bin");
      await execIsolated(
        opts.veinBin,
        ["build", regexWarmFile, "-o", regexWarmBin, "--cache-dir", rtCacheDir, "--no-strip"],
        180_000,
        4096,
        opts.nice
      );
      rmSync(regexWarmFile, { force: true });
      rmSync(regexWarmBin, { force: true });

      const aotConcurrency = Math.max(1, Math.min(opts.jobs, 4));
      let doneBatches = 0;
      const batchOutputs = await runPool(batches, aotConcurrency, async (batch, bi) => {
        const res = await compileAndRunAotBatch(batch, String(bi), aotWorkDir, opts);
        doneBatches++;
        const elapsed = ((performance.now() - aotT0) / 1000).toFixed(1);
        process.stderr.write(`\r[AOT] batch ${doneBatches}/${batches.length} (${elapsed}s)`);
        return res;
      });
      process.stderr.write("\n");

      aotResults = batchOutputs.flat();
      for (const ar of aotResults) {
        const existing = outcomesByPath.get(ar.relPath);
        const normAotErr = normalizeError(ar.status, ar.rawError);
        if (existing) {
          existing.aotStatus = ar.status;
          existing.aotError = normAotErr;
          existing.aotRawError = ar.rawError;
          existing.aotDurationMs = ar.durationMs;
          existing.miscompile = existing.status === "pass" && ar.status !== "pass";
        } else {
          const tc = sample.find((t) => t.relPath === ar.relPath)!;
          outcomesByPath.set(ar.relPath, {
            path: ar.relPath,
            area: tc.area,
            status: ar.status,
            phase: ar.phase,
            error: normAotErr,
            rawError: ar.rawError,
            durationMs: ar.durationMs,
            includes: tc.meta.includes,
            features: tc.meta.features,
            flags: tc.meta.flags,
            negative: tc.meta.negative,
            aotStatus: ar.status,
            aotError: normAotErr,
            aotRawError: ar.rawError,
            aotDurationMs: ar.durationMs,
            miscompile: false,
          });
        }
      }
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }

  // Write full JSONL results
  mkdirSync(dirname(opts.resultsPath), { recursive: true });
  const sortedOutcomes = [...outcomesByPath.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
  const jsonlStream = createWriteStream(opts.resultsPath, { encoding: "utf8" });
  for (const o of sortedOutcomes) {
    jsonlStream.write(JSON.stringify(o) + "\n");
  }
  await new Promise<void>((res) => jsonlStream.end(res));

  // Build area summary table
  interface AreaStats {
    total: number;
    pass: number;
    fail: number;
    refused: number;
    timeout: number;
    crash: number;
  }
  const emptyStats = (): AreaStats => ({ total: 0, pass: 0, fail: 0, refused: 0, timeout: 0, crash: 0 });
  const addStat = (st: AreaStats, status: Status) => {
    st.total++;
    if (status === "pass") st.pass++;
    else if (status === "fail") st.fail++;
    else if (status === "compile-refused") st.refused++;
    else if (status === "timeout") st.timeout++;
    else if (status === "crash") st.crash++;
  };

  const areaStats = new Map<string, AreaStats>();
  const topStats = new Map<string, AreaStats>();
  const grandTotal = emptyStats();

  for (const o of sortedOutcomes) {
    let as = areaStats.get(o.area);
    if (!as) {
      as = emptyStats();
      areaStats.set(o.area, as);
    }
    addStat(as, o.status);

    const top = o.area.split("/")[0]!;
    let ts = topStats.get(top);
    if (!ts) {
      ts = emptyStats();
      topStats.set(top, ts);
    }
    addStat(ts, o.status);
    addStat(grandTotal, o.status);
  }

  console.log("\n=== Contract Exclusions ===");
  for (const r of rules) {
    const c = excludedByRule.get(r.id) ?? 0;
    if (c > 0) console.log(`  [${r.clause}] ${padRight(r.id, 30)} ${padLeft(String(c), 6)}  (${r.reason})`);
  }

  console.log(`\n=== Summary by Area (${opts.engine === "aot" ? "AOT Sample" : "MIR VM"}) ===`);
  console.log(
    `${padRight("Area", 40)} ${padLeft("Total", 6)} ${padLeft("Pass", 6)} ${padLeft("Rate", 7)} ${padLeft("Fail", 6)} ${padLeft("Refused", 7)} ${padLeft("Timeout", 7)} ${padLeft("Crash", 5)}`
  );
  console.log("-".repeat(90));
  const printRow = (name: string, st: AreaStats) => {
    const pct = st.total > 0 ? ((st.pass / st.total) * 100).toFixed(1) + "%" : "0.0%";
    console.log(
      `${padRight(name, 40)} ${padLeft(String(st.total), 6)} ${padLeft(String(st.pass), 6)} ${padLeft(pct, 7)} ${padLeft(String(st.fail), 6)} ${padLeft(String(st.refused), 7)} ${padLeft(String(st.timeout), 7)} ${padLeft(String(st.crash), 5)}`
    );
  };
  for (const [area, st] of [...areaStats.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    printRow(area, st);
  }
  console.log("-".repeat(90));
  for (const top of ["language", "built-ins"]) {
    const st = topStats.get(top);
    if (st) printRow(`TOTAL ${top}`, st);
  }
  printRow("TOTAL ALL", grandTotal);

  // Harness / includes blockers report
  const includeFails = new Map<string, number>();
  const featureFails = new Map<string, number>();
  for (const o of sortedOutcomes) {
    if (o.status === "pass") continue;
    for (const inc of o.includes) {
      includeFails.set(inc, (includeFails.get(inc) ?? 0) + 1);
    }
    for (const ft of o.features) {
      featureFails.set(ft, (featureFails.get(ft) ?? 0) + 1);
    }
  }
  console.log("\n=== Top Harness Includes Blocking Failing Tests ===");
  for (const [inc, count] of [...includeFails.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)) {
    console.log(`  ${padLeft(String(count), 6)}  harness/${inc}`);
  }
  console.log("\n=== Top Language Features Blocking Failing Tests ===");
  for (const [ft, count] of [...featureFails.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15)) {
    console.log(`  ${padLeft(String(count), 6)}  ${ft}`);
  }

  // AOT sample & miscompile report
  const miscompiles: TestOutcome[] = [];
  if (opts.engine === "both" || opts.engine === "aot") {
    const aotStats = emptyStats();
    let vmPassCount = 0;
    for (const o of sortedOutcomes) {
      if (o.aotStatus === undefined) continue;
      addStat(aotStats, o.aotStatus);
      if (o.status === "pass") vmPassCount++;
      if (o.miscompile) miscompiles.push(o);
    }
    console.log("\n=== AOT Stratified Sample ===");
    printRow("AOT sample", aotStats);
    if (opts.engine === "both") {
      console.log(
        `  VM pass within sample: ${vmPassCount}/${aotStats.total} | Miscompiles (VM pass, AOT non-pass): ${miscompiles.length}`
      );
    }
    if (miscompiles.length > 0) {
      console.log("\n=== MISCOMPILES (VM PASS -> AOT FAIL) ===");
      for (const m of miscompiles.slice(0, 50)) {
        console.log(`  [${m.aotStatus}] ${m.path}`);
        console.log(`      ${m.aotRawError || m.aotError}`);
      }
      if (miscompiles.length > 50) {
        console.log(`  ... and ${miscompiles.length - 50} more (see ${relative(REPO_ROOT, opts.resultsPath)})`);
      }
    }
  }

  // Failure groups by normalized error message
  const groups = new Map<string, { count: number; example: string }>();
  for (const o of sortedOutcomes) {
    if (o.status === "pass") continue;
    const key = o.error || `${o.status}: <unknown>`;
    const g = groups.get(key);
    if (g) g.count++;
    else groups.set(key, { count: 1, example: o.path });
  }
  const topGroups = [...groups.entries()].sort((a, b) => b[1].count - a[1].count);
  console.log(`\n=== Top ${opts.topGroups} Failure Groups (of ${topGroups.length} unique) ===`);
  for (let i = 0; i < Math.min(opts.topGroups, topGroups.length); i++) {
    const [errMsg, info] = topGroups[i]!;
    console.log(`  ${padLeft(String(i + 1), 2)}. ${padLeft(String(info.count), 6)}  ${errMsg}`);
    console.log(`            e.g. ${info.example}`);
  }

  const totalSec = ((performance.now() - tStart) / 1000).toFixed(1);
  console.log(`\nFull JSONL results: ${relative(REPO_ROOT, opts.resultsPath)} (${totalSec}s)`);

  // Ratchet update or verification
  const isFullRun = opts.filter === null && opts.limit === null && (opts.engine === "both" || opts.engine === "vm");
  const currentVmFailures = sortedOutcomes.filter((o) => o.status !== "pass").map((o) => o.path);
  const currentMiscompiles = miscompiles.map((m) => m.path);

  if (opts.update) {
    if (!isFullRun) {
      console.error("--update requires a full run (no --filter, no --limit, engine=both|vm).");
      process.exit(2);
    }
    writeKnownFailures(currentVmFailures, currentMiscompiles);
    console.log(
      `Updated test262/known-failures/: ${currentVmFailures.length} VM failures, ${currentMiscompiles.length} AOT miscompiles.`
    );
    return;
  }

  if (opts.noRatchet || !isFullRun) {
    if (!isFullRun && !opts.noRatchet) {
      console.log("Ratchet check skipped (filtered/limited/aot-only run).");
    }
    return;
  }

  const known = loadKnownFailures();
  const currentFailSet = new Set(currentVmFailures);
  const currentMiscompileSet = new Set(currentMiscompiles);

  const vmRegressions = currentVmFailures.filter((p) => !known.vm.has(p));
  const vmFixed = [...known.vm].filter((p) => !currentFailSet.has(p) && outcomesByPath.has(p));
  const vmStale = [...known.vm].filter((p) => !outcomesByPath.has(p));

  const aotRegressions =
    opts.engine === "both" ? currentMiscompiles.filter((p) => !known.aotMiscompiles.has(p)) : [];
  const aotFixed =
    opts.engine === "both"
      ? [...known.aotMiscompiles].filter((p) => !currentMiscompileSet.has(p))
      : [];

  let failed = false;
  if (vmRegressions.length > 0) {
    failed = true;
    console.error(`\nRATCHET FAIL: ${vmRegressions.length} unlisted VM failure(s) (regressions):`);
    for (const p of vmRegressions.slice(0, 30)) {
      console.error(`  + ${p}  (${outcomesByPath.get(p)?.error})`);
    }
    if (vmRegressions.length > 30) console.error(`  ... and ${vmRegressions.length - 30} more`);
  }
  if (aotRegressions.length > 0) {
    failed = true;
    console.error(`\nRATCHET FAIL: ${aotRegressions.length} unlisted AOT miscompile(s) (VM pass -> AOT fail):`);
    for (const p of aotRegressions.slice(0, 30)) {
      console.error(`  + ${p}  (${outcomesByPath.get(p)?.aotError})`);
    }
  }

  if (vmFixed.length > 0) {
    if (opts.strictRatchet) {
      failed = true;
      console.error(
        `\nRATCHET FAIL (--strict-ratchet): ${vmFixed.length} listed failure(s) now PASS — run \`bun scripts/test262.ts --update\` to shrink the list:`
      );
    } else {
      console.log(
        `\nRATCHET IMPROVEMENT: ${vmFixed.length} listed VM failure(s) now PASS (not failing PR check; maintainer runs \`--update\` on main):`
      );
    }
    for (const p of vmFixed.slice(0, 20)) console.log(`  - ${p}`);
    if (vmFixed.length > 20) console.log(`  ... and ${vmFixed.length - 20} more`);
  }
  if (aotFixed.length > 0) {
    if (opts.strictRatchet) {
      failed = true;
      console.error(
        `\nRATCHET FAIL (--strict-ratchet): ${aotFixed.length} listed AOT miscompile(s) are now fixed — run \`--update\` to shrink the list:`
      );
    } else {
      console.log(
        `\nRATCHET IMPROVEMENT: ${aotFixed.length} listed AOT miscompile(s) are now fixed:`
      );
    }
    for (const p of aotFixed.slice(0, 20)) console.log(`  - ${p}`);
  }
  if (vmStale.length > 0) {
    if (opts.strictRatchet) {
      failed = true;
      console.error(
        `\nRATCHET FAIL (--strict-ratchet): ${vmStale.length} stale path(s) in known-failures no longer in active corpus — run \`--update\`.`
      );
    } else {
      console.log(
        `\nRATCHET NOTE: ${vmStale.length} stale path(s) in known-failures no longer in active corpus.`
      );
    }
  }

  if (failed) {
    process.exit(1);
  }
  console.log(
    `\nRATCHET OK: ${grandTotal.pass}/${grandTotal.total} VM pass (${currentVmFailures.length} failures, ${vmFixed.length} newly passing, ${currentMiscompiles.length} AOT miscompiles).`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
