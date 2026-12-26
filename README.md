# Vein

**Compile TypeScript ahead of time into a 68 KB native binary—or link it straight into C, C++, and Rust at 2,000 FPS.**

> [!IMPORTANT]
> **Archived on 2026-12-26. Vein was an experiment and is no longer developed.** Numeric code, startup time and memory
> turned out well. Everyday code did not: object literals, destructuring, getters, private fields and many string and
> array methods still take slow general paths. On 36 small tests of such operations, Vein was slower than Node in 35,
> by about 13× on average ([results](docs/benchmarks.md#everyday-operations)). Much of the standard library is missing.
> To compile TypeScript to native programs, look at [tsn](https://github.com/typenoon/tsn).

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Written in Blood](https://img.shields.io/badge/100%25_Pure_Blood-80k_LOC-crimson.svg)](https://github.com/anomalyco/blood)
[![Platform](https://img.shields.io/badge/platform-macOS_arm64_%7C_Linux_x86__64_%2F_arm64-lightgrey.svg)](docs/verification.md)

Vein is a closed-world TypeScript and JavaScript ahead-of-time (AOT) compiler paired with an exact moving generational microkernel runtime (`GenImmix`), written **100% in [Blood](https://github.com/anomalyco/blood)** (`~80,000` LOC, zero Rust crates, zero handwritten C runtime, zero `std.Unsafe` across the entire compiler and ABI).

No V8 snapshot. No bundled bytecode interpreter. No `com.apple.security.cs.allow-jit` entitlement required on iOS or sandboxed desktop apps.

---

## The Numbers Up Front

### 1. Real-Time 3D Engine Embedding — ThreeRT Circuit (1080p WebGPU)

The exact same unmodified TypeScript scene ([`bench/threert_circuit/circuit.ts`](bench/threert_circuit/circuit.ts)—578 animated 3D instances, hierarchical 4×4 matrix transforms, `10,460` `f32` values packed per frame) driving the same Rust + `wgpu` Metal renderer across four engines on an idle Apple M6 (`627,600` floats and final 1920×1080 pixels match JavaScriptCore **bit-for-bit: `0` float diff, `0/255` pixel diff**):

| Engine | Scene Update (`µs`) | p99 (`µs`) | Scene Init (`ms`) | 1080p Offscreen FPS | Update Peak RSS | Needs `allow-jit`? |
|---|---:|---:|---:|---:|---:|:---:|
| JavaScriptCore (4-tier FTL JIT) | 14.7 | 15.3 | 4.6 | 2,116 | 28.1 MiB | **Yes** |
| **Vein (`--staticlib`, Pure AOT)** | **16.0** | **16.3** | **0.9** | **2,074** | **8.8 MiB** | **No** |
| `tsn` (`--staticlib`, AOT) | 59.9 | 64.9 | 0.6 | 1,956 | 10.2 MiB | No |
| JavaScriptCore (iOS / App Sandbox default, no JIT) | 351.5 | 370.1 | 2.6 | 1,260 | 12.3 MiB | No |

- **Within 9% of Apple's FTL JIT** on hot per-frame 3D scene-graph math—with **5.1× faster initialization** and **3.2× less memory**.
- **3.74× faster than `tsn`** on per-frame updates, with a smaller static archive (`2.89 MiB` vs `3.85 MiB`).
- **22.0× faster than JIT-less JavaScriptCore**, where iOS apps, consoles, and hardened desktop sandboxes forbid writable-executable pages.

### 2. Standalone CLI Cold Start, Footprint & Compute

Measured across interleaved alternating rounds on Apple Silicon (`strip -x` native PIE binaries, character-identical stdout):

| Workload | `-O3` C | **Vein AOT** | Bun 1.4 | Node 26 | Vein Advantage |
|---|---:|---:|---:|---:|---|
| **`hello.ts` binary size** | 32.7 KB | **66.6 KB** | runtime | runtime | **`+34 KB` over raw C** |
| **`hello.ts` cold start (p50)** | 2.39 ms | **2.61 ms** | 18.27 ms | 55.39 ms | **`+0.22 ms` over C · `21.2×` faster than Node** |
| **`hello.ts` peak RSS** | 1.33 MB | **1.39 MB** | 13.81 MB | 68.33 MB | **`49.2×` less RAM than Node** |
| **6 numeric benchmarks, geomean (Apple M6)** | — | **1.00× (ref)** | — | 2.62× slower | **`2.62×` faster than Node** (`floatloop` `6.50×`, `intloop` `4.59×`, `sieve` `2.28×`) |
| **WAL SQLite (`2k` inserts + `200` queries)** | — | **19.10 ms** | 31.70 ms | 52.93 ms | **`1.66×` faster than Bun · `2.77×` faster than Node** (`6.16 MB` RSS) |
| **Live HTTP/1.1 + WAL SQLite + gzip service** | — | **1.84 MiB RAM** | ~25 MiB | ~65 MiB | **`288 KB` heap cage + `848 KB` I/O slabs (`vmmap`)** |

Full methodology, hardware configurations, and raw tables live in **[`docs/benchmarks.md`](docs/benchmarks.md)**.

---

## Why Vein Exists

Shipping TypeScript today forces an ugly choice:

1. **Bundle a 70–120 MB JIT runtime** (Node, Bun, Deno, Electron) and pay a 20–60 ms cold-start floor, 50+ MB of baseline RSS per process, and an immediate brick wall on platforms that ban dynamic code generation.
2. **Transpile a toy subset of TypeScript to C** and lose real lexical closures, `async`/`await`, exact moving garbage collection, `TypedArray` subviews, or deterministic exception handling the moment your program looks like real TypeScript.

Vein takes a third path: **compile real TypeScript—closures, classes, `Promise`s, `async`/`await`, `TypedArray`s, `/u` RegExp, ESM + static CJS—under an explicit closed-world contract (`T1–T6`)**.

By sealing built-in prototypes after module startup and forbidding `eval` / `with` / `delete instance.declaredField`, Vein gives an AOT LLVM backend the exact structural proofs a JIT normally waits 10,000 warmup iterations to speculate on—**without breaking a single package (`0 / 28` false positives)** in our real-world npm compatibility audit.

---

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/celados/vein/main/install.sh | sh
vein --version && vein doctor
```

This puts `vein` and its prebuilt runtime archives in `~/.vein` and links `~/.local/bin/vein`. It needs `clang` to link programs, and no Blood toolchain. Pick a release or another location with `--version`, `--dir` and `--bin-dir` (`install.sh --help`); `vein --help` and `vein <command> --help` list every option.

## 30-Second Quickstarts

### 1. Compile TypeScript to a Standalone Native Executable

```sh
# Build the Vein compiler from source (requires Blood v0.0.23+ and Clang 16+)
blood build vein -o target/vein
./target/vein doctor
# => vein doctor: ok (stripped PIE = 68208 bytes, ...)

# Compile any TypeScript entry into a self-contained native binary
cat > hello.ts << 'EOF'
class Vec3 {
  x: number; y: number; z: number;
  constructor(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z; }
  dot(o: Vec3): number { return this.x * o.x + this.y * o.y + this.z * o.z; }
}
console.log(new Vec3(1, 2, 3).dot(new Vec3(4, 5, 6)));
EOF

./target/vein build hello.ts -o hello
./hello   # 32  (68 KB stripped PIE, ~2.6 ms cold start)
```

### 2. Embed TypeScript Inside C, C++, or Rust (`--staticlib`)

Write your game loop, shader math, UI state machine, or plugin logic in TypeScript with zero-copy `TypedArray` callbacks:

```ts
// frame.ts
type VeinHandle = number;
declare function submitTransforms(scene: VeinHandle, matrices: Float32Array): void;

const world = new Float32Array(16);

export function stepFrame(scene: VeinHandle, t: number): void {
  world[0] = Math.cos(t);
  world[5] = 1.0;
  world[10] = Math.sin(t);
  world[15] = 1.0;
  submitTransforms(scene, world); // zero-copy pointer borrow across C ABI
}
```

Compile to a self-contained `.a` archive + `.h` C11 header:

```sh
./target/vein build --staticlib -v frame.ts -o libframe.a
```

Link directly from C11, C++, or Rust:

```c
#include "libframe.h"
#include <stdio.h>

static int on_transforms(void *ctx, uint32_t scene, const float *m, size_t count) {
    printf("scene=%u m[0]=%.3f (%zu floats)\n", scene, m[0], count);
    return 0;
}

int main(void) {
    struct vein_host host = { .ctx = NULL, .host_submitTransforms = on_transforms };
    if (vein_embed_init(&host) != VEIN_OK) return 1;
    vein_export_stepFrame(1, 0.5);
    vein_embed_close();
    return 0;
}
```

Runnable C11 and zero-dependency Rust hosts live in **[`examples/embed/`](examples/embed/)**; full ABI and adaptive GC nursery documentation is in **[`docs/embedding.md`](docs/embedding.md)**.

### 3. Native HTTP/1.1 + WAL SQLite + `/u` RegExp + Gzip in 1.84 MiB RAM

Vein ships batteries-included native modules (`vein:sqlite`, `vein:http`, `vein:time`, `vein:zlib`) backed by pure Blood packages—dead-stripped per subsystem so you only pay for the symbols you import:

```sh
# 1.55 MiB native CLI log analyzer (/u RegExp + timezone formatting + gzip roundtrip)
./target/vein build examples/cli_log_analyzer.ts -o target/cli_log_analyzer
./target/cli_log_analyzer --tz-offset 28800 --filter 'INFO|ERROR'

# 1.84 MiB physical-RAM HTTP/1.1 + WAL SQLite microservice
./target/vein build examples/http_sqlite_service.ts -o target/http_sqlite_service
./target/http_sqlite_service --port 8080
```

---

## How Vein Closes the Gap With JIT Compilers

Conventional wisdom says an AOT JavaScript compiler can never catch a 4-tier JIT because every `a.x` might hit a prototype getter, every `arr[i]` might hit a sparse hole or boxed object, and every function call might allocate a GC root frame.

Vein eliminates those taxes structurally:

```mermaid
flowchart LR
  TS["TypeScript / ESM / Static CJS"] --> FE["Parallel Pratt Parser<br/>& ExportManifest Linker"]
  FE --> MIR["Canonical SSA MIR<br/>+ Self-Hosted vein:prelude"]
  MIR --> OPT["Closed-World CHA · ValueHints<br/>Bounded Inlining · Web Splitting"]
  OPT --> LLVM["Specialized LLVM IR<br/>PACKED_F64 · TypedArray LICM<br/>Frameless Leaf Entries · Spec Loops"]
  LLVM --> BIN["68 KB Tier-0 PIE<br/>or --staticlib (.a + .h)"]
```

1. **Three-Way Sealed Class Proof (`Cohen Display × INIT_DONE × Target`)**: Unmarked `class` hierarchies undergo whole-program Class Hierarchy Analysis (CHA). Once constructed (`INIT_DONE == 1`), instance fields sit at permanent fixed offsets across arbitrary calls, subclass checks collapse to a single bitset test, and monomorphic methods dispatch directly without vtable or hash lookups.
2. **`ARRAY_SHAPE_PACKED_F64` (`shape_id = 2`) & ARM64 NEON Vectorization**: Numeric arrays `[]` / `[1, 2, 3]` track a dense canonical-`f64` shape invariant. Hot loops load and store contiguous `double` lanes directly (unlocking LLVM auto-vectorization), and both Nursery and Immix GC skip scanning their payloads entirely.
3. **Static `TypedArray` View Inference & Loop Hoisting (`LICM`)**: Type annotations, constructor sites, and sealed field stores propagate concrete view kinds (`Float32Array`, `Int32Array`, etc.). Loop preheaders validate `!detached`, view kind, and length once, turning inner-loop element accesses into raw pointer indexing.
4. **Frameless SSA Leaf Entries**: Short, allocation-free functions receive a dedicated leaf entry that bypasses root-stack frame setup (`frame_enter`/`frame_leave`), runs all guards upfront, and commits writes at function exit—shrinking `Mat4.multiplyMatrices` from ~20,000 lines of generic IR assembly to **460 lines**.
5. **Callback-Free Blood Microkernel (`T1`) + 4 GiB Pointer-Compressed `GenImmix` Cage**: Every JS protocol that can invoke user callbacks (`Array.prototype.map`, `JSON` `reviver`/`toJSON`, getters, `ToPrimitive`, Promise thenables) is self-hosted in `vein:prelude` and compiled alongside your code. Beneath it sits a 4 GiB pointer-compressed cage (`ObjId(u32)` -> `base + (id << 3)`) with a copying Nursery, 32 KiB-block Immix Old-Space, 512 B card table, `PROT_READ` static literal snapshot, and an off-cage `SlabTable` that pins raw `ArrayBuffer` bytes across async I/O.
6. **Three-Tier Single-Archive Dead-Stripping**: Programs link against exactly one self-contained runtime archive—**Tier 0** `libvein_rt.a` (`68 KB` floor), **Tier 1** `libvein_regex.a`, or **Tier 2** `libvein_io.a` (split across 8 subsystem entry points so `-Wl,-dead_strip` drops unused SQLite/HTTP/TLS code automatically).

Deep dive into the `T1–T6` contract and `R01–R10` safety invariants in **[`docs/architecture.md`](docs/architecture.md)**.

---

## Radical Honesty: Where Vein Wins vs. Where It Still Loses Today

We benchmark to find bottlenecks, not to hide them. Here is where Vein stood when it was archived (`v0.1.0`):

| Dimension | Final Status | Details |
|---|---|---|
| **CLI startup & memory footprint** | **Wins (`21×` faster, `49×` less RAM vs Node)** | `68 KB` Tier-0 binary, `2.61 ms` cold start (`+0.22 ms` over `-O3` C), `1.39 MB` RSS. |
| **Numeric & 3D scene-graph math** | **Wins vs AOT (`3.74×` `tsn`), matches JIT (`1.09×` JSC)** | `2.62×` geomean faster than Node across 6 compute benchmarks; `22×` faster than JIT-less JSC. |
| **Embedded SQLite (`vein:sqlite`)** | **Wins (`1.66×` Bun, `2.77×` Node)** | Pure Blood `pkg/bsqlite` WAL mode statically compiled with zero FFI marshaling tax (`19.1 ms`, `6.2 MB` RSS). |
| **Everyday operations (objects, strings, callbacks)** | **Loses (about `13×` slower than Node)** | Slower in 35 of 36 small tests: class fields and calls by `2.6–5×`, object literals, destructuring and private fields by `50–360×`. See [the results](docs/benchmarks.md#everyday-operations). |
| **`T2` sealed-prototype compatibility** | **`0.0%` false-positive rate (`0 / 28` npm libs)** | Zero audited modern npm libraries mutate built-in prototypes after startup. |
| **Heavy `JSON.stringify` throughput** | **Slower than V8 / JSC today** | `JSON.parse` streams natively via `std.json.Cursor`, but `JSON.stringify` currently reflects through `vein:prelude` (`toJSON`/proxy-safe) with string concatenations instead of a native `Vec<u8>` fast path for plain objects. |
| **Backreference RegExp hot loops** | **Slower than JIT regex engines today** | Linear `/u` patterns run through `pkg/regex` `pike_unicode`, while backreferences (`\1`) run an interpreted pure Blood PCRE matcher without runtime machine-code generation. |
| **Standard library & ES2022 surface** | **Incomplete** | `18 / 28` audited npm packages already compile to native PIE; wiring global `Map`, `Set`, `Date`, `BigInt`, global `Uint8Array` ctor, `decodeURIComponent`, `#private` fields, and `function*` generators was never finished on `main`. |

---

## Verified by Construction

Compilers that miscompile fast are broken compilers. Every optimization in Vein is gated by four verification layers (**[`docs/verification.md`](docs/verification.md)**):

- **Zero `std.Unsafe` in the Compiler & ABI**: Over `46,500` lines of frontend, linker, SSA optimizer, MIR VM, LLVM emitter, and NaN-boxing ABI code contain **zero `std.Unsafe` blocks**, enforced by the Blood capability checker.
- **L0 — Exhaustive NaN-Boxing & ABI Layout Proofs**: `262,144` high-16-bit tag partitions, 3-way Blood/C/LLVM `offsetof` assertions across all 23 `VmCtx` fields, fail-closed `_Exit(101)` trap fuses, and `64 KiB` stack-headroom `RangeError` guards.
- **L1 — Mutation-Calibrated Generational GC Oracles**: An independent zero-shared-code `AbstractGraphModel` checks Semispace and GenImmix (`Nursery` + `Immix` + `512 B` card table + `los_dirty_set` + `SlabTable` I/O pins) across 10,000-step native C frames—calibrated against injected write-barrier and promotion mutations that **must** be caught.
- **L2 — 2,000+ Four-Way Differential Programs**: Production `inline_hot: true` AOT binaries are compared on every run against **Node.js**, Vein's safe **MIR Register VM**, **AOT Normal (`GenImmix`)**, and **AOT `StressMoveAll`** (moving every live object on every allocation).

---

## Repository Layout

```text
abi/        BoxF64 NaN-boxing, HeapHeader, @repr(C) VmCtx, PropDesc (0 std.Unsafe)
rt/         Tier 0 microkernel (libvein_rt.a): 4 GiB cage, GenImmix GC, UTF-8/JSON, SlabTable
regex_rt/   Tier 1 archive (libvein_regex.a): JS /u RegExp dialect rewriter + pkg/regex
io_rt/      Tier 2 archive (libvein_io.a): Poller timers, vein:{sqlite,http,time,zlib}
vein/       Parallel TS frontend, module linker, MIR VM, closed-world LLVM AOT, CLI & L0-L3 suites
examples/   End-to-end CLI/HTTP+SQLite TypeScript apps & C11/Rust --staticlib host examples
bench/      Reproducible ThreeRT Circuit 1080p WebGPU multi-engine benchmark harness
docs/       Architecture, C/Rust embedding guide, full benchmark report & verification runbook
```

## Documentation

- **[The Language Vein Compiles: Modern TypeScript, No Legacy JavaScript](docs/language.md)**
- **[Architecture & Closed-World Contract (`T1–T6`, `R01–R10`)](docs/architecture.md)**
- **[Embedding Vein in C, C++, and Rust (`--staticlib`)](docs/embedding.md)**
- **[Benchmarks & 28-Package npm Compatibility Audit](docs/benchmarks.md)**
- **[Verification & Testing Guide](docs/verification.md)**
- **[Contributor & Agent Standing Orders](AGENTS.md)**

## License

MIT © [Celados](https://github.com/celados)
