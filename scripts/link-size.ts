#!/usr/bin/env bun
// Inspect a Darwin -dead_strip link. Run from the repository root.
// bun scripts/link-size.ts entry.ts [parse_f64_bytes prof_emit_table ...]
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function moduleOf(symbol: string): string {
  if (symbol.startsWith("_blood$std.rt.")) return "std.rt";
  if (symbol.startsWith("_blood$std.")) return "std";
  if (symbol.startsWith("_blood$vein_abi_")) return "vein.abi";
  if (symbol.startsWith("_blood$vein_rt_") || symbol.startsWith("_vein_rt_")) return "vein.rt";
  if (symbol.startsWith("_vein_") || symbol === "_main") return "program";
  return "Blood support / other";
}

function inspect(map: string, file: string) {
  const live = map.split("# Dead Stripped Symbols:")[0];
  const sections = [...live.matchAll(/^(0x\w+)\s+(0x\w+)\s+__TEXT\s+(\w+)/gm)].map(m => ({
    start: Number(m[1]), bytes: Number(m[2]), name: m[3],
  }));
  const code = sections.find(s => s.name === "__text");
  if (!code) throw new Error("missing __TEXT,__text in link map");
  console.log("stripped", statSync(file).size);
  for (const s of sections) console.log(s.name, s.bytes);
  const modules = new Map<string, number>();
  const symbols = [];
  for (const m of live.matchAll(/^(0x\w+)\s+(0x\w+)\s+\[\s*\d+\] (.+)$/gm)) {
    const address = Number(m[1]);
    if (address < code.start || address >= code.start + code.bytes) continue;
    const bytes = Number(m[2]);
    const name = m[3];
    const mod = moduleOf(name);
    modules.set(mod, (modules.get(mod) ?? 0) + bytes);
    symbols.push({ name, bytes });
  }
  const attributed = symbols.reduce((sum, symbol) => sum + symbol.bytes, 0);
  if (attributed < code.bytes) modules.set("alignment / unattributed", code.bytes - attributed);
  console.log("\n__text bytes by module");
  for (const [mod, size] of [...modules].sort((a, b) => b[1] - a[1])) console.log(size, mod);
  console.log("\n__text bytes by symbol");
  for (const s of symbols.sort((a, b) => b.bytes - a.bytes)) console.log(s.bytes, s.name);
  return symbols;
}

const [entry, ...queries] = process.argv.slice(2);
if (!entry || process.platform !== "darwin") throw new Error("usage on macOS: bun scripts/link-size.ts entry.ts [symbol ...]");
const dir = mkdtempSync(join(tmpdir(), "vein-link-"));
try {
  const file = join(dir, "app");
  const map = join(dir, "link.map");
  // Capture the exact ordered inputs, including the selected runtime archive.
  // A fresh cache ensures even a repeated invocation goes through the linker.
  const clang = execFileSync("which", ["clang"], { encoding: "utf8" }).trim();
  writeFileSync(join(dir, "clang"), `#!/bin/sh
case " $* " in
  *" -Wl,-dead_strip "*) printf '%s\\0' "$@" > "$LINK_MAP.args"
      set -- "$@" -Xlinker -map -Xlinker "$LINK_MAP" ;;
esac
exec "$CLANG_PATH" "$@"
`, { mode: 0o755 });
  execFileSync("target/vein", ["build", entry, "--cache-dir", dir, "--no-strip", "-o", file], {
    env: { ...process.env, PATH: dir + ":" + process.env.PATH, CLANG_PATH: clang, LINK_MAP: map },
    stdio: "inherit",
  });
  execFileSync("strip", ["-x", file]);
  const symbols = inspect(readFileSync(map, "utf8"), file);
  if (queries.length) {
    const args = readFileSync(map + ".args", "utf8").split("\0").slice(0, -1);
    for (const query of queries) {
      const matches = symbols.filter(s => s.name.includes(query));
      if (!matches.length) throw new Error("no live code matched " + query);
      for (const s of matches) args.push("-Xlinker", "-why_live", "-Xlinker", s.name);
    }
    execFileSync(clang, args, { stdio: "inherit" });
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
