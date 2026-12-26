# Embedding Vein in C, C++, and Rust (`--staticlib`)

`vein build --staticlib` compiles a TypeScript entry module and its entire transitive import graph into a self-contained static archive (`lib<name>.a`) and a C11 header (`lib<name>.h`). The native host owns threads, windows, GPU contexts, and the frame clock; TypeScript runs synchronously on the host thread whenever called.

```mermaid
flowchart LR
    TS["Entry .ts"] -->|"vein build --staticlib"| A["libframe.a + libframe.h"]
    A --> H["Native Host (C / C++ / Rust)"]
    H -->|"vein_export_*"| R["AOT TypeScript + GenImmix"]
    R -->|"declare function"| H
```

---

## 1. Building an Embeddable Archive

```sh
vein build --staticlib -v frame.ts -o libframe.a
```

- Produces `libframe.a` and `libframe.h`. The archive already bundles the required Vein runtime tier (`Tier 0`, `Tier 1`, or `Tier 2`), so the host never links a separate Vein library.
- Passing `-v` prints `vein: link the host with <archive> followed by <flags>` to `stderr`. Build scripts (`build.rs`, `CMakeLists.txt`, `Makefile`) should read link flags from that line instead of hardcoding platform libraries.
- Before replacing any existing output file, `vein build --staticlib` compiles and links a strict `clang -std=c11 -Wall -Wextra -Werror` probe referencing every exported symbol. If the probe fails, prior build outputs remain untouched.
- Vein refuses to overwrite an existing `.h` file unless it carries Vein's generated header marker.
- An installed `vein`, or one built in a checkout (`target/vein`, also through a symlink), finds its runtime from any directory. See [Runtime lookup](verification.md#runtime-lookup) to override it.

Complete runnable C11 and Rust hosts live in [`examples/embed/`](../examples/embed/):

```sh
# C11 host
clang -std=c11 edge.c libedge.a -lSystem -o edge

# Rust host (zero external crates)
rustc -O host.rs -L . -l static=frame -o frame
```

---

## 2. TypeScript <-> C ABI Type Mapping

Every `export function` in the entry module becomes `vein_export_<name>` in the generated header. Every top-level `declare function` becomes a required function pointer `host_<name>` inside `struct vein_host`.

| TypeScript Signature | C Parameter | C Return Out-Pointer |
|---|---|---|
| `number` | `double` | `double *out` |
| `boolean` | `uint8_t` (`0` or `1` only) | `uint8_t *out` |
| `type VeinHandle = number` | `uint32_t` | `uint32_t *out` |
| 9 numeric `TypedArray`s (`Uint8Array`, `Uint8ClampedArray`, `Int8Array`, `Uint16Array`, `Int16Array`, `Uint32Array`, `Int32Array`, `Float32Array`, `Float64Array`) | `const T *data, size_t count` | Not supported as return values |
| `void` | — | — |

### Boundary Semantics
- **Opaque resource handles (`VeinHandle` / `TsnHandle`)**: Validated as exact integers in `0..=4294967295`. `-1`, `0.5`, `NaN`, and `±Infinity` fail with `VEIN_ERR_ARGUMENT` or `VEIN_ERR_RESULT`. `-0` normalizes to `0` (matching JS `-0 === 0`). `type TsnHandle = number` is also recognized so a single `.ts` scene file compiles unchanged under both Vein and `tsn`.
- **Host -> TypeScript `TypedArray` parameters (Copied)**: Incoming `(data, count)` slices copy into a fresh `ArrayBuffer` owned by Vein, so TypeScript may retain views across frames safely. `NULL` is valid only when `count == 0`.
- **TypeScript -> Host `TypedArray` callback arguments (Zero-Copy Borrowed)**: Host callbacks receive a direct `(const T *data, size_t count)` pointer into the backing `SlabTable` byte slab—zero allocation and zero copy on 60–2,000 FPS render loops. The pointer is valid **only until the callback returns**; copy the slice if the host needs to retain it after returning. Detached views or mismatched element kinds throw `TypeError` in TypeScript before the host callback is invoked.
- **Compile-time boundary validation**: Passing strings, plain objects, optional/rest parameters, `async` functions, generators, or top-level `await` across the `--staticlib` entry boundary produces a compile-time diagnostic.

---

## 3. Runtime Lifecycle & Error Handling

```mermaid
stateDiagram-v2
    [*] --> UNINIT
    UNINIT --> UNINIT: invalid init args
    UNINIT --> ACTIVE: vein_embed_init(&host) == VEIN_OK
    UNINIT --> CLOSED: top-level module throw
    ACTIVE --> ACTIVE: vein_export_* / vein_embed_step
    ACTIVE --> CLOSED: vein_embed_close()
```

Each process hosts a single Vein runtime bound to the thread that called `vein_embed_init`. Once closed, it cannot be re-initialized in the same process.

| C Function | Behavior |
|---|---|
| `vein_embed_init(&host)` | Copies the callback table, initializes the 4 GiB pointer-compressed cage, and evaluates module top-level code (which may invoke host callbacks). |
| `vein_embed_step(&pending)` | Drains queued Promise microtasks and due timers (up to `1,024` jobs per call, never blocking or sleeping). Sets `*pending = 1` if work remains. |
| `vein_embed_close()` | Tears down the runtime, releases off-cage `SlabTable` buffers, and cancels pending timers. |
| `vein_embed_last_error()` | Returns a `NUL`-terminated UTF-8 diagnostic for the most recent non-`VEIN_OK` call (valid until the next Vein API call). |
| `vein_embed_nursery_budget_bytes()` | Reports the active adaptive Nursery byte budget for telemetry. |

| Status Code | Value | Meaning |
|---|---:|---|
| `VEIN_OK` | `0` | Call succeeded |
| `VEIN_ERR_STATE` | `1` | Uninitialized, already closed, called from the wrong OS thread, or re-entered from inside a host callback |
| `VEIN_ERR_ARGUMENT` | `2` | Invalid C argument (`NULL` pointer, non-boolean `uint8_t`, etc.); TypeScript did not run |
| `VEIN_ERR_EXCEPTION` | `3` | TypeScript threw an uncaught exception or produced an unhandled Promise rejection |
| `VEIN_ERR_RESULT` | `4` | Exported function ran, but its return value did not match the declared boundary type (for example out-of-range `VeinHandle`) |

- Except for an uncaught top-level exception during `vein_embed_init`, the runtime remains `ACTIVE` and usable after any error return.
- `vein_embed_last_error()` holds the error name and message. TypeScript that wants the location catches the error and reads `e.stack`, which works as in an executable.
- If a `host_<name>` callback returns a non-zero `int`, Vein converts it into a catchable JavaScript `Error` at the `declare function` call site. Rust callbacks must catch panics (`std::panic::catch_unwind`) and return a non-zero error code rather than unwinding across the `extern "C"` ABI.
- On an unrecoverable internal runtime invariant failure, Vein prints a diagnostic and terminates fail-closed via `_Exit(101)` rather than continuing with a corrupted heap.

---

## 4. Adaptive Nursery Budget & GC Controls

Frame-driven hosts want sub-millisecond GC pauses even when a frame allocates temporary matrices or closures. Embedded mode starts with a **1 MiB** Nursery budget (rather than the full semispace capacity used by batch CLI binaries) and adapts automatically at the end of each Minor GC based on the mean bytes allocated per **allocating host call**:

| Mean Bytes per Allocating Call | Budget Adjustment |
|---|---|
| `<= 4,096 B` | Halve budget (floor: `1 MiB`) |
| `4,097 B .. 8,192 B` | Hold steady (hysteresis band) |
| `> 8,192 B` | Double budget (ceiling: full Nursery capacity) |

Allocation-free `vein_embed_step` polls do not skew the denominator, and external `ArrayBuffer` byte slabs count toward allocation pressure.

- `VEIN_GC_NURSERY=<N|NK|NM>` pins a fixed Nursery byte budget (clamped to `>= 64 KiB`) and disables adaptive resizing.
- `VEIN_GC_STRESS=1` forces a moving collection at every allocation site—use this in CI to catch any host bug that retains a borrowed callback pointer past callback return.

---

## 5. Reproducing the ThreeRT Circuit 1080p Benchmark

[`bench/threert_circuit/`](../bench/threert_circuit/) compiles the exact same TypeScript 3D scene ([`circuit.ts`](../bench/threert_circuit/circuit.ts)—578 animated 3D instances, 10,460 `f32` matrix/color floats packed per frame) into a shared Rust + `wgpu` Metal/Vulkan offscreen renderer across **JavaScriptCore (FTL JIT)**, **JavaScriptCore (no-JIT sandbox)**, **`tsn`**, and **Vein**:

```sh
blood build vein -o target/vein
export VEIN=$PWD/target/vein VEIN_WORKSPACE=$PWD
# Optional: include tsn in the comparison
export TSN=/path/to/tsn TSN_HOME=/path/to/tsn-repo
bun bench/threert_circuit/run.ts
```

The harness renders strictly to an offscreen 1920×1080 texture (zero desktop windows opened), verifies all **627,600 floats** across 60 scripted frames and the final **1080p PNG/PPM pixels** against JSC (`max float diff == 0`, `max pixel diff == 0 / 255`), and then runs interleaved multi-round timing sweeps into `bench/threert_circuit/target/circuit/results.md`. Full results and analysis are documented in [benchmarks.md](./benchmarks.md#1-embedded-3d-engine-threert-circuit-1080p-webgpu).
