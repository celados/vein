#!/usr/bin/env bun
// Builds circuit.ts for every engine, checks that the results match, then measures interleaved runs.
// Usage: bun run.ts [--rounds N] [--update-frames N] [--render-frames N]
// Needs VEIN, VEIN_WORKSPACE and TSN (absolute paths). See docs/embedding.md.
import { $ } from "bun";
import { parseArgs } from "node:util";

type Engine = "jsc" | "jsc-nojit" | "tsn" | "vein" | "baseline";
type Sample = {
  engine: Engine; mode: string; frames: number; initMs: number;
  meanUs: number; p50Us: number; p95Us: number; p99Us: number; maxUs: number;
  peakRssMiB: number; adapter: string;
};

const ENGINES = ["jsc", "tsn", "vein"] as const;
// The same binary as "jsc" without the JIT entitlement, as in a sandboxed or iOS host.
const MEASURED = [...ENGINES, "jsc-nojit"] as const;
const TOLERANCE = 1e-5;
const EQUIVALENCE_FRAMES = 60;
const { values: options } = parseArgs({
  options: {
    rounds: { type: "string", default: "5" },
    "update-frames": { type: "string", default: "20000" },
    "render-frames": { type: "string", default: "600" },
  },
});
const rounds = Number(options.rounds);

$.cwd(import.meta.dir);
const out = `${import.meta.dir}/target/circuit`;
await $`mkdir -p ${out}`;
const replay = `${out}/vein.bin`;

async function build(engine: Engine): Promise<number> {
  const features = engine === "baseline" ? [] : ["--features", engine];
  const log = await $`cargo build --release --message-format=json ${features}`.quiet();
  const messages = log.stdout.toString().trim().split("\n").map((line) => JSON.parse(line));
  const binary = messages.find((m) => m.executable)?.executable;
  await $`cp ${binary} ${out}/${engine}`;
  if (engine === "jsc") {
    await $`cp ${binary} ${out}/jsc-nojit`;
    // On Apple silicon JavaScriptCore only interprets unless the host carries this entitlement.
    await $`codesign --force --sign - --entitlements jit.entitlements ${out}/jsc`.quiet();
  }
  const script = messages.find((m) => m.reason === "build-script-executed" && m.package_id.includes("threert"));
  const archive = Bun.file(`${script?.out_dir}/libcircuit.a`);
  return (await archive.exists()) ? archive.size : 0;
}

/** Splits a dump into its geometry and frame floats. */
async function readDump(engine: Engine): Promise<{ geometry: Float32Array; draws: Uint32Array; frames: Float32Array }> {
  const bytes = await Bun.file(`${out}/${engine}.bin`).arrayBuffer();
  const [vertices, draws] = new Uint32Array(bytes, 0, 2);
  const body = 16 + vertices * 4;
  return {
    geometry: new Float32Array(bytes, 16, vertices),
    draws: new Uint32Array(bytes, body, draws),
    frames: new Float32Array(bytes, body + draws * 4),
  };
}

function maxDifference(a: Float32Array | Uint8Array | Uint32Array, b: typeof a): number {
  if (a.length !== b.length) return Infinity;
  let max = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    // `!(d <= max)` keeps NaN, so a NaN on either side fails the comparison.
    if (!(d <= max)) max = d;
  }
  return max;
}

async function checkEquivalence(): Promise<string[]> {
  for (const engine of ENGINES) {
    await $`${out}/${engine} dump ${EQUIVALENCE_FRAMES} ${out}/${engine}.bin ${out}/${engine}.ppm`;
  }
  const reference = await readDump("jsc");
  const pixels = await Bun.file(`${out}/jsc.ppm`).bytes();
  const lit = pixels.subarray(16).reduce((n, v) => n + (v > 64 ? 1 : 0), 0) / (pixels.length - 16);
  if (lit < 0.05) throw new Error(`offscreen frame looks empty: ${(lit * 100).toFixed(1)}% lit`);
  const rows = [];
  for (const engine of ["tsn", "vein"] as const) {
    const dump = await readDump(engine);
    const floats = Math.max(maxDifference(reference.geometry, dump.geometry), maxDifference(reference.frames, dump.frames));
    const draws = maxDifference(reference.draws, dump.draws);
    const image = maxDifference(pixels, await Bun.file(`${out}/${engine}.ppm`).bytes());
    if (!(floats <= TOLERANCE) || draws !== 0 || !(image <= 2)) {
      throw new Error(`${engine} differs from jsc: floats ${floats}, draws ${draws}, pixels ${image}`);
    }
    rows.push(`| ${engine} vs jsc | ${reference.frames.length} | ${floats.toExponential(2)} | ${image} / 255 |`);
  }
  return rows;
}

const median = (values: number[]): number => values.toSorted((a, b) => a - b)[values.length >> 1];

async function measure(mode: "update" | "render", engines: readonly Engine[], warmup: number, frames: number) {
  const samples = new Map<Engine, Sample[]>(engines.map((engine) => [engine, []]));
  for (let round = 0; round < rounds; round++) {
    // Rotating the order spreads thermal and clock drift over every engine.
    for (let i = 0; i < engines.length; i++) {
      const engine = engines[(i + round) % engines.length];
      const run = await $`${out}/${engine} ${mode} ${warmup} ${frames}`.env({ ...process.env, CIRCUIT_REPLAY: replay }).quiet();
      samples.get(engine)!.push(JSON.parse(run.stdout.toString()));
    }
  }
  return engines.map((engine) => {
    const runs = samples.get(engine)!;
    const pick = (key: "initMs" | "meanUs" | "p50Us" | "p95Us" | "p99Us" | "maxUs" | "peakRssMiB") => median(runs.map((r) => r[key]));
    return {
      engine, adapter: runs[0].adapter, runs,
      initMs: pick("initMs"), meanUs: pick("meanUs"), p50Us: pick("p50Us"), p95Us: pick("p95Us"),
      p99Us: pick("p99Us"), maxUs: pick("maxUs"), peakRssMiB: pick("peakRssMiB"),
    };
  });
}

const table = (head: string[], rows: string[][]): string =>
  [head, head.map((_, i) => (i ? "---:" : "---")), ...rows].map((r) => `| ${r.join(" | ")} |`).join("\n");

const archives: Partial<Record<Engine, number>> = {};
for (const engine of ["baseline", ...ENGINES] as const) archives[engine] = await build(engine);
const equivalence = await checkEquivalence();
const update = await measure("update", MEASURED, 5000, Number(options["update-frames"]));
const speed = (engine: Engine) => update.find((s) => s.engine === engine)!.meanUs;
if (speed("jsc") * 3 > speed("jsc-nojit")) throw new Error("the JSC JIT looks inactive, so the comparison is unfair");
const render = await measure("render", ["baseline", ...MEASURED], 120, Number(options["render-frames"]));

const kib = (bytes: number) => (bytes / 1024).toLocaleString("en-US", { maximumFractionDigits: 0 });
const binary = (engine: Engine) => Bun.file(`${out}/${engine}`).size;
const report = [
  `Adapter: ${render[0].adapter}. Medians of ${rounds} interleaved rounds.`,
  "### Equivalence",
  ["| Pair | Floats compared | Max difference | Max pixel difference |", "| --- | ---: | ---: | ---: |", ...equivalence].join("\n"),
  "### Scene update and host call",
  table(["Engine", "Updates/s", "Mean µs", "p50 µs", "p95 µs", "p99 µs", "Max µs", "Init ms", "Peak RSS MiB"],
    update.map((s) => [s.engine, Math.round(1e6 / s.meanUs).toLocaleString("en-US"), ...[s.meanUs, s.p50Us, s.p95Us, s.p99Us, s.maxUs, s.initMs, s.peakRssMiB].map((n) => n.toFixed(1))])),
  "### 1080p offscreen render",
  table(["Engine", "Avg FPS", "p50 FPS", "p99 tail FPS", "Mean ms", "p50 ms", "p99 ms", "Peak RSS MiB"],
    render.map((s) => [s.engine, ...[1e6 / s.meanUs, 1e6 / s.p50Us, 1e6 / s.p99Us].map((n) => n.toFixed(0)), ...[s.meanUs, s.p50Us, s.p99Us].map((n) => (n / 1e3).toFixed(3)), s.peakRssMiB.toFixed(1)])),
  "### Artifact size",
  table(["Engine", "Archive KiB", "Stripped host KiB", "Added to baseline KiB"],
    (["baseline", ...ENGINES] as const).map((e) => [e, archives[e] ? kib(archives[e]!) : "none", kib(binary(e)), kib(binary(e) - binary("baseline"))])),
].join("\n\n");

await Bun.write(`${out}/results.json`, JSON.stringify({ archives, update, render }, null, 2));
await Bun.write(`${out}/results.md`, report + "\n");
console.log(report);
