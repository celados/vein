# Vein Verification Guide

Standard build, smoke-check, and four-layer oracle verification workflow for Vein contributors and CI.

## 1. Build & Smoke Check (`vein doctor`)

Build the `vein` compiler CLI (which automatically compiles and caches the Tier 0/1/2 runtime static archives on demand):

```sh
mkdir -p target
blood build vein -o target/vein
./target/vein doctor
```

Expected result:
- Exits `0` and prints `vein doctor: ok (stripped PIE = <bytes> bytes, ...)`.
- `<bytes>` must remain **`< 98,304` (`96 KiB`)** (currently `84,752 B` on macOS arm64). Mach-O segments grow in 16 KiB pages, so a few hundred bytes of code can move this number by a whole page. A real `console.log` program must stay `< 81,920` (currently `68,176 B`). The limits prove that Tier 1 (`regex_rt`) and Tier 2 (`io_rt`) do not leak into the Tier 0 binary, and that no C++ `libunwind` dependency reached the link line.

### Runtime lookup

`build`, `run`, `repro` and `doctor` take the runtime archive for the program's tier from the first of these that exists:

1. `--rt-lib <path>` (an error if the file is missing)
2. `VEIN_WORKSPACE=<checkout>` (an error if it has no `rt/package.blood`)
3. `<exe_dir>/../lib/libvein_{rt,regex,io}.a`: an installed release, linked as is, without `blood`
4. the current directory, if it is a Vein checkout
5. `<exe_dir>/..`, if it is a Vein checkout: `target/vein`, also through a symlink such as `~/.local/bin/vein`

`<exe_dir>` is the directory of the real executable, with symlinks followed. A checkout's runtime is compiled with `blood` and cached by source hash.

Build and run the end-to-end sample applications:

```sh
./target/vein build examples/cli_log_analyzer.ts -o target/cli_log_analyzer
./target/vein_cli_test || ./target/cli_log_analyzer --tz-offset 28800 --filter 'INFO|ERROR'

./target/vein build examples/http_sqlite_service.ts -o target/http_sqlite_service
```

---

## 2. Static Checks & Four-Layer Verification Suite

Run type checking, ownership verification, and lint across all 5 Blood workspace packages:

```sh
blood check abi/ rt/ regex_rt/ io_rt/ vein/
blood lint abi/ rt/ regex_rt/ io_rt/ vein/
```

Run the full uncached verification suite (`failed=0 skipped=0 refused=0`):

```sh
BLOOD_NO_VERDICT_CACHE=1 blood test --all-reaching --show-output --timeout 900
```

### Targeted Suites during Development

```sh
# End-to-end RegExp, timers, HTTP/1.1, WAL SQLite, time, and zlib
BLOOD_NO_VERDICT_CACHE=1 blood test -k m3_e2e --show-output --timeout 600

# --staticlib C11 & Rust host embedding + packed array / TypedArray / leaf / inlining codegen
BLOOD_NO_VERDICT_CACHE=1 blood test vein -k embed_ -k m4_ --timeout 600

# 240 randomized multi-phase programs: Node, MIR VM, and AOT on default, compact poisoned, and StressMoveAll heaps
BLOOD_NO_VERDICT_CACHE=1 blood test vein -k aot_gc_fuzz --show-output --timeout 900

# Stack traces: Node, MIR VM and AOT frames, uncaught output, traps, Mach-O and ELF position tables
BLOOD_NO_VERDICT_CACHE=1 blood test vein -k stack_trace_ --show-output --timeout 600

# Fast-path hit rates, counter calibration, guard-by-guard deoptimization torture, codegen and footprint locks
BLOOD_NO_VERDICT_CACHE=1 blood test vein -k deopt_ --show-output --timeout 900

# 100,000-frame C11 --staticlib host soak: bit-exact output, resident memory, frame-time percentiles
BLOOD_NO_VERDICT_CACHE=1 blood test vein -k embedded_soak --show-output --timeout 900

# Allocation soaks, allocation-failure countdown, and the refused-promotion regression test
BLOOD_NO_VERDICT_CACHE=1 blood test rt -k soak -k OOM -k refused --show-output --timeout 900

# Expanded dual-seed abstract heap graph refinement sweep
blood test 'vein.verify.L1 dual-seed exploration sweep' --seeds 0:32
```

> **Note on GC stress modes**: `VEIN_GC_STRESS=1` and `VEIN_GC_NURSERY=...` control `--staticlib` embedded hosts at runtime. For standalone executables, compile with `vein build --gc-stress <entry.ts>` to move every live heap object on every allocation site.

---

## 3. What the Four Verification Layers Enforce

1. **L0 — Value Domain, ABI Layout, Trap 101 & Stack Headroom**:
   - `262,144` high-16-bit partitions + `10,000` random bit patterns verifying `BoxF64` NaN-boxing closure.
   - Three-way `sizeof`/`offsetof` checks across Blood, C, and emitted LLVM struct layouts for all 23 `VmCtx` fields.
   - `_Exit(101)` fail-closed termination on simulated internal Blood traps prior to consuming return values or reloading roots.
   - In-frame `catch` root watermark preservation (`[frame_base .. frame_end)`) under moving GC and `64 KiB` stack-moat conversion of unbounded recursion into a catchable JS `RangeError`.
2. **L1 — Independent Heap Graph Refinement & Mutation-Calibrated GC Oracles**:
   - Zero-shared-code `AbstractGraphModel` checked step-by-step against both Semispace `StressMoveAll` and production GenImmix (`Nursery` + `32 KiB` `Immix` blocks + `512 B` card table + `los_dirty_set` + `SlabTable` strong `TypedArray` subview edges + per-request I/O pinning).
   - `ReachTracker` witnesses and `verify.assert_all_break` mutation calibration ensuring every injected write-barrier, card-crossing, resize, and multi-minor promotion bug is caught with its expected failure identity, plus a 10,000-step native `clang -O2` frame stress test.
3. **L2 — Four-Way Isolated-Realm Differential Testing (`2,000+` Programs)**:
   - Compiles user functions with production `inline_hot: true` fast paths and verifies **`Node == MIR VM == AOT Normal == AOT StressMoveAll`** across `2,000` generated programs plus targeted edge suites (`R04–R10`, async `try/catch/finally` suspension, top-level `await` sibling evaluation order, ES2018 named capture groups, timer batch slot safety, and two-level BLAKE3 incremental cache invalidation).
   - Transcendental math functions (`Math.sin`, `Math.cos`, etc.) call system `libm` in AOT and Blood's float library in MIR VM, so differential assertions allow 1-ULP boundary tolerance on transcendentals.
   - `240` multi-phase programs add a fifth engine, a compact GenImmix heap with poisoned free memory, so that optimized code runs across Minor GCs, promotions, and Major GCs. This suite compiles about 30 million lines of LLVM IR and takes about 5 minutes on an idle 12-core Apple M6.
   - `stack_trace_*` programs print `error.stack` and compare names, files, lines and columns with Node in all engines; the position reader is checked on Mach-O and ELF objects of the same module.
   - Deoptimization torture trips the first, middle, and last guard of speculative regions, loops, and leaf methods after warmup and requires every committed side effect to appear exactly once.
4. **L3 & Host Embedding — Real Applications, Throughput Gates & C/Rust Hosts**:
   - End-to-end verification of `examples/cli_log_analyzer.ts` (`< 1,703,936 B` stripped PIE, exact JSON match with Node) and `examples/http_sqlite_service.ts` (live TCP HTTP/1.1 + malformed-packet resilience + WAL SQLite persistence + `/u` RegExp + gzip).
   - Five real C11 and Rust host binaries (`examples/embed/`) tested under normal GC and `VEIN_GC_STRESS=1`, covering all 9 `TypedArray` kinds, handle bounds, thread/re-entrancy guards, 1,024-job step budgets, adaptive nursery hysteresis, and pixel-exact `frame.ppm` output.
   - A 100,000-frame C11 host soak checks every output float, resident memory, the nursery budget, and frame-time percentiles. Its limits apply to thread CPU time, so other load does not fail it; quote wall times only from an idle machine.
   - Structural IR specialization count checks (`sl_pre_` speculative loops and `lf_body` leaf entries) plus standalone compute throughput/RSS gates against Node (run `M2-2` in isolation on an idle machine after touching optimizer passes).

---

## 4. Language Conformance (`test262`) & Ratchet

`scripts/test262.ts` runs `tc39/test262` (`test/language` and `test/built-ins`, strict mode only) at a pinned revision, fetched automatically into `.test262-cache/test262`:

```sh
blood build vein -o target/vein
bun scripts/test262.ts
```

- **Two engines**: executes the MIR VM (`vein run --vm`) over every in-contract test, and compiles a fixed, stratified sample across all areas in batches (`vein/src/emit_aot_batch.blood`, one `clang` link per batch) into native AOT executables. Tests that pass in the VM and fail in AOT are reported separately as **miscompiles**.
- **Contract exclusions**: `test262/exclusions.json` lists out-of-contract rules (`T2` built-in prototype mutation, `T3` lone surrogates, `T5` sloppy mode / `eval` / `with` / `new Function` / dynamic `import()` / multi-realm), each naming its contract clause.
- **Ratchet**: checked-in known failures live under `test262/known-failures/` split by area (one sorted path per line, plus `aot-miscompiles.txt`). In default (PR) mode, a run fails on any unlisted failure or unlisted AOT miscompile, while newly passing listed tests are reported with their count without failing the PR so parallel branches never conflict on the list. Pass `--strict-ratchet` (used on `main` / nightly) to also fail when listed entries now pass or are stale. Refresh the checked-in lists on `main` with:

```sh
bun scripts/test262.ts --update
```

- **Minimal replacement harness**: `test262/harness-minimal.js` stands in for `sta.js` and `assert.js` until plain function `.prototype`, `Error` `.constructor`/`.name`, and `Function.prototype.call` are implemented; all other `includes` (such as `propertyHelper.js`) load verbatim from upstream `test262/harness/`. Pass `--upstream-harness` to test against upstream `sta.js` + `assert.js`. Full JSONL results are written to `.test262-cache/results/latest.jsonl`.

---

## 5. Reproducing Failure Bundles & Cleaning Up

To dump a self-contained 4-layer diagnostic bundle (source, HIR/MIR, emitted LLVM IR, and VM vs AOT observations) for any `.ts` entry:

```sh
./target/vein repro path/to/case.ts -o /tmp/vein-repro-case
```

All automated tests use `std.r#test.TempDir` for automatic cleanup. Before committing, remove local build caches so `git status` stays clean:

```sh
rm -rf target dist .vein-cache bench/threert_circuit/target
```

---

## 6. Releasing

1. Set the same version in `vein/package.blood` and `VEIN_VERSION` (`vein/src/main.blood`); `blood test vein -k cli_version` checks that they agree.
2. Push the tag `v<version>`. [`release.yml`](../.github/workflows/release.yml) builds each platform, and publishes the GitHub Release once every archive is uploaded. Dispatching the workflow without a tag builds and tests without publishing.

[`scripts/package-release.sh`](../scripts/package-release.sh) builds the archive for the current platform into `dist/`, after running `doctor` and one program per runtime tier from the staged files with no `blood` on `PATH`. [`install.sh`](../install.sh) downloads, verifies and installs a published archive.
