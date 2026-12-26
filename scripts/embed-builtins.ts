// Regenerates vein/src/fe_builtin_sources.blood from vein/builtins/*.ts.
//   node scripts/embed-builtins.ts          write the file
//   node scripts/embed-builtins.ts --check  fail when it is stale
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(root, "vein/builtins");
const outPath = join(root, "vein/src/fe_builtin_sources.blood");

const files = readdirSync(srcDir)
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".d.ts"))
  .sort();

const list = (xs: string[]) => `[${xs.join(", ")}]`;

let index = "";
let texts = "";
for (const file of files) {
  const name = file.slice(0, -3);
  const text = readFileSync(join(srcDir, file), "utf8");
  if (text.includes("\"##")) throw new Error(`${file}: the sequence "## cannot be embedded`);
  const globals = [...text.matchAll(/^export (?:async )?(?:class|function|const|let) (\w+)/gm)].map((m) => `"${m[1]}"`);
  const members: string[] = [];
  let target = "";
  for (const line of text.split("\n")) {
    const open = line.match(/^\$extend\("([^"]+)", \{$/);
    if (open) target = open[1];
    else if (line === "});") target = "";
    else if (target) {
      const m = line.match(/^  (?:async |get |set )?(\w+)[(<:]/);
      if (m && !members.includes(`("${target}", "${m[1]}")`)) members.push(`("${target}", "${m[1]}")`);
    }
  }
  index += `        BuiltinSource {\n            name: "${name}",\n            globals: ${list(globals)},\n            members: ${list(members)},\n        },\n`;
  texts += `    if name == "${name}" {\n        return r##"${text}"##\n    }\n`;
}

const out = `namespace vein.fe

/// Names one embedded built-in source provides, so that only sources a program needs are parsed.
pub struct BuiltinSource {
    pub name: str
    pub globals: Vec<str>
    /// \`(target, member)\` pairs added by \`$extend\`.
    pub members: Vec<(str, str)>
}

/// Lists the embedded built-in sources. Generated from \`vein/builtins\` by \`scripts/embed-builtins.ts\`.
pub fn builtin_index() -> Vec<BuiltinSource> {
    [
${index}    ]
}

/// Returns the text of an embedded built-in source, or an empty string for an unknown name.
pub fn builtin_source_text(name: str) -> str {
${texts}    ""
}
`;

if (process.argv.includes("--check")) {
  if (readFileSync(outPath, "utf8") !== out) {
    console.error("vein/src/fe_builtin_sources.blood is stale; run node scripts/embed-builtins.ts");
    process.exit(1);
  }
} else {
  writeFileSync(outPath, out);
}
