# Vein Contributor & Agent Standing Orders

Architecture boundaries, Blood coding rules, and verification gates for working on Vein.

## Architecture & Semantic Boundaries

- Authoritative specifications:
  - [docs/language.md](docs/language.md) — Which language features are supported or refused. Vein is a small and fast compiler for modern strict TypeScript, and programs adapt to it. Do not add legacy features for test262 or for old packages.
  - [docs/architecture.md](docs/architecture.md) — Semantic contract (`T1–T6`), runtime safety invariants (`R01–R10`), memory model, and AOT specialization pipeline.
  - [docs/embedding.md](docs/embedding.md) — `vein build --staticlib` C11/Rust host ABI, lifecycle state machine, and adaptive nursery budget.
  - [docs/verification.md](docs/verification.md) — Build, smoke check, differential test, and cleanup runbook.
  - [docs/benchmarks.md](docs/benchmarks.md) — Reproducible multi-engine benchmark methodology and npm compatibility audit.
- Keep the entire workspace within **6 top-level Blood namespaces**: `vein.abi`, `vein.rt`, `vein.fe`, `vein.ir`, `vein.emit`, and `vein.verify`. Do not introduce deeper or extra package-level namespaces.
- `rt/`, `regex_rt/`, and `io_rt/` are pure data-plane microkernel static archives with **zero synchronous Blood-to-JS callbacks (`T1`)**:
  - Every protocol that can invoke user JavaScript (`Array`/`String` callbacks, `JSON` `toJSON`/`reviver`/`replacer`, getters/setters, `ToPrimitive`, iterator closing, Promise thenables) lives in `vein:prelude` and MIR/LLVM orchestration.
  - `NoGC` exports must never return thread-local scratch arena addresses.
  - `MayGC` exports accept only `*mut VmCtx` plus `RootIdx(u32)` or `ObjId(u32)` handles—never raw slices into the movable GC heap.
- Every generated LLVM IR call to a trap-guarded `@export` must check `blood_last_trap_code() != 0` immediately on return and terminate fail-closed via `_Exit(101)` before checking `exc_has`, consuming return values, or reloading roots.
- When an in-frame `catch` or `finally` handles an exception from a callee, `VmCtx.roots_top` rewinds only to the current frame's `frame_end`—never early to `frame_base`. Only a true function return or uncaught unwind resets `roots_top = frame_base` (`R01`). Generated LLVM functions must keep local native stack `alloca`s `<= 1 KiB` and enforce a `64 KiB` stack headroom guard in non-leaf prologues.
- Out-of-contract dynamic edge features (`T1–T6`) must fail loudly with a deterministic compile-time diagnostic or runtime exception—never silent miscomputation or memory corruption.

## Blood Toolchain & Coding Discipline

- `abi/` and `vein/` must maintain **zero `std.Unsafe`**. Controlled `std.Unsafe` is permitted only inside `rt/`, `regex_rt/`, and `io_rt/` for virtual-memory cage management and C-ABI boundaries.
- Annotate every top-level item and `pub struct` field explicitly with `pub` or `priv`. Replace unbounded recursion over AST/IR/object graphs with an explicit `Vec` worklist and `loop (...) { ... continue(...) }`.
- Do not write `//` comments inside `*_tests.blood` files; encode intent in descriptive test names and assertion messages.
- Inner loop: run targeted `blood test` suites. Finish gate: run `blood check abi/ rt/ regex_rt/ io_rt/ vein/`, `blood lint abi/ rt/ regex_rt/ io_rt/ vein/`, and `./target/vein doctor`.

## Oracle & Differential Testing

- When changing value encoding (`abi/`), cage/GC/root-stack/`SlabTable` state machines (`rt/`), call/exception emission (`vein/src/emit_*`), or closed-world specialization passes (`vein/src/ir_*`), validate against independent reference models (`pkg/verify` in `vein/src/verify_*`) and 4-way differential execution (`Node == MIR VM == AOT Normal == AOT StressMoveAll`).
- Reference models must share zero implementation code with production modules and verify reachability (`ReachTracker`) alongside mutation-calibration checks (`verify.breaks`).
- Bug fixes on covered modules must reproduce as a test failure before touching production code. Clean up `target/` and `.vein-cache/` before committing.
