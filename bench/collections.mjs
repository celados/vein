// Map and Set with 1e6 entries: the same source in Vein and Node, alternating, median of five runs.
//   node bench/collections.mjs
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const N = 1_000_000;
const numbers = `const m = new Map<number, number>(); for (let i = 0; i < ${N}; i++) m.set(i, i);`;
const keys = `const keys: string[] = []; for (let i = 0; i < ${N}; i++) keys.push("key" + i);`;
const strings = `${keys} const m = new Map<string, number>(); for (let i = 0; i < ${N}; i++) m.set(keys[i], i);`;
const tests = [
  ["number-insert", "", `const m = new Map<number, number>(); for (let i = 0; i < ${N}; i++) m.set(i, i); sum += m.size;`],
  ["number-lookup", numbers, `for (let i = 0; i < ${N}; i++) sum += m.get(i)!;`],
  ["number-forEach", numbers, "m.forEach((v, k) => { sum += v + k; });"],
  ["number-for-of", numbers, "for (const [k, v] of m) sum += k + v;"],
  ["number-values", numbers, "for (const v of m.values()) sum += v;"],
  ["string-insert", keys, `const m = new Map<string, number>(); for (let i = 0; i < ${N}; i++) m.set(keys[i], i); sum += m.size;`],
  ["string-lookup", strings, `for (let i = 0; i < ${N}; i++) sum += m.get(keys[i])!;`],
  ["string-for-of", strings, "for (const [k, v] of m) sum += k.length + v;"],
  ["set-has", `const s = new Set<number>(); for (let i = 0; i < ${N}; i++) s.add(i * 3);`, `for (let i = 0; i < ${N}; i++) if (s.has(i)) sum++;`],
];
const source = tests.map(([name, setup, body], i) => `
function bench${i}() {
  ${setup}
  let sum = 0;
  for (let r = 0; r < 2; r++) { ${body} }
  const start = monotonicNs();
  for (let r = 0; r < 3; r++) { ${body} }
  console.log("${name}", sum, (monotonicNs() - start) / 3);
}
bench${i}();
`).join("");
mkdirSync("target", { recursive: true });
writeFileSync("target/collections.ts", 'import { monotonicNs } from "vein:time";\n' + source);
writeFileSync("target/collections-node.ts", "function monotonicNs() { return Number(process.hrtime.bigint()); }\n" + source);
execFileSync("target/vein", ["build", "target/collections.ts", "-o", "target/collections"], { stdio: "inherit" });

const samples = tests.map(() => [[], []]);
const sums = [];
for (let round = 0; round < 5; round++) {
  for (const [engine, cmd] of [["target/collections"], [process.execPath, "target/collections-node.ts"]].entries()) {
    const lines = execFileSync(cmd[0], cmd.slice(1), { encoding: "utf8" }).trim().split("\n");
    lines.forEach((line, i) => {
      const [name, sum, ns] = line.split(" ");
      if (name !== tests[i][0] || (sums[i] ??= sum) !== sum) throw new Error(`${name}: ${sum} differs from ${sums[i]}`);
      samples[i][engine].push(Number(ns) / 1e6);
    });
  }
}
const median = (xs) => xs.sort((a, b) => a - b)[xs.length >> 1];
console.log("| 1e6 entries | Vein ms | Node ms | ratio |\n|---|---:|---:|---:|");
tests.forEach(([name], i) => {
  const [vein, node] = samples[i].map(median);
  console.log(`| ${name} | ${vein.toFixed(1)} | ${node.toFixed(1)} | ${(vein / node).toFixed(2)} |`);
});
