# Vein Architecture & Semantic Contract

Vein is an ahead-of-time (AOT) TypeScript and JavaScript compiler paired with an exact moving generational microkernel runtime, written 100% in Blood (`~80,000` LOC across 5 workspace packages, zero Rust crates, zero handwritten C runtime).

```mermaid
flowchart TB
  subgraph FE["1. Stateless Parallel Frontend & Linker (vein.fe)"]
    SRC["Erasable TypeScript / ESM / Static CJS + vein:prelude"] --> PARSER["Per-file Pratt Parser + Backtracking Type Eraser<br/>Parallel HIR lowering & ExportManifest extraction"]
    PARSER --> LINK["Lightweight Module Linker (zero TS type-graph solver)<br/>Value-export validation (TS1484) + lazy CJS factory wrappers"]
  end

  subgraph MID["2. Canonical MIR & Closed-World Specialization (vein.ir)"]
    LINK --> MIR["Canonical SSA MIR (5-state Completion)<br/>All JS callback protocols orchestrated in vein:prelude"]
    MIR --> VM["Register MIR VM (vein run --vm & differential oracle)"]
    MIR --> SPEC["Closed-World CHA + Cohen Display + Static Vtables<br/>ValueHints, pure-numeric twins, bounded NoGC call inlining"]
    SPEC --> REG["Register Compaction + Local Web Splitting<br/>Exact root frame [frame_base..frame_end) + shadow SSA slots"]
  end

  subgraph BE["3. Specialized LLVM IR & Tiered Static Linker (vein.emit)"]
    REG --> EMIT["LLVM IR Emitter + Two-Level BLAKE3 Object Cache<br/>Inline BoxF64, PACKED_F64 arrays, TypedArray LICM, frameless leaf entries<br/>Speculative regions/loops with side-effect-exact deoptimization"]
    EMIT --> SNAP["PROT_READ Static Snapshot<br/>Literal strings + precomputed 64B UTF-16 checkpoints + sealed prototypes"]
    EMIT --> CLANG["Parallel clang -O2/-O3 + Dead-Stripped Single Runtime Archive"]
    SNAP --> CLANG
  end

  subgraph RT["4. Callback-Free Blood Microkernel Runtime (vein.rt)"]
    CAGE["4 GiB Pointer-Compressed Unified Cage<br/>PROT_READ Static | Copying Nursery | Immix Old-Space | Non-Moving LOS"]
    SLAB["Off-Cage SlabTable for Raw ArrayBuffer Bytes<br/>Strong TypedArray buffer edges + per-request (req_id, gen) I/O pinning"]
    TIERS["Tier 0: libvein_rt.a (68 KB floor)<br/>Tier 1: libvein_regex.a (/u RegExp rewrite + pkg/regex)<br/>Tier 2: libvein_io.a (Poller, bsqlite, http, time, zlib)"]
  end

  VM --> RT
  TIERS --> CLANG
  CLANG --> OUT["Standalone Native PIE  or  --staticlib (.a + .h)"]
```

---

## 1. The Closed-World Semantic Contract (`T1–T6`)

Vein refuses to pay a permanent 10x runtime tax across 100% of code just to preserve ~1% of legacy ECMAScript dynamic reflection hazards. Every in-contract program executes with exact semantics; every out-of-contract construct fails loudly at compile time or at the slow-path entry with a deterministic diagnostic—never undefined behavior or silent miscomputation.

[The language Vein compiles](language.md) lists the features this leaves in and out.

| ID | Explicit Tradeoff (Rejected / Normalized Edge) | Architectural Payoff |
|---|---|---|
| **`T1`** | **Zero synchronous Blood-to-JS callbacks.** No `@export` runtime function ever calls back into user JavaScript synchronously. `NoGC` exports never allocate; `MayGC` exports take only `*mut VmCtx` + `RootIdx(u32)` / `ObjId(u32)`. | Every user-extensible JS protocol (`Array`/`String` callbacks, `JSON` `toJSON`/`reviver`/`replacer`, getters/setters, `ToPrimitive`, iterator closing, Promise thenables) compiles inside self-hosted `vein:prelude` as ordinary AOT code—zero cross-ABI trampoline tax and full LLVM inlining. |
| **`T2`** | **Sealed built-in prototypes & sealed `class` layout.** Mutating built-in prototypes outside top-level startup patches, or redefining/deleting declared fields or `setPrototypeOf` on unmarked `class` prototypes/instances, throws `TypeError` (exit code `70` if uncaught). Shadowing on plain open `{}` receivers remains legal. | Constructed `class` instances keep permanent fixed field offsets across arbitrary calls, dispatch via direct calls or static vtables, and store built-in prototypes in `PROT_READ` static memory (`0 / 28` false positives across audited npm packages). |
| **`T3`** | **USV UTF-8 strings & Unicode `/u` RegExp semantics.** Unpaired lone surrogates normalize to `U+FFFD` at literal, JSON, and mid-surrogate `slice` boundaries (`toWellFormed` semantics); `RegExp` uses Unicode scalar semantics with an explicit JS dialect rewriter. | Direct UTF-8 interoperability with OS filesystems, HTTP, SQLite, and `std.json.Pull`, backed by pure Blood `pkg/regex` (`pike_unicode` + PCRE backreference engine) instead of a multi-megabyte ICU/JIT regex bundle. |
| **`T4`** | **Single-file erasable TypeScript.** Aligns with TypeScript 5.8 `--erasableSyntaxOnly` + `--verbatimModuleSyntax` + `useDefineForClassFields: true`. Unmarked type-only value imports fail with `TS1484`; `namespace` value merging and `const enum` across files are rejected. | Every source file parses and lowers to HIR in parallel (`std.tasks.par_map`) with zero TypeScript type-graph solver; a lightweight `ExportManifest` linker validates runtime value exports in milliseconds. |
| **`T5`** | **Strict mode & static module graph.** Always strict. `eval`, `new Function` (including indirect alias access), `with`, sloppy `arguments` aliasing, and dynamic `require(expr)` are blocked at both compile time and runtime intrinsics. | Lexical scopes and call graphs are closed at compile time. Locals stay in SSA registers; ESM preserves live bindings, TDZ, and top-level `await`; static `node_modules` CJS runs via lazy call-site factory wrappers. |
| **`T6`** | **Single canonical `BoxF64` & unified cage + external byte slabs.** Boxed numbers have a single canonical IEEE-754 `f64` representation (no `SMI` tag split; loop integers unbox to `i32`/`f64` in SSA). Large objects (`>= 8 KiB`) live in non-moving in-cage LOS; raw `ArrayBuffer` bytes live in an off-cage `SlabTable`. | Eliminates `SMI vs HeapNumber` branches from generic arithmetic and hashing, keeps one pointer-decompression formula across the entire heap, and guarantees moving GC never relocates active I/O buffers. |

---

## 2. Runtime Safety Invariants (`R01–R10`)

These ten invariants govern the compiler/runtime boundary and are enforced by L0–L2 verification suites:

- **`R01` · Two-Watermark Exact Root Stack & Native Stack Moat**: Each `MayGC` frame reserves `[frame_base .. frame_end)` once on entry. When an in-frame `catch` or `finally` intercepts a thrown exception, `roots_top` rewinds only to `frame_end` (preserving live frame locals across allocations inside `catch`/`finally`) and resets to `frame_base` only on function exit. Local LLVM `alloca`s are capped at `<= 1 KiB`, and non-leaf prologues enforce a `64 KiB` stack headroom check that converts deep recursion into a catchable JS `RangeError`.
- **`R02` · Unified 4 GiB Pointer-Compressed Cage & Dual Remembered Sets**: The cage partitions virtual address space into `[PROT_READ Static Snapshot | Copying Nursery | 32 KiB-Block Immix Old-Space (< 8 KiB) | Non-Moving In-Cage LOS (>= 8 KiB)]`. The LOS is the last region: it starts small and doubles, up to the end of the cage, when a collection does not free enough. Every `ObjId(u32)` decodes via `heap_base + (zext(id) << 3)`. Cross-generational edges use a 512 B card table + 128 B Immix line-start header for `< 8 KiB` objects and a per-object `los_dirty_set` for `>= 8 KiB` objects.
- **`R03` · Off-Cage `SlabTable` & Per-Request I/O Pinning**: Raw `ArrayBuffer` bytes live outside the movable cage in `SlabTable` records. `TypedArray`, `DataView`, and `subarray` headers hold a strong `buffer_id: ObjId` edge to their parent `ArrayBuffer`. Async I/O operations pin `(req_idx, gen)` and increment `active_io_reqs`, rejecting `detach`/`transfer` until completion or confirmed cancellation.
- **`R04` · Three-Way Sealed Class Proof (`Cohen Display × INIT_DONE × Target`)**: Subclasses reuse inherited public field slots and pre-fill uninitialized slots with `VAL_TDZ_UNINIT` (`INIT_DONE = 0`). Specialized fast entries check both class membership (via O(1) Cohen Display / subclass bitset) and `INIT_DONE == 1` in a single header load, falling back to slow paths during partial base construction while isolating dynamic undeclared tail properties in `ext_shape_id + overflow_vec`.
- **`R05` · Target-Precise Write Authority & `proto_epoch`**: Property writes distinguish lookup `Holder` from target `Receiver`. Open objects `{}` freely shadow inherited prototype methods via `CreateDataProperty`. Sealed checks trigger only when the final mutation target itself carries `OBJ_FLAG_SEALED_BUILTIN` or `OBJ_FLAG_SEALED_CLASS` (or `CLS_PROTO_TAINT_BIT` when a subclass prototype shadows an inherited method). Monomorphic prototype/negative ICs guard against a monotonic Realm `proto_epoch`.
- **`R06` · JS `/u` RegExp Dialect Rewriter**: Pure Blood AST rewriting maps JS line terminators (`\n`, `\r`, `\u2028`, `\u2029`), ASCII `\d`/`\w` (plus `/iu` Kelvin/long-s folds), full JS `\s`, ES2018 named capture groups `(?<name>...)`, lookarounds, and unset backreferences onto `pkg/regex` (`pike_unicode` DFA/PikeVM + PCRE engine) with step-wise `AdvanceStringIndex`.
- **`R07` · Half-Surrogate UTF-16 Cursors & Code-Unit Ordering**: UTF-16 indexing over USV UTF-8 returns `(scalar_byte_idx, in_surrogate_mid)` using O(1) byte indexing for ASCII strings and binary search over 64-byte UTF-16 checkpoints (precomputed at compile time for static literals). Relational `< / <= / > / >=` preserves UTF-16 code-unit lexicographical order.
- **`R08` · Single-Document Source-Order JSON**: `JSON.parse` streams through Blood's `std.json.Pull` with a final `at_end()` check, preserving source key insertion order, `CreateDataProperty` `"__proto__"` data semantics, `±Infinity` float overflow vs syntax errors, and `vein:prelude` post-pass `reviver` traversal.
  - The parser takes a stable byte snapshot of movable input. A bounded, document-local cache and the preceding sibling's ordered keys reuse immutable key strings. Every parsed object owns its mutable key and value arrays. Common frames use spare root slots and deeper documents or small root stacks use traced spill storage. Documents beyond the pull parser's depth limit restart with `std.json.Doc` up to depth 512.
  - With an omitted, null or undefined replacer, `JSON.stringify` can traverse ordinary data without JS calls or allocations in the cage. Initialized sealed instances qualify when their fixed slots match the class layout and they have no dynamic extensions. Ordered key identities guard cached escaped labels. Prototype checks last only for the current walk and `proto_epoch`. Before an observable operation, root every open receiver, transfer the prefix and indentation, snapshot enumeration keys and resume at the unread property or array index. A callback can then mutate later values without revisiting earlier ones.
- **`R09` · Lazy Call-Site CJS Factories**: Static `require("...")` targets in `node_modules` compile into `cjs_factory_<id>` functions invoked lazily when control reaches the `require` call site—preserving circular partial `exports` visibility, `module.exports` replacement, and retry-on-throw semantics.
- **`R10` · 16-Byte Value-Returned `PropDesc` & Fail-Closed Trap 101**: Property lookup exports return `@repr(C)` 16-byte `{ kind_and_flags, payload_val }` descriptors by value (`DATA`, `ACCESSOR` closure `ObjId`, or `PROXY_STOP`) so generated LLVM dispatchers invoke getters on the original receiver outside Blood. Every `@export` call checks `blood_last_trap_code() != 0` first and exits with code `101` on internal runtime traps.

---

### Own properties, integrity and internal slots

`abi/src/property.blood` defines complete data and accessor descriptors. An update is six ordered fields with a hole for each omitted member. An explicit `undefined` therefore clears a getter or setter. MIR reads inherited descriptor members and executes getters in ECMAScript order. Both engines use the same validation routine, with a receiver-specific check for extensibility, array length, integer-indexed views and the existing T2 restrictions. A batch of descriptors is converted before the first write. A module export reads its live binding in MIR before reporting a public data descriptor.

A normal record needs no additional words. A dynamic table already stores the property kind in the low byte, plus writable (`0x100`), declared member (`0x200`), non-configurable (`0x400`) and non-enumerable (`0x800`) bits. A virtual prototype projection (`0x1000`) is omitted from own keys. Slot 4, formerly a duplicate of the key count, stores the integrity level. Sealing removes configurability and freezing also removes data writability at lookup time. These restrictions apply to declared fields even when their values remain in fixed slots. A sealed class layout alone does not imply `Object.isSealed`.

- Plain JSON records keep their two arrays until a descriptor change requires the dynamic table. Unusual descriptors cause the direct JSON walk to resume at the next unread key.
- Dense arrays keep their backing store. The existing low metadata word points to the optional table for named keys, exceptional index attributes, a read-only length or an integrity level. The same nonzero word already rejects speculative packed-array stores. The class store guard includes the restricted-record bit in its existing header mask. A typed view holds its table edge in the low half of word 3, with byte length still in the header. The collector traces both the table and the buffer.
- String keys, symbol atoms and private atoms have distinct identities even with identical text. Native atom tags participate in equality. The VM escapes leading NULs when entering its key domain. A user string can begin with any code unit. Private slots never enter public key lists or inherit the receiver's integrity restrictions.
- `OwnKeys` returns enumerable strings. Its `inherited` mode walks prototypes and also records non-enumerable shadows. `PropertyOp` with `OWN_ALL` snapshots indices in ascending order, remaining strings in insertion order, then symbols. Consumers that execute user code recheck each descriptor before copying its value.

### String storage and append ownership

A JS string header always reports its own byte and UTF-16 lengths. Short and balanced pairs stay flat. Appending a suffix at most half the size of a flat left operand of at least 96 bytes starts a growable backing. Further appends to a prefix keep using this representation. A two-word immutable prefix header describes each result. Its high metadata word is a traced id for contiguous, geometrically grown storage. Only the prefix ending at the current write frontier can extend that storage. Appending to an older prefix forks the bytes. Static literals remain read-only. Large storage goes directly to LOS and growth can retry with an exact flat allocation under memory pressure.

Readers borrow `string_payload` until the next safepoint. They never flatten or allocate to resolve a prefix. Dynamic non-ASCII strings carry 64-byte checkpoints after their payload, and prefix lookups bound the shared index to their own length. The first non-ASCII append indexes the preceding ASCII text once. Later appends index only new boundaries. The GC traces and rewrites the prefix edge, including on promotion. No byte or checkpoint in a published non-ASCII prefix changes.

### Hash tables and object identity

`Map` and `Set` share one insertion-ordered table (`rt/src/hash_table.blood`, layout in `abi/src/hash_table.blood`). Entries sit in a flat `[key, value, ...]` array. An open-addressed index holds `(hash << 32) | (entry + 1)`. Up to 8 entries are scanned without an index. A full table is never resized in place: growing compacts into a successor and links it, and an iterator on the old table finds its new position by counting live entries before it. Lookup, insertion without growth, and iteration run inline in generated code (`emit_aot_table.blood`). The runtime handles growth, removal, first-time identity hashes and old-to-young edges.

Objects are hashed by identity, and the collector moves them, so the hash is stored in the object. Two alternatives were rejected: a side table keyed by address needs a rehash after every minor collection, and a dedicated header word costs 8 bytes per object. Instead the hash uses a header half that is usually free: the extension-table id of a record, or the custom-prototype id of an array. `IDENTITY_HASH_TAG` (bit 31, never set in an id) tells them apart. When a record gains an extension table, the hash moves into the header of that table. `object_identity_hash` is `NoGC` and independent of the table, so weak collections can use it as it is; they only need weak edges from the collector.

## 3. Closed-World AOT Optimizations

### Canonical `BoxF64` NaN-Boxing
Every boxed JS value is a 64-bit word (`vein.abi.Val`):
- High 16 bits `<= 0xFFF0`: canonical IEEE-754 `f64` (3 ARM64 instructions to box/check, preserving `-0.0`).
- `0xFFF9`: singletons (`false`, `true`, `null`, `undefined`).
- `0xFFFA`: internal sentinels (`ARRAY_HOLE`, `TDZ_UNINIT`)—never observable by user JS.
- `0xFFFB`: `ObjId(u32)` compressed 8-byte-aligned offset into the 4 GiB cage.
- `0xFFFC`: monotonic `SymbolId(u32)`.

### `ARRAY_SHAPE_PACKED_F64` (`shape_id = 2`)
Empty arrays `[]` and all-number literals `[1, 2, 3]` start in `ARRAY_SHAPE_PACKED_F64`, promising that every slot in `0..aux_len` is a canonical boxed `f64` with zero holes and zero object references:
- Hot numeric reads/writes load and store contiguous `double` elements directly, allowing LLVM to emit ARM64 NEON vector instructions.
- Any non-number write or sparse hole transitions the array one-way to generic `shape_id = 0` before writing.
- Both Nursery and Immix GC scanners skip scanning the element payload of `PACKED_F64` arrays while still tracing `meta_word`.

### Static `TypedArray` View Specialization & Loop Hoisting
`vein/src/ir_hints.blood` propagates static concrete array/view hints (`Float32Array`, `Float64Array`, `Int32Array`, `Uint8Array`, etc.) from `new TypedArray(...)`, type annotations, sealed class fields, and module bindings. Loops hoist view header validation (`!detached`, concrete `TypedArrayKind`, `byte_offset`, `data_ptr`, `elem_len`) into loop preheaders so inner bodies execute direct native typed loads and stores.

### Speculative Regions, Speculative Loops, Frameless Leaf Entries & Bounded Inlining
- **Speculative SSA Regions & Loops** (`emit_aot_region.blood`, `emit_aot_m2_loops.blood`): Straight-line numeric blocks and hot inner loops compile with merged upfront guards (including pairwise pointer non-aliasing guards for sealed class writes) over unboxed `double`/`i32` SSA registers. If any guard fails, execution jumps cleanly to the exact first unapplied instruction in the generic path without repeating or dropping side effects.
- **Frameless Leaf Entries** (`emit_aot_leaf.blood`): Allocation-free, loop-free functions get an auxiliary entry point that skips `frame_enter`/`frame_leave` root-stack traffic altogether, runs all guards upfront, and commits deferred writes at the exit block (shrinking 4×4 matrix multiplication `Mat4.multiplyMatrices` from ~20,000 lines of generic IR assembly to ~460 lines of straight-line scalar/SIMD code).
- **Bounded Short-Call Inlining** (`ir_inline.blood`): Module functions and monomorphic sealed class methods (`<= 28` work instructions, `<= 4` basic blocks, depth `<= 2`, caller delta `<= 40` work instructions) inline directly in MIR behind an `IsClassDirect` receiver guard placed at the original method-lookup site.
- **Pristine Array Iteration & Fast Allocation** (`emit_aot_alloc.blood`): `for..of`, array destructuring, and array spread test `IsPristineArray` once at loop entry and iterate by index without allocating iterator/result objects. Sealed class `new C(...)` and multi-argument `arr.push(a, b, ...)` bump-allocate and write slots inline.

### Adding a built-in

Most built-ins are TypeScript in `vein/builtins/`. They go through the normal parser, lowering, optimizer and both backends, so there is one implementation for the VM, native code and `--staticlib`.

1. Edit or add `vein/builtins/<topic>.ts`. An `export class` or `export function` becomes a global. Members of existing objects go into an `$extend` block, one member per entry at two spaces of indent:

   ```ts
   $extend("Array.prototype", {
     at(index: any): any { ... },
   });
   ```
2. Use the `$` intrinsics from `vein/builtins/intrinsics.d.ts` instead of user-visible methods, which user code could have replaced. Validate the receiver, then coerce arguments in the order the specification lists them.
3. Run `node scripts/embed-builtins.ts`. It regenerates `vein/src/fe_builtin_sources.blood`; a test fails when that file is stale.
4. Add cases to `vein/src/verify_builtin_tests.blood`. Each runs in Node, the VM, and native code under three collector modes.

Rules of these files:

- **Selection is by name, and when in doubt a member stays.** A global is kept when the program names it, a class member or `$extend` entry when its name is read anywhere (`ir_builtins.blood`). For keys computed at run time, `ir_builtin_keys.blood` asks whether the key could be a name:
  - *Proven* not to be one (loop counters, arithmetic): nothing is kept.
  - *Declared* a number (`i: number`, `items.length` of an array, an element of a typed array): nothing is kept, but the prototypes carry a record of what is missing, and a lookup that finds nothing and hits that record throws a `TypeError` naming the member.
  - Anything else, including `key in object` and `Object.getOwnPropertyNames`: every member is kept, about 100 KB. The five string methods that need the regular expression engine are the exception. They must appear somewhere in the source, and throw as above otherwise.
- **Functions look native.** `name` and `length` come from the source, where a default value ends the count as in the specification. Members are non-enumerable. Methods are not constructors.
- **Iterators** also define `$step()`, which returns the next value or `$hole()`. Loops and spreads use it and allocate no result object. A loop looks for the iterator's `return` once, when it starts; built-in iterators have none, so the body runs without a `try` region. Their `next` is read-only, because loops do not call it.
- **New runtime primitives** are one row in `ir_rt_ops.blood`, an `@export` in `rt/`, its re-exports in `regex_rt/` and `io_rt/`, and an implementation in `ir_mir_vm_rt.blood`.

Hand-emitted MIR (`emit_prelude_module`) remains for the functions the optimizer matches on, such as `push`, `map` and `charCodeAt`. `prelude_usage` derives its flags from the same reference scan.

---

## 4. Three-Tier Single-Archive Runtime Ladder

Linking multiple Blood `staticlib` archives into one C link line would duplicate embedded `std.rt` symbols. Vein solves this cleanly with a **three-tier single-archive ladder** combined with per-subsystem `@export` entry points and `-Wl,-dead_strip`:

| Tier | Archive | Selected When | Typical Stripped PIE Size |
|---|---|---|---|
| **Tier 0** | `libvein_rt.a` (`rt/`) | Pure TS/JS compute, classes, closures, `Promise`, JSON, `TypedArray` | **`68 KB`** (`hello` / `vein doctor`) |
| **Tier 1** | `libvein_regex.a` (`regex_rt/` + thin `rt` forwards) | Program uses `RegExp` literals, `new RegExp`, or regex `String` methods | `~700 KB – 1.4 MiB` |
| **Tier 2** | `libvein_io.a` (`io_rt/` + thin `rt` & `regex_rt` forwards) | Program uses timers or `vein:{sqlite,http,time,zlib}` (8 split `@export` symbols dead-strip unused subsystems) | **`1.55 MiB`** (`cli_log_analyzer.ts`) to **`6.96 MiB`** (full HTTP + SQLite + TLS + RegExp + zlib) |

---

## 5. Workspace Package Map

| Directory | Namespace(s) | `std.Unsafe` | Responsibility |
|---|---|---|---|
| `abi/` | `vein.abi` | **0** | `BoxF64` NaN-boxing, `HeapHeader`, `@repr(C) VmCtx`, `PropDesc`, realm slot constants |
| `rt/` | `vein.rt` | Cage & C-ABI boundary | Tier 0 microkernel (`libvein_rt.a`): 4 GiB cage, GenImmix GC, root stack, UTF-8/JSON, `TypedArray`, `SlabTable` |
| `regex_rt/` | `vein.rt` | Thin FFI bridge | Tier 1 archive (`libvein_regex.a`): JS `/u` dialect rewriter, ES2018 named groups, `std.hot` generational handles over `pkg/regex` |
| `io_rt/` | `vein.rt` | Thin FFI bridge | Tier 2 archive (`libvein_io.a`): `Poller` event loop, O(1) timer table, `vein:sqlite`, `vein:http`, `vein:time`, `vein:zlib`, and safe MIR VM bridge |
| `vein/` | `vein.{fe,ir,emit,verify}` | **0** | Parallel TS/JS frontend, module linker, SSA MIR & MIR VM, closed-world optimizer, LLVM emitter, `--staticlib` packager, CLI, and L0–L3 verification suites |
