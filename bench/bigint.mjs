import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const source = `
function hash(bytes) {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < bytes.length; i++) {
    h = BigInt.asUintN(64, (h ^ BigInt(bytes[i])) * 0x100000001b3n);
  }
  return h;
}
function factorial(n) {
  let p = 1n;
  for (let i = 2n; i <= n; i++) p *= i;
  return p;
}
const bytes = new Uint8Array(65536);
for (let i=0;i<bytes.length;i++) bytes[i] = (i*73+19)&255;
const t0 = monotonicNs();
const digest = hash(bytes);
const t1 = monotonicNs();
const result = factorial(450n);
const t2 = monotonicNs();
const factor = 2n ** 4096n;
const t3 = monotonicNs();
let product = 1n;
for (let i = 0; i < 15; i++) product *= factor;
const t4 = monotonicNs();
let decimal = "";
let count = 0;
for (let i = 0; i < 1000; i++) {
  decimal = factor.toString();
  count += decimal.length;
}
const t5 = monotonicNs();
console.log(digest.toString(16), String(result), product.toString(16), decimal, count, t1-t0, t2-t1, t4-t3, t5-t4);
`;
mkdirSync("target", {recursive: true});
writeFileSync("target/bigint.ts", 'import { monotonicNs } from "vein:time";\n'+source);
writeFileSync("target/bigint.mjs", 'function monotonicNs(){return Number(process.hrtime.bigint());}\n'+source);
execFileSync("target/vein", ["build","target/bigint.ts","-o","target/bigint"], {stdio:"inherit"});
let expected;
const names = ["fnv1a64-64KiB", "450!", "multiply-2^4096-15", "decimal-2^4096-1000"];
const times = [names.map(() => []), names.map(() => [])];
for (let i = 0; i < 7; i++) {
  for (const j of i % 2 ? [1, 0] : [0, 1]) {
    const out = execFileSync(j ? process.execPath : "./target/bigint", j ? ["target/bigint.mjs"] : [], {encoding:"utf8"}).trim().split(" ");
    const elapsed = out.splice(-names.length);
    const checksum = out.join(":");
    expected ??= checksum;
    if (checksum !== expected || out[1].length !== 1001 || out[4] !== "1234000") throw Error("BigInt result mismatch");
    elapsed.forEach((ns, k) => times[j][k].push(Number(ns)/1e6));
  }
}
console.log("workload,vein_ms,node_ms");
for (const [i, name] of names.entries()) {
  console.log([name, ...times.map(t => t[i].sort((a,b) => a-b)[3].toFixed(4))].join(","));
}
