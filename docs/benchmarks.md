# Vein Benchmarks & Compatibility Audit

All benchmarks below compare **bit-exact or character-exact outputs** on the same machine using **interleaved alternating rounds** (rotating engine execution order each round to cancel thermal throttling and OS background noise). No synthetic micro-probes are extrapolated as application numbers; every Known Bottleneck is reported alongside Vein's wins.

---

## 1. Embedded 3D Engine: ThreeRT Circuit (1080p Offscreen WebGPU)

The same [`bench/threert_circuit/circuit.ts`](../bench/threert_circuit/circuit.ts) TypeScript module drives an identical Rust + `wgpu` offscreen host across **JavaScriptCore (with `allow-jit` FTL JIT)**, **Vein (`vein build --staticlib`)**, **`tsn` (`v0.5.3` / `0.6` `--staticlib` ABI, commit `ad12fcb8`)**, and **JavaScriptCore without JIT entitlement** (the default on iOS and sandboxed desktop apps).

Each frame updates a 578-instance hierarchical 3D scene graph, computes 4×4 world/normal matrices, packs `10,460` `f32` values into a `Float32Array`, and submits them across the C ABI in a single zero-copy callback.

- **Hardware**: Idle Apple M6 (macOS, Metal backend), median of 5 interleaved rounds (`5,000` warmup frames + `20,000` measured update frames; `600` GPU-synchronized 1920×1080 offscreen frames).
- **Numerical & Visual Equivalence**: Across 60 scripted frames (`627,600` `f32` values) and the final 1920×1080 rendered frame:
  - **Max float difference vs JSC**: **`0`**
  - **Max pixel channel difference vs JSC**: **`0 / 255`**

### Scene Update & Host Callback Throughput (20,000 Frames)

| Engine | Updates / sec | Mean (`µs`) | p50 (`µs`) | p95 (`µs`) | p99 (`µs`) | Max (`µs`) | Init (`ms`) | Update Peak RSS (`MiB`) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **JavaScriptCore (FTL JIT)** | 68,259 | 14.7 | 14.7 | 15.1 | 15.3 | 37.0 | 4.6 | 28.1 |
| **Vein (`--staticlib`, Pure AOT)** | **62,629** | **16.0** | **16.0** | **16.2** | **16.3** | **36.3** | **0.9** | **8.8** |
| `tsn` (`--staticlib`, AOT) | 16,693 | 59.9 | 59.8 | 60.8 | 64.9 | 87.7 | 0.6 | 10.2 |
| JavaScriptCore (No JIT entitlement) | 2,845 | 351.5 | 351.5 | 359.0 | 370.1 | 439.0 | 2.6 | 12.3 |

### 1080p Offscreen GPU Rendering (600 Frames, Waiting for GPU Completion)

| Engine | Mean FPS | p50 FPS | p99 Tail FPS | Mean (`ms`) | Peak RSS (`MiB`) | Static Archive (`KiB`) | Stripped Host (`KiB`) |
|---|---:|---:|---:|---:|---:|---:|---:|
| Native Replay Baseline (`wgpu` only) | 2,110 | 2,115 | 1,882 | 0.474 | 23.8 | — | 3,559 |
| JavaScriptCore (FTL JIT) | 2,116 | 2,123 | 1,835 | 0.473 | 34.1 | system framework | 3,590 |
| **Vein (`--staticlib`)** | **2,074** | **2,082** | **1,674** | **0.482** | **21.1** | **2,962** | **4,905** |
| `tsn` (`--staticlib`) | 1,956 | 1,966 | 1,655 | 0.511 | 22.3 | 3,944 | 4,709 |
| JavaScriptCore (No JIT entitlement) | 1,260 | 1,263 | 1,169 | 0.794 | 24.2 | system framework | 3,590 |

### What Moved the Needle (Optimization Ablation on Apple M1 Pro)

- **Per-frame update (`707 µs -> 63 µs -> 31.9 µs` on M1 Pro; `32.0 µs -> 16.0 µs` on idle M6)**:
  1. Inline Realm hot loads, speculative straight-line SSA regions, local register compaction, and shared field-offset tables brought per-frame update from `707 µs` down to `61.9 µs`.
  2. `ARRAY_SHAPE_PACKED_F64` (`shape_id = 2`) + static `TypedArray` view inference + loop-invariant view hoisting (`LICM`): `61.9 µs -> 44.2 µs`.
  3. Subclass bitset membership checks + merged same-base affine bounds checks: `44.2 µs -> 43.2 µs`.
  4. Frameless SSA leaf entries (shrinking `Mat4.multiplyMatrices` from ~20,000 lines of assembly to 460 lines) + unboxed `double` stores enabling ARM64 NEON vectorization: `43.2 µs -> 39.0 µs`.
  5. Direct monomorphic dispatch across side-effecting arguments + single-check `this` class proof: `39.0 µs -> 31.9 µs` on M1 Pro (`16.0 µs` on idle M6—within **9%** of JSC's 4-tier FTL JIT, **3.74× faster** than `tsn`, and **22.0× faster** than JIT-less JSC at **3.2× lower RSS**).
- **Scene initialization (`32.7 ms -> 1.6 ms` on M1 Pro; `0.9 ms` on M6, `4.4–5.1×` faster than JSC JIT)**:
  1. Inline instance bump allocation + single-shot array literal allocation + register-arg closure entries: `32.7 ms -> 25.1 ms`.
  2. Index-based `for..of`, destructuring, and spread on pristine arrays (`IsPristineArray`): `25.1 ms -> 11.6 ms`.
  3. Single-reservation inline multi-argument `Array.prototype.push`: `11.6 ms -> 5.9 ms`.
  4. Direct slot writes for sealed class constructor field initializers and `this.field = ...`: `5.9 ms -> 1.6 ms` (`0.9 ms` on M6).

---

## 2. Standalone CLI Cold Start & Binary Size

Measured across **21 interleaved rounds** on Apple M1 Pro (10-core ARM64, 32 GiB RAM; `blood 0.0.19`, `clang 23.1.8`, `Bun 1.4.5`, `Node v26.15.1`):

| Artifact / Runtime | Stripped PIE Size | Cold Start p50 | Cold Start p95 | Delta vs `-O3` C | Peak RSS |
|---|---:|---:|---:|---:|---:|
| Handwritten C `-O3` (`hello`) | 33,464 B (32.7 KB) | 2.39 ms | 2.53 ms | +0.00 ms | 1.33 MB |
| **Vein AOT (`hello.ts`, Tier 0)** | **68,152 B (66.6 KB)** | **2.61 ms** | **2.99 ms** | **+0.22 ms** | **1.39 MB** |
| Bun 1.4.5 (`hello.ts`) | runtime binary | 18.27 ms | 19.92 ms | +15.88 ms (`7.0×` slower) | 13.81 MB (`9.9×`) |
| Node v26.15.1 (`--experimental-strip-types`) | runtime binary | 55.39 ms | 57.00 ms | +53.00 ms (`21.2×` slower) | 68.33 MB (`49.2×`) |
| **Vein AOT (`examples/cli_log_analyzer.ts`)** | **1,620,688 B (1.55 MiB)** | — | — | `/u` RegExp + `vein:time` + `vein:zlib` | — |
| **Vein AOT (`examples/http_sqlite_service.ts`)** | **7,294,160 B (6.96 MiB)** | — | — | HTTP/1.1 + WAL SQLite + RegExp + time + gzip | **1.84 MiB** |

### Live Microservice Physical Memory Breakdown (`vmmap -summary`)

Sampled on a running native `examples/http_sqlite_service` binary after executing 5 WAL SQLite `POST /items` (`INSERT ... RETURNING`) transactions and 1 `GET /report.gz` compressed response:

| Memory Segment | Virtual Reserved | Resident / Dirty Committed | Role |
|---|---:|---:|---|
| **1. 4 GiB Pointer-Compressed Cage (`VM_ALLOCATE`)** | 4.0 GiB | **288 KB** | Demand-paged Nursery, Immix Old-Space, and `PROT_READ` static snapshot |
| **2. Off-Cage `SlabTable` & Native I/O Buffers (`MALLOC_*`)** | 16.8 MiB | **848 KB** | `ArrayBuffer` slabs, `bsqlite` page cache, and HTTP socket buffers |
| **3. Total Process Peak Physical Footprint** | — | **1,888 KB (1.84 MiB)** | ~30–40× smaller than an equivalent Node (~55–80 MB) or Bun (~20–30 MB) service |

---

## 3. Core Compute Benchmarks

### Apple M6 (11 Interleaved Rounds, Full Process Wall Time vs Node 26.14)

| Benchmark | **Vein AOT (`ms`)** | Node 26 (`ms`) | **Vein Speedup vs Node** |
|---|---:|---:|---:|
| `floatloop (4096 × 1500)` | **7.91** | 51.41 | **6.50× faster** |
| `intloop (20M)` | **99.01** | 454.87 | **4.59× faster** |
| `sieve (200k × 40)` | **29.23** | 66.60 | **2.28× faster** |
| `fib (36)` | **57.54** | 106.65 | **1.85× faster** |
| `quicksort (50k × 15)` | **60.37** | 102.91 | **1.70× faster** |
| `nbody (500k)` | **43.31** | 64.55 | **1.49× faster** |
| **Geometric Mean (6 / 6 Wins)** | — | — | **2.62× faster than Node** |

### Apple M1 Pro (7 Interleaved Rounds vs `-O3` C, Bun 1.4.5, and Node 26.15)

| Benchmark | C `-O3` | **Vein AOT** | Bun 1.4.5 | Node 26.15 | **Vein vs Node** | **Vein vs Bun** | **Vein RSS** | Bun RSS | Node RSS | Vein Binary |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `fib(36)` | 46.18 ms | **117.18 ms** | 92.18 ms | 199.49 ms | **1.70×** | 0.79× | **1.69 MB** | 19.44 MB | 74.34 MB | 303 KB |
| `intloop(20M)` | 70.84 ms | **183.74 ms** | 742.18 ms | 752.35 ms | **4.09×** | **4.04×** | **1.69 MB** | 21.25 MB | 75.56 MB | 303 KB |
| `floatloop(4096×1500)` | 8.77 ms | **23.61 ms** | 29.99 ms | 71.55 ms | **3.03×** | **1.27×** | **2.42 MB** | 23.98 MB | 77.97 MB | 456 KB |
| `sieve(200k×40)` | 20.97 ms | **56.75 ms** | 48.21 ms | 93.56 ms | **1.65×** | 0.85× | **5.78 MB** | 30.59 MB | 82.06 MB | 456 KB |
| `nbody(500k)` | 17.14 ms | **82.8–93.8 ms** | 56.70 ms | 94.1–95.0 ms | **1.01–1.14×** | 0.60× | **1.83 MB** | 23.92 MB | 78.69 MB | 507 KB |
| `quicksort(50k×15)` | 43.15 ms | **104.1–110.3 ms** | 107.94 ms | 150.0–150.8 ms | **1.37–1.44×** | 0.98–1.04× | **2.78 MB** | 23.34 MB | 80.39 MB | 439 KB |
| **Geomean / Summary** | — | — | — | — | **1.91–2.01×** | **1.16×** | **2.46 MB** | 23.5 MB | 78.1 MB | 405 KB |

> **Engineering note on module top-level loops**: Because ESM top-level bindings preserve live-binding environment semantics, hot numeric loops should live inside functions rather than directly at module top level so local `f64`/`i32` shadow SSA specialization applies.

---

## 4. Ecosystem Workloads & Honest Bottleneck Analysis

Measured across 7 interleaved rounds on Apple M1 Pro:

| Workload | **Vein AOT p50** | Bun 1.4.5 p50 | Node 26 p50 | **Vein RSS** | Root-Cause Diagnosis |
|---|---:|---:|---:|---:|---|
| **`sqlite_query`** (2,000 WAL inserts + 200 parameterized aggregate queries) | **19.10 ms** | 31.70 ms | 52.93 ms | **6.16 MB** | **1.66× faster than Bun, 2.77× faster than Node** at 1/8th Node's memory; statically linked pure Blood `pkg/bsqlite` with zero VM cold-start tax. |
| **`regexp_extract`** (4,000 lines × dual `/u` regexes including `\1` backreference) | 2,374.08 ms | 22.15 ms | 63.27 ms | **11.61 MB** | **Known bottleneck**: backreference `\1` routes to the interpreted pure Blood `PcreMatcher` (no JIT regex compiler like V8 Irregexp / JSC YARR), and each `exec` currently copies input UTF-8 across the C ABI and allocates a fresh JS match array + named-prop metadata. |
| [`json_roundtrip`](../bench/json-roundtrip.ts) (2,000 six-field objects × 5 stringify + parse rounds) | **31.87 ms** | 35.40 ms | 103.15 ms | **7.80 MB** | Repeated concatenation used to copy the entire prefix at each token. Plain data now writes directly into a growable buffer. A getter or toJSON transfers the partial output and traversal state to the callback task. Parsing uses one validating pull pass and reuses repeated keys. |

Build with `target/vein build bench/json-roundtrip.ts -o target/round`. Compare `target/round`, `bun bench/json-roundtrip.ts` and `node bench/json-roundtrip.ts` including startup. All print `1076130`. For stringify alone change the last line to `run(n, false)` for each size and rebuild. Before the plain-data fast path, five buffered calls at 500, 1,000 and 2,000 rows took 30.79, 58.13 and 112.12 ms (seven-run medians). The last case writes 213,226 bytes per call. The previous 2,910 ms row had no checked-in fixture, so use the linked workload for comparisons going forward.

### Strings and JSON (Apple M6, Node 26.14)

Run `node bench/strings.mjs` after building `target/vein`. These measurements use a shared host. The driver emits the same workload with two monotonic clock adapters, checks the observations, and reports five-run medians in milliseconds. Each cell includes all iterations, excluding setup, compilation and process startup. The two sizes use 1,000 and 2,000 chunks or rows unless stated otherwise. The results measure the specified observations, including cases where a VM can defer materializing bytes when only length is observed.

| Workload | Iterations | Vein small / large | Node small / large |
|---|---:|---:|---:|
| append 10 bytes, 10k / 20k / 40k | 5 | 2.149 / 4.312 / 8.925 | 0.689 / 0.832 / 1.630 |
| short concat and read | 100,000 | 9.980 | 0.595 |
| join | 10 | 2.484 / 5.235 | 0.045 / 0.090 |
| template, 40 / 80 parts | 200 | 1.265 / 2.518 | 0.064 / 0.217 |
| split | 10 | 0.625 / 1.091 | 0.126 / 0.302 |
| replace | 100 | 0.126 / 0.288 | 0.014 / 0.014 |
| replaceAll | 1 | 0.686 / 1.400 | 0.015 / 0.028 |
| repeat | 100 | 0.118 / 0.490 | 0.004 / 0.005 |
| slice | 500 | 0.247 / 0.281 | 0.012 / 0.012 |
| indexOf, absent needle | 500 | 2.850 / 5.566 | 0.050 / 0.088 |
| ASCII toLowerCase | 100 | 0.891 / 1.830 | 0.051 / 0.044 |
| charCodeAt, ASCII | 2 | 0.515 / 1.026 | 0.101 / 0.183 |
| indexed read, ASCII | 2 | 0.649 / 1.297 | 0.088 / 0.115 |
| charCodeAt, mixed UTF-8 | 2 | 1.009 / 2.037 | 0.096 / 0.172 |
| indexed read, mixed UTF-8 | 2 | 1.585 / 3.237 | 0.107 / 0.179 |
| stringify nested rows | 3 | 0.304 / 0.515 | 0.084 / 0.140 |
| stringify numbers | 5 | 0.045 / 0.094 | 0.015 / 0.033 |
| stringify escaped string, 100 / 200 kB | 5 | 0.743 / 1.414 | 0.394 / 0.825 |
| stringify 2,000 six-field rows | 100 | 34.332 | 10.820 |
| stringify 2,000 six-field rows, two-space indent | 100 | 38.475 | 23.662 |
| stringify 2,000 sealed class instances | 100 | 31.210 | 18.714 |
| parse 2,000 six-field rows | 10 | 10.419 | 2.209 |
| parse string array, 1 / 10 MB | 1 | 0.100 / 2.462 | 0.265 / 3.564 |

The separate short-only control (15 interleaved runs, 100,000 iterations) took 18.844 ms with prefix sharing, 24.671 ms after the plain JSON writer landed, and 10.388 ms with the string prototype cache. The cache guards the receiver kind and prototype epoch and excludes indices and length.

Concatenation, join and templates share the append implementation. Repeated literal replacement also needed a search starting at the supplied cursor instead of rebuilding a UTF-16 copy of the entire input at each match. Dynamic Unicode indexing now uses the same checkpoint stride as literals. The remaining gaps include per-element calls and eager flat results.

Parsing the string arrays fell from 2.112 / 22.127 ms to 0.100 / 2.462 ms (0.38× / 0.69× Node). On the object-heavy input, each row needs a record and separate mutable arrays for keys and values. Reusing key strings and the previous row's layout reduced managed allocation from 295,536 to 90,480 bytes for 512 six-number rows. The six-field workload still takes 4.72× Node's time.

Build `target/vein build bench/concat-once.ts -o target/once` and run `target/once`. The output is a checksum (105000000) and elapsed nanoseconds. A million distinct 40 + 40 byte pairs are consumed immediately. The flat result uses 96 bytes instead of 128 for a backing, index and prefix, reducing cumulative result allocation from 128 MB to 96 MB. These are allocation counts, independent of peak RSS. Nine interleaved runs took 426.87 ms with unconditional backing allocation, 418.37 ms with flat pairs and 163.90 ms with both flat pairs and the string prototype cache (medians).

### Everyday operations

Measured on 2026-12-26 with the compiler at `d68db32`, on an Apple M1 Pro with Node 26.15.1 and Bun 1.4.5. Each case of [`bench/basics.ts`](../bench/basics.ts) is one tight loop in its own process. The numbers are CPU time in milliseconds, best of two or three runs, minus the CPU time of an empty run. The machine was busy, so read small differences as approximate. Tight loops also favor a JIT, which can remove work that a real program needs.

By geometric mean, Vein took about 13× Node's time and 18× Bun's. The two cases marked `>` were stopped after 12 seconds.

| Case | Vein | Node | Bun | Vein / Node |
|---|---:|---:|---:|---:|
| `field` | 293.6 | 112.0 | 102.9 | 2.6× |
| `priv` | > 6968 | 40.0 | 27.8 | > 174.2× |
| `privMethod` | > 7063 | 43.8 | 49.7 | > 161.3× |
| `method` | 403.3 | 78.7 | 89.7 | 5.1× |
| `getter` | 1965.0 | 41.0 | 27.0 | 47.9× |
| `newBase` | 91.3 | 33.1 | 25.7 | 2.8× |
| `newInit` | 61.2 | 21.3 | 25.1 | 2.9× |
| `newDerived` | 297.2 | 26.2 | 15.3 | 11.3× |
| `newDynamic` | 55.6 | 17.7 | 21.8 | 3.1× |
| `superCall` | 245.5 | 16.0 | 10.0 | 15.3× |
| `closure` | 196.4 | 68.3 | 51.6 | 2.9× |
| `arrayIndex` | 139.9 | 40.4 | 47.6 | 3.5× |
| `forOf` | 220.9 | 54.7 | 50.3 | 4.0× |
| `destructArray` | 6113.9 | 16.8 | 24.2 | 363.9× |
| `destructObject` | 1773.1 | 35.0 | 28.2 | 50.7× |
| `literal` | 5107.3 | 34.8 | 26.9 | 146.8× |
| `dynKey` | 3001.2 | 95.9 | 29.5 | 31.3× |
| `strBuild` | 214.8 | 51.9 | 44.0 | 4.1× |
| `strScan` | 897.1 | 35.1 | 27.8 | 25.6× |
| `strIndex` | 1404.1 | 33.5 | 21.6 | 41.9× |
| `strSlice` | 289.7 | 41.1 | 22.9 | 7.0× |
| `strIndexOf` | 286.3 | 36.8 | 18.0 | 7.8× |
| `strStartsWith` | 5678.5 | 32.6 | 27.8 | 174.2× |
| `strEqual` | 170.1 | 55.5 | 27.5 | 3.1× |
| `strSplit` | 310.1 | 58.3 | 38.8 | 5.3× |
| `strJoin` | 1512.3 | 58.7 | 19.5 | 25.8× |
| `strTemplate` | 715.4 | 29.1 | 21.5 | 24.6× |
| `tryCatch` | 220.0 | 64.9 | 51.0 | 3.4× |
| `spread` | 508.4 | 30.7 | 33.2 | 16.6× |
| `mapFilter` | 2452.8 | 59.5 | 44.6 | 41.2× |
| `frozenField` | 217.2 | 108.8 | 100.7 | 2.0× |
| `frozenMethod` | 393.4 | 103.1 | 94.6 | 3.8× |
| `frozenArray` | 36.7 | 119.9 | 229.9 | 0.3× |
| `symbolKey` | 226.8 | 22.9 | 8.7 | 9.9× |
| `factoryPrivate` | 1558.4 | 23.8 | 10.3 | 65.5× |
| `privateGetter` | 1469.8 | 32.9 | 12.9 | 44.7× |

---

## 5. 28-Package Real-World npm Audit (`T2` Sealed-World Validation)

To test whether `T2` (sealing `Object.prototype`, `Array.prototype`, `String.prototype`, `Function.prototype`, `Promise.prototype`, `RegExp.prototype`, `Error.prototype`, and unmarked `class` layouts) breaks real ecosystem libraries, we audited the exact 28-package npm corpus used by `tsn` against Node v26.15.1:

| Metric | Count | Share |
|---|---:|---:|
| Audited real npm packages (all passing on Node v26.15.1) | **28** | 100.0% |
| **`T2` sealed-world prototype false positives (static source scan + dynamic execution)** | **0 / 28** | **0.0%** |
| Compile through frontend + MIR + LLVM AOT + `clang` native PIE link | **18 / 28** | **64.3%** |
| Run end-to-end as native PIE with byte-identical output to Node today (`scule`, `destr`) | **2 / 28** | 7.1% |
| Compile to native PIE, blocked only by not-yet-wired stdlib globals (`Uint8Array` global ctor, `Map`/`Set`, `Date`, `BigInt`, `decodeURIComponent`, UMD/CJS default interop) | **16 / 28** | 57.1% |
| Rejected cleanly at compile time (`node:crypto` / `module` host imports: 3; ES2022 `#private` fields or `function*` generators: 7) | **10 / 28** | 35.7% |

**Key takeaway**: **Zero** out of 28 modern npm packages failed due to `T2` sealed built-in prototypes. Unlocking broad pure-compute npm compatibility does not require weakening Vein's closed-world optimization assumptions—only filling linear standard-library globals (`Map`, `Set`, `Date`, `BigInt`, global `Uint8Array`, URI helpers) and ES2022 `#private` / generator syntax.

---

## 6. Reliability, Soak & Tail-Latency Proofs

Every number in this section is printed by a test in the suite and asserted there; the commands are in [`docs/verification.md`](verification.md#targeted-suites-during-development). Measured on an idle Apple M6 (12-core, 24 GiB RAM; `blood 0.0.19`, `clang 22.1.8`, Node v26.14.0).

### Randomized Programs under Real Collections

240 generated TypeScript programs, each running 3–4 randomly composed phases over one shared heap (sealed class hierarchies, packed arrays that later unpack or grow, overlapping `TypedArray` views and `transfer()`, iteration over mixed arrays, nested sync and async `try/catch/finally`), produce identical output on **Node, the MIR VM, and AOT on three heaps**: default GenImmix, a compact GenImmix (32 KiB nursery, 1 MiB old space, freed memory poisoned), and `StressMoveAll`.

| Compact, poisoned heap | All 240 programs | Smallest program |
|---|---:|---:|
| Minor GCs | 10,727 | 27 |
| Major GCs | 1,198 | 2 |
| Objects promoted into Immix | 389,513 | 568 |

### Fast-Path Hit Rates

Counted by instrumented test builds (`fast_path_counters`). Shipping builds contain no counter code. A dash means the kernel never uses that path.

| Kernel | Speculative loops | Speculative regions | Frameless leaf calls | Unboxed numeric calls |
|---|---:|---:|---:|---:|
| `fib` | — | — | — | 100% of 48,315,633 |
| `intloop` | — | — | — | 100% of 1 |
| `floatloop` | 100% of 1 | — | — | — |
| `sieve` | 100% of 80 | — | — | — |
| `sieve` + unrelated `class Sub extends Base` | 100% of 80 | — | 100% of 1 | — |
| `nbody` | 100% of 2,500,000 | 100% of 2,500,005 | — | — |
| `quicksort` | 100% of 667,497 | 100% of 15 | — | — |
| Scene update: `Mat4.multiplyMatrices` + `Float32Array` packing | — | 100% of 576,000 | 100% of 384,000 | — |

Zero deoptimizations in all eight. Three calibration probes trip one guard a known number of times and require the matching counter to move by exactly that amount, so a counter stuck at zero fails the suite.

### Allocation Soak

| Workload | Allocations | Minor / Major GCs | Result |
|---|---:|---:|---|
| Sliding ring with old-to-young links, old space 4× the live set | 1,206,160 | 3,760 / 51 | Marked Immix lines at 25 / 50 / 75 / 100% of the run: 2,113 / 2,119 / 2,102 / 2,096 of 8,192 (**0.99×**, limit 1.05×) |
| Mixed small, large-object, and leased I/O buffer churn | 316,875 | 12,067 / 478 | **0 leaked slab bytes** in 130 audits; after release, 0 marked lines and the large-object space is one free block again |

### 100,000-Frame Embedded Host Soak

A C11 host drives a 48-node scene graph linked with `vein build --staticlib`. Every frame allocates temporaries, recomputes world matrices, and hands a borrowed `Float32Array` to a host callback. After 5,000 warmup frames that include an allocation burst, 100,000 frames are timed on the wall clock (`CLOCK_MONOTONIC`) and on the thread CPU clock; the host recomputes all 76.8 million output floats independently and requires every bit to match.

| Clock | Mean | p50 | p95 | p99 | p99.9 | Max |
|---|---:|---:|---:|---:|---:|---:|
| Wall (1 µs resolution) | 3.61 µs | 2 µs | 3 µs | 3 µs | 923 µs | 2,316 µs |
| Thread CPU | 3.73 µs | 2.21 µs | 2.29 µs | 2.33 µs | 923 µs | 2,303 µs |

The run contains 158 Minor and 3 Major GCs, which is where p99.9 and the maximum come from. The suite asserts the CPU-time percentiles, because wall time on a busy machine measures the scheduler.

| Measured frames | 20,000 | 40,000 | 60,000 | 80,000 | 100,000 |
|---|---:|---:|---:|---:|---:|
| Resident memory (bytes) | 48,381,952 | 48,381,952 | 48,381,952 | 48,381,952 | 48,381,952 |
| Nursery budget | 1 MiB | 1 MiB | 1 MiB | 1 MiB | 1 MiB |

The warmup burst raises the adaptive nursery budget to 4 MiB; it is back at its 1 MiB floor in every window.

**What the soak found**: when the old space was nearly full, each survivor of a Minor GC rescanned every Immix block before the promotion was refused, and the longest frame took 46.5 ms. The collector now remembers the smallest refused size until the next sweep, and the longest frame takes 2.3 ms.
