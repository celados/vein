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
console.log(digest.toString(16), String(result), t1-t0, t2-t1);
`;
mkdirSync("target", {recursive: true});
writeFileSync("target/bigint.ts", 'import { monotonicNs } from "vein:time";\n'+source);
writeFileSync("target/bigint.mjs", 'function monotonicNs(){return Number(process.hrtime.bigint());}\n'+source);
execFileSync("target/vein", ["build","target/bigint.ts","-o","target/bigint"], {stdio:"inherit"});
let expected;
const times = [[[],[]],[[],[]]];
for(let i=0; i<7; i++) {
  for(const j of i%2 ? [1,0] : [0,1]) {
    const [hash, digits, fnv, fact] = execFileSync(j ? process.execPath : "./target/bigint", j ? ["target/bigint.mjs"] : [], {encoding:"utf8"}).trim().split(" ");
    expected ??= hash+":"+digits;
    if(hash+":"+digits !== expected) throw Error("BigInt result mismatch");
    times[j][0].push(Number(fnv)/1e6);
    times[j][1].push(Number(fact)/1e6);
  }
}
console.log("workload,vein_ms,node_ms");
for (const [i,name] of ["fnv1a64-64KiB","450!"].entries()) {
  console.log([name,...times.map(t=>t[i].sort((a,b)=>a-b)[3].toFixed(3))].join(","));
}
