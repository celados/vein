import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

// Generate identical bodies, changing only the monotonic clock adapter.
const tests = [];
function add(name, setup, body, count = 1) {
  tests.push({ name, setup, body, count });
}
for (const n of [10000, 20000, 40000]) {
  add("append-" + n, "", `let s = ""; for (let i=0; i<${n}; i++) s += "abcdefghij"; sum += s.length + s.charCodeAt(s.length - 1);`, 5);
}
add("short", 'const a = ["ab","cd"];', 'sum += (a[r & 1] + "xyz").charCodeAt(0);', 100000);
for (const n of [1000, 2000]) {
  add("join-" + n, `const a=[]; for(let i=0;i<${n};i++) a.push("abcdef");`, 'sum += a.join("-").length;', 10);
  const parts = n / 25;
  add("template-" + parts, 'const x="abcdefghij";', 'sum += (`' + '${x}-'.repeat(parts) + '`).length;', 200);
  const input = `const s = "AbCd:".repeat(${n});`;
  for (const [name, expr, count] of [
    ["split", 's.split(":").length', 10],
    ["replace", 's.replace(":", "x").length', 100],
    ["replaceAll", 's.replaceAll(":", "x").length', 1],
    ["repeat", "s.repeat(4).length", 100],
    ["slice", "s.slice(1, -1).length", 500],
    ["indexOf", 's.indexOf("z")', 500],
    ["lower", "s.toLowerCase().length", 100],
  ]) add(name + "-" + n, input, "sum += " + expr + ";", count);
  for (const [kind, chunk] of [["ascii","abcd"],["unicode","文é中ß"]]) {
    for (const [name, expr] of [["charCodeAt","s.charCodeAt(i)"],["index","s[i].length"]]) {
      add(name + "-" + kind + "-" + n, `const s = "${chunk}".repeat(${n});`, `for(let i=0;i<s.length;i++) sum += ${expr};`, 2);
    }
  }
  add("nested-" + n, `const a=[]; for(let i=0;i<${n};i++) a.push({key:{id:i,ok:true}});`, "sum += JSON.stringify(a).length;", 3);
  add("numbers-" + n, `const a=[]; for(let i=0;i<${n};i++) a.push(i);`, "sum += JSON.stringify(a).length;", 5);
  add("long-" + n, `const s="A\\n12345678".repeat(${n}*10);`, "sum += JSON.stringify(s).length;", 5);
}
const fields = `
  const rows = [];
  for (let i = 0; i < 2000; i++) {
    rows.push({ id: i, name: "some example name", active: true, score: i * 2, tag: "bench", group: "group number " + i });
  }`;
add("six-fields", fields, "sum += JSON.stringify(rows).length;", 100);
add("pretty", fields, "sum += JSON.stringify(rows, null, 2).length;", 100);
add("parse-rows", fields + "const json=JSON.stringify(rows);", "sum += JSON.parse(json).length;", 10);
add("class", `
  class Row {
    id; name; active; score; tag; group;
    constructor(i) {
      this.id = i; this.name = "some example name"; this.active = true;
      this.score = i * 2; this.tag = "bench"; this.group = "group number " + i;
    }
  }
  const rows = [];
  for (let i = 0; i < 2000; i++) rows.push(new Row(i));
`, "sum += JSON.stringify(rows).length;", 100);
for (const mb of [1,10]) {
  add("parse-" + mb + "MB", `const row = "a".repeat(997); const a=[]; for(let i=0;i<${mb*1000};i++) a.push(row); const s=JSON.stringify(a);`, "sum += JSON.parse(s).length;");
}
if (process.argv.includes("--properties")) {
  const workloads = tests.filter(({ name }) => /^(nested|numbers|long|six-fields|class|pretty)/.test(name));
  tests.splice(0, tests.length, ...workloads);
  add("get", "const o={x:1};", "sum+=o.x;", 500000);
  add("set", "const o={x:1};", "o.x=r;", 150000);
  add("add", "const o={x:1};", "const a={};a.x=r;sum+=a.x;", 30000);
}
const source = tests.map(({name,setup,body,count},i) => `
function bench${i}() {
  ${setup}
  let sum = 0;
  const start = monotonicNs();
  for(let r = 0; r < ${count}; r++) { ${body} }
  console.log("${name}", sum, monotonicNs() - start);
}
bench${i}();
`).join("");
mkdirSync("target", { recursive: true });
writeFileSync("target/strings.ts", 'import { monotonicNs } from "vein:time";\n' + source);
writeFileSync("target/strings.mjs", 'function monotonicNs() { return Number(process.hrtime.bigint()); }\n' + source);
execFileSync("target/vein", ["build", "target/strings.ts", "-o", "target/strings"], { stdio: "inherit" });
const samples = tests.map(() => [[], []]);
for (let round = 0; round < 5; round++) {
  for (const [engine, cmd] of [["target/strings"], [process.execPath, "target/strings.mjs"]]) {
    const rows = execFileSync(engine, cmd ? [cmd] : [], { encoding: "utf8" }).trim().split("\n");
    if (rows.length !== tests.length) throw Error(rows.join("\n"));
    rows.forEach((line, i) => {
      const [name, sum, ns] = line.split(" ");
      if (name !== tests[i].name || (tests[i].sum !== undefined && sum !== tests[i].sum)) throw Error("mismatch " + line);
      tests[i].sum = sum;
      samples[i][cmd ? 1 : 0].push(Number(ns) / 1e6);
    });
  }
}
console.log("case,iterations,vein_ms,node_ms");
samples.forEach((pair, i) => console.log([tests[i].name, tests[i].count, ...pair.map(a => a.sort((x,y)=>x-y)[2].toFixed(3))].join(",")));
