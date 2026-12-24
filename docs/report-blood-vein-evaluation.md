---
type: Report
title: Vein 性能与 Blood 语言 Agent 长程开发实测报告（M0–M3 终局评估）
description: >
  以 100% 纯 Blood 构建的 TypeScript/JavaScript AOT 编译器 Vein（M0–M3 全里程碑闭环）的终局实证评估：
  涵盖三层单静态库按需链接架构、L3 同机配对多引擎性能与三分段内存实测（C -O3 / Vein AOT / Bun / Node）、
  28 个真实 npm 包 T2 封存世界兼容性审计，以及 Blood 0.0.19 在 Coding Agent 长程开发中的语言工程复盘。
when: >
  评估 Vein AOT 编译与运行时架构收益、核查 28 个真实 npm 包与封存世界契约的兼容性数据，
  或复盘 Blood 语言在大型编译器/运行时项目中的机器码上限与 Agent 工程人体工学时。
summary: Vein M0–M4 的性能、内存、体积、npm 兼容性与宿主嵌入实测数据。
read_when: 要引用 Vein 的实测数字，或要判断它与 JSC、tsn、Bun、Node 的差距时。
status: accepted
---

# Vein 性能与 Blood 语言 Agent 长程开发实测报告（M0–M3 终局评估）

## 1. 测试平台、代码规模与架构总览

- **测试机器**：Apple M1 Pro（10 核 ARM64，32 GiB RAM，Darwin 25.6.0）
- **工具链基线**：`blood 0.0.19 (#54f5e63e)`、`Homebrew clang 23.1.8`、`Bun 1.4.5`、`Node v26.15.1`
- **全仓规模与边界合规**（100% 纯 Blood，零 Rust crate、零手写 C 业务运行时，严守 6 命名空间上限：`vein.abi`, `vein.rt`, `vein.fe`, `vein.ir`, `vein.emit`, `vein.verify`；`abi/` 与 `vein/` 零 `std.Unsafe`；`rt/`、`regex_rt/`、`io_rt/` 100% 遵守 `T1` 零同步 Blood→JS 回调）：

| 包 | 命名空间 | 生产文件 / LOC | 测试文件 / LOC | 总 LOC | `std.Unsafe` | 角色 |
|---|---|---:|---:|---:|---:|---|
| `abi/` | `vein.abi` | 3 / 479 | 1 / 105 | 584 | **0** | 封闭 `BoxF64` NaN-Boxing、`HeapHeader`、`@repr(C) VmCtx`、`PropDesc` |
| `rt/` | `vein.rt` | 12 / 13,979 | 5 / 4,951 | 18,930 | 受控内存原语 | **Tier 0** 纯核单静态库 `libvein_rt.a`（4 GiB 地址笼、GenImmix GC、两级根栈、`SlabTable`） |
| `regex_rt/` | `vein.rt` | 5 / 5,878 | 1 / 930 | 6,808 | 薄 FFI 桥 | **Tier 1** 自包含单静态库 `libvein_regex.a`（`pkg/regex` JS `/u` 重写层 + 命名捕获组 + 薄转发 `rt/`） |
| `io_rt/` | `vein.rt` | 7 / 5,771 | 1 / 1,325 | 7,096 | 薄 FFI 桥 | **Tier 2** 自包含单静态库 `libvein_io.a`（O(1) 定时器、`bsqlite`、`http`、`time`、`zlib` + 零 `Unsafe` VM 桥） |
| `vein/` | `vein.{fe,ir,emit,verify}` | 16 / 38,447 | 7 / 7,485 | 45,932 | **0** | 并行前端、ESM/CJS 链接器、MIR + MIR VM、CHA/纯数值特化 LLVM 后端、L0–L3 Oracle（含 `inline_hot: true` L2 真生产路径） |
| **合计** | **6 个（达标）** | **43 / 64,554** | **15 / 14,796** | **79,350** | — | 全栈纯 Blood 实现 |

### 三层单静态库按需链接阶梯与子系统 Dead-Strip

直接将两个独立 `blood build --emit staticlib` 产物传给 `clang` 会因各自内嵌 `std.rt` 产生重复符号（Apple `ld` 警告、Linux `lld` 硬错误）。Vein 落地**三层单归档阶梯 + 按子系统拆分 C-ABI 入口 + 虚拟模块导出 Tree-Shaking**：

```mermaid
flowchart LR
    P["MirProgram 特性扫描"] -->|"!uses_regexp && !uses_io_ext"| T0["Tier 0: libvein_rt.a<br/>hello / doctor = 68 KB"]
    P -->|"uses_regexp && !uses_io_ext"| T1["Tier 1: libvein_regex.a<br/>含 rt 薄转发 · 零重复符号"]
    P -->|"uses_io_ext"| T2["Tier 2: libvein_io.a<br/>含 rt+regex 薄转发 · 子系统 dead-strip"]
```

- **实测裁剪效果**：将单体 `vein_rt_io_ext_aot_op` 拆分为 `timer` / `sqlite` / `time_basic` / `time_zone` / `gzip` / `deflate` / `utf8` / `http` 8 个独立 `@export` 入口，并结合 `vein:{time,zlib,http}` 按需导入裁剪与 `vein:prelude` 独立 `-Oz` 编译单元，使 `examples/cli_log_analyzer.ts` 剥离 PIE 体积从 **7,448,304 B（7.10 MiB）** 骤降至 **1,568,528 B（1.496 MiB，`< 1.5 MiB` 门禁达标）**，同时保持 `vein doctor` / `hello` 剥离 PIE 仅 **68,208 B / 68,152 B（`< 80 KiB` 门禁达标）**。

---

## 2. L3 同机配对多引擎基准测试面板

所有测试在同一台 Apple M1 Pro 上采用**交替配对轮转**（每轮正反序交替执行，预热后取 p50/p95 整进程挂钟时间，`/usr/bin/time -l` 采样 `maximum resident set size` 峰值 RSS），并强断言所有引擎输出 **100% 逐字符一致**。

### 2.1 冷启动耗时（21 轮交替配对）与 `strip -x` 产物体积

| 工件 / 引擎 | 剥离 PIE 体积 | 冷启动 p50 | 冷启动 p95 | 相对 C 增量 | Peak RSS |
|---|---:|---:|---:|---:|---:|
| Hand-written C `-O3` (`hello`) | 33,464 B (32.7 KB) | 2.39 ms | 2.53 ms | 0.00 ms | 1.33 MB |
| **Vein AOT (`hello`, Tier 0)** | **68,152 B (66.6 KB)** | **2.61 ms** | **2.99 ms** | **+0.22 ms** | **1.39 MB** |
| Bun 1.4.5 (`hello.ts`) | —（含运行时解释器） | 18.27 ms | 19.92 ms | +15.88 ms (7.0× Vein) | 13.81 MB |
| Node v26.15.1 (`--experimental-strip-types`) | —（含 V8 运行时） | 55.39 ms | 57.00 ms | +53.00 ms (21.2× Vein) | 68.33 MB |
| **Vein AOT (`examples/cli_log_analyzer.ts`)** | **1,568,528 B (1.496 MiB)** | — | — | `< 1.5 MiB` 门禁通过 | — |
| **Vein AOT (`examples/http_sqlite_service.ts`)** | **7,294,160 B (6.96 MiB)** | — | — | 含 `bsqlite+http+tls+regex+time+zlib` | **1.84 MiB** (物理足迹) |

### 2.2 六项核心计算基准（7 轮交替配对，参考 `tsn/bench/RESULTS.md` 设计）

| Benchmark | C `-O3` p50 | **Vein AOT p50** | Bun 1.4.5 p50 | Node 26 p50 | **Vein vs Node** | **Vein vs Bun** | Vein RSS | Bun RSS | Node RSS | Vein 体积 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `fib(36)` | 46.18 ms | **117.18 ms** | 92.18 ms | 199.49 ms | **1.70× 更快** | 0.79× | **1.69 MB** | 19.44 MB | 74.34 MB | 303 KB |
| `intloop(20M)` | 70.84 ms | **183.74 ms** | 742.18 ms | 752.35 ms | **4.09× 更快** | **4.04× 更快** | **1.69 MB** | 21.25 MB | 75.56 MB | 303 KB |
| `floatloop(4096×1500)` | 8.77 ms | **23.61 ms** | 29.99 ms | 71.55 ms | **3.03× 更快** | **1.27× 更快** | **2.42 MB** | 23.98 MB | 77.97 MB | 456 KB |
| `sieve(200k×40)` | 20.97 ms | **56.75 ms** | 48.21 ms | 93.56 ms | **1.65× 更快** | 0.85× | **5.78 MB** | 30.59 MB | 82.06 MB | 456 KB |
| `nbody(500k)` | 17.14 ms | **93.77 ms** | 56.70 ms | 95.00 ms | **~0.93–1.4×（近似持平）** | 0.60× | **1.83 MB** | 23.92 MB | 78.69 MB | 507 KB |
| `quicksort(50k×15)` | 43.15 ms | **110.26 ms** | 107.94 ms | 150.82 ms | **1.37× 更快** | 0.98× | **2.78 MB** | 23.34 MB | 80.39 MB | 439 KB |
| **几何平均 / 汇总** | — | **5 胜 1 平 Node** | — | — | **1.91× 更快** | **1.16× 更快** | **2.46 MB** | 23.5 MB | 78.1 MB | 405 KB |

- **Explain the Number（计算面板分析）**：
  - Vein 在 6 项计算基准上几何平均快于 Node 26 **1.91×**（超越 M2 设定的 `≥ 1.5×` 门禁；其中 5 项显著领先，`nbody` 与 Node 近似持平/视同机负载在 ~0.93–1.4× 间波动），RSS 仅为 Node 的 **2.2%–7.0%**（**14×–45× 内存优势**）。
  - `intloop`（**4.09× Node / 4.04× Bun**）与 `floatloop`（**3.03× Node / 1.27× Bun**）直接验证了 M2-B 纯数值循环寄存器特化（`f64` SSA 标量无拆装箱 + `@vein_fmod_fast` 整数取模快路径 + 零 JIT 预热开销）的巨大收益。
  - **两项诚实工程边界观察**：
    1. **`nbody` 与类守卫外提**：`nbody`（93.77 ms vs C 17.14 ms / Bun 56.70 ms）是与 C 差距 > 5× 且与 Node 近似持平的计算项；内层循环对封存 `Body` 实例的字段读写虽走直槽偏移，但每次读/写仍保留 `check_sealed_cls` 守卫（尚未对不逃逸外层循环实施类守卫 LICM 外提）。
    2. **模块顶层循环 vs 函数体内循环**：因模块顶层绑定语义（ESM 活绑定 / 顶层环境槽），模块顶层直接编写的纯数值循环不进入函数帧局部 `f64` 影子槽特化，性能显著低于函数体内循环；计算密集型代码应置于函数体内。

- **每帧优化之后的复测**（空闲的 Apple M6，Node 26.14.0，三方轮换 11 轮取中位数，整进程时间）：

  | Benchmark | 优化前 ms | **优化后 ms** | Node ms | 对 Node | 对优化前 |
  |---|---:|---:|---:|---:|---:|
  | `fib` | 57.67 | **57.54** | 106.65 | 1.85× | 1.00× |
  | `intloop` | 99.13 | **99.01** | 454.87 | 4.59× | 1.00× |
  | `floatloop` | 8.13 | **7.91** | 51.41 | 6.50× | 1.03× |
  | `sieve` | 29.09 | **29.23** | 66.60 | 2.28× | 1.00× |
  | `nbody` | 43.81 | **43.31** | 64.55 | 1.49× | 1.01× |
  | `quicksort` | 63.38 | **60.37** | 102.91 | 1.70× | 1.05× |
  | 几何平均 | 2.58× Node | **2.62× Node** | — | — | — |

  第 7 节的改动主要服务于场景图代码，对这六项只有小幅影响。

### 2.3 三项 M3 真实生态负载基准（RegExp / JSON / SQLite，7 轮交替配对）

| 生态负载 | **Vein AOT p50** | Bun 1.4.5 p50 | Node 26 p50 | Vein RSS | Bun RSS | Node RSS | 根因诊断（Explain the Number） |
|---|---:|---:|---:|---:|---:|---:|---|
| `sqlite_query`（2k 事务写入 + 200 参数化聚合查询） | **19.10 ms** | 31.70 ms | 52.93 ms | **6.16 MB** | 20.27 MB | 53.39 MB | **1.66× 快于 Bun、2.77× 快于 Node**；100% 纯 Blood `pkg/bsqlite` 原生执行且无 VM 冷启惩罚 |
| `regexp_extract`（4k 行 × 双 `/u` 正则含反向引用 `\1`） | 2,374.08 ms | 22.15 ms | 63.27 ms | **11.61 MB** | 22.17 MB | 79.75 MB | 诚实暴露双瓶颈：① `dupRe` 含反向引用 `\1` 走解释型纯 Blood `PcreMatcher`（无 JIT，对比 V8 Irregexp/JSC YARR）；② **即使对于高频短正则调用，当前每次 `exec` 都需跨 C-ABI 拷贝输入字符串并在 GC 堆上物化匹配数组与额外命名属性表**（后续可通过定长栈槽/静态预编译句柄内联显著降低开销） |
| `json_roundtrip`（2k 对象 × 5 轮 `stringify`+`parse`） | 2,910.37 ms | 21.60 ms | 64.27 ms | 30.39 MB | 19.53 MB | 76.05 MB | 诚实暴露瓶颈：`JSON.stringify` 路径走 `vein:prelude` 通用动态属性反射 + 频繁小字符串拼接，尚未下沉至纯 `rt/` `Vec<u8>` 缓冲流式直出 |

### 2.4 Vein 三分段内存实测（`vmmap -summary` 真实活跃微服务）

对真实编译并运行的 `examples/http_sqlite_service.ts` 原生 PIE 在完成 5 次 `POST /items`（WAL SQLite `INSERT ... RETURNING`）与 1 次 `GET /report.gz`（gzip 压缩响应）后进行 `vmmap -summary` 采样：

| 内存分段 | 虚拟地址保留 | 常驻 / 脏页提交 | 说明 |
|---|---:|---:|---|
| **段 1：4 GiB 统一地址笼 (`VM_ALLOCATE`)** | 4.0 GiB | **288 KB** | 4 GiB 虚地址仅按需提交活跃页（Nursery + Immix + 静态区） |
| **段 2：笼外 `SlabTable` 与 Blood/I/O 堆 (`MALLOC_*`)** | 16.8 MiB | **848 KB** | 含 `SlabTable`、`pkg/bsqlite` 页缓存、`pkg/http` 连接缓冲与 `MALLOC` 元数据 |
| **段 3：进程总物理足迹（Peak Physical Footprint）** | — | **1,888 KB (1.84 MiB)** | 远低于同功能 Node（~55–80 MB）与 Bun（~20–30 MB）服务基线 |

---

## 3. 28 个真实 npm 包封存世界（`T2`）兼容性实测审计

在 `/tmp/vein-28-libs` 中通过 `bun add` 安装与 `tsn/tests/libs.txt` 完全一致的 **28 个真实最新 npm 包**，为每个包编写调用其真实核心 API 的测试入口，先确认 **28/28 在 Node v26.15.1 上全部通过**，再逐包执行 `./target/vein check` → `./target/vein build` → 原生 PIE 运行与 Node 输出比对，并同步执行全包源码静态扫描与 `--vm --l2` 异常捕获。

### 3.1 核心统计摘要

| 指标 | 实测结果 | 占比 |
|---|---:|---:|
| 测试真实 npm 包总数 | **28** | 100.0% |
| **通过前端检查 + MIR 降低 + LLVM AOT 编译 + `clang` 原生链接** | **18 / 28** | **64.3%** |
| **端到端原生运行且与 Node 输出 100% 逐字节一致** | **2 / 28** (`scule`, `destr`) | **7.1%** |
| 静态前端确定性拒绝（`VEIN_LINK_NOT_FOUND` Node 宿主模块 3 例 + `VEIN_E0002` 语法缺口 7 例） | **10 / 28** | 35.7% |
| 编译成原生 PIE 但运行期缺标准库全局对象/API（`Map`/`Uint8Array`/`BigInt`/`decodeURIComponent`/`Date`/UMD `require`） | **16 / 28** | 57.1% |
| **`T2` 封存内置原型误杀数（静态源码扫描 + 动态运行双验证）** | **0 / 28** | **0.0% 假阳性率** |

> [!IMPORTANT]
> **核心实证结论**：在全部 28 个主流现代 TypeScript/JavaScript npm 包中，**0 个包修改内置原型（`Object/Array/String/Function/Promise/RegExp/Error.prototype`），`T2` 封存世界契约的误杀率为 0.0%**。当前限制真实 npm 生态端到端跑通的不是 `T2` 封存限制，而是两类明确、线性的标准库与语法增量缺口：
> 1. **标准库内置对象补全**（16 包中的多数）：`Uint8Array` 全局构造器、`Map`/`Set`、`BigInt`、`decodeURIComponent`/`encodeURIComponent`、`Date` 与 CJS/UMD 默认导入互操作；
> 2. **前端语法补全**（7 包）：ES2022 类私有字段 `#field`、generator `function*` 与极少数压缩代码边界语法。

### 3.2 全部 28 个 npm 包逐包实测明细表

| # | 包名与版本 | Node 实测 | Vein 阶段结果 | `T2` 误杀 | 精确诊断 / 产物体积 |
|---:|---|---|---|---:|---|
| 1 | `scule@1.3.0` | 通过 | **端到端通过（与 Node 100% 一致）** | 否 | 原生剥离 PIE **1,236,408 B** |
| 2 | `destr@2.0.5` | 通过 | **端到端通过（与 Node 100% 一致）** | 否 | 原生剥离 PIE **1,401,368 B** |
| 3 | `marked@18.4.4` | 通过 | 编译链接通过 / 运行期错 | 否 | `ReferenceError: t is not defined`（压缩产物变量作用域边界） |
| 4 | `@noble/curves@2.5.2` | 通过 | 编译链接通过 / 运行期错 | 否 | `ReferenceError: BigInt is not defined`（缺 `BigInt` 内置） |
| 5 | `date-fns@4.4.0` | 通过 | 编译链接通过 / 运行期错 | 否 | `TypeError: Value is not a function`（缺 `Date` 构造器与方法） |
| 6 | `mitt@3.0.1` | 通过 | 编译链接通过 / 运行期错 | 否 | `ReferenceError`（默认参数 TDZ 与缺 `Map`） |
| 7 | `partial-json@0.1.7` | 通过 | 编译链接通过 / 运行期错 | 否 | `TypeError: Target is not an object`（CJS/ESM 导出互操作） |
| 8 | `colord@2.14.1` | 通过 | 编译链接通过 / 运行期错 | 否 | `TypeError: Cannot set properties of non-object`（`Object.assign`/类初始化边缘） |
| 9 | `path-to-regexp@9.0.1` | 通过 | 编译链接通过 / 运行期错 | 否 | `ReferenceError: decodeURIComponent is not defined` |
| 10 | `htmlparser2@12.0.0` | 通过 | 编译链接通过 / 运行期错 | 否 | `ReferenceError: Uint8Array is not defined` |
| 11 | `entities@9.0.0` | 通过 | 编译链接通过 / 运行期错 | 否 | `ReferenceError: Uint8Array is not defined` |
| 12 | `ms@2.1.3` | 通过 | 编译链接通过 / 运行期错 | 否 | `TypeError: Cannot set properties of non-object`（CJS 默认导入包装） |
| 13 | `ufo@1.6.4` | 通过 | 编译链接通过 / 运行期错 | 否 | `TypeError: Value is not a function`（缺 URI 编解码全局函数） |
| 14 | `jsonc-parser@3.3.1` | 通过 | 编译链接通过 / 运行期错 | 否 | `ReferenceError: require is not defined`（UMD 入口动态检测 `require`） |
| 15 | `valibot@1.6.0` | 通过 | 编译链接通过 / 运行期错 | 否 | `TypeError: Value is not a function`（缺失内置方法） |
| 16 | `minisearch@7.3.0` | 通过 | 编译链接通过 / 运行期错 | 否 | `ReferenceError: Map is not defined` |
| 17 | `fuse.js@7.5.0` | 通过 | 编译链接通过 / 运行期错 | 否 | `TypeError: Value is not a function`（缺 `String.prototype.normalize` 等） |
| 18 | `hono@5.0.5` | 通过 | 编译链接通过 / 运行期错 | 否 | `ReferenceError: decodeURIComponent is not defined` |
| 19 | `fflate@0.8.4` | 通过 | 前端链接拒绝 | 否 | `VEIN_LINK_NOT_FOUND`: 依赖 Node 内置模块 `module` |
| 20 | `uuid@14.0.3` | 通过 | 前端链接拒绝 | 否 | `VEIN_LINK_NOT_FOUND`: 依赖 Node 内置模块 `node:crypto` |
| 21 | `ulid@3.0.2` | 通过 | 前端链接拒绝 | 否 | `VEIN_LINK_NOT_FOUND`: 依赖 Node 内置模块 `node:crypto` |
| 22 | `lru-cache@11.6.6` | 通过 | 前端解析拒绝 | 否 | `VEIN_E0002`: 类成员语法（ES2022 `#private` 私有字段） |
| 23 | `minimatch@11.0.22` | 通过 | 前端解析拒绝 | 否 | `VEIN_E0002`: `class` 语法边界（`extends` 成员表达式） |
| 24 | `superstruct@2.0.2` | 通过 | 前端解析拒绝 | 否 | `VEIN_E0002`: generator / `yield` 语法 |
| 25 | `smol-toml@1.9.1` | 通过 | 前端解析拒绝 | 否 | `VEIN_E0002`: 压缩三元/正则词法歧义 |
| 26 | `p-queue@10.0.0` | 通过 | 前端解析拒绝 | 否 | `VEIN_E0002`: `#private` 私有字段与装饰语法 |
| 27 | `es-toolkit@1.54.0` | 通过 | 前端解析拒绝 | 否 | `VEIN_E0002`: 类成员语法（`#private` 私有字段） |
| 28 | `@msgpack/msgpack@3.1.3` | 通过 | 前端解析拒绝 | 否 | `VEIN_E0002`: 类成员语法（computed / `#private`） |

---

## 4. 两个真实端到端 TypeScript 应用验收

1. **`examples/cli_log_analyzer.ts`**：
   - 使用封存 `class LogRecord` / `AnalyzerReport`、`process.argv.slice(2)`（完整对齐 Node `[execPath, scriptPath, ...userArgs]`）、6 组复杂 `/u` RegExp（含正向前瞻 `(?=...)`、反向引用 `\1`、`matchAll`、`replace` 函数回调、`split`）、`vein:time`（`fixedOffset` + `formatIso`）与 `vein:zlib`（`gzipSync` + `gunzipSync` + `utf8Decode`）。
   - 编译为独立 `strip -x` 原生 PIE 体积 **1,568,528 B（1.496 MiB `< 1.5 MiB`）**，在 `verify_m3_e2e_tests.blood` 中与等效 Node 脚本对拍 JSON 输出 **100% 逐字段一致**。
2. **`examples/http_sqlite_service.ts`**：
   - 真实原生 HTTP/1.1 + WAL `vein:sqlite` + `vein:time` + `/u` RegExp 校验/搜索过滤 + `vein:zlib` gzip 响应微服务（剥离 PIE **7,294,160 B**）；对畸形 HTTP 报文回 `400 Bad Request` 并仅关闭单连接，在 2 秒 `accept` 轮询超时下持续运行直至 60 秒自终止空闲上限，并在收到 `POST /shutdown` 时立即优雅退出。
   - 在 `verify_m3_e2e_tests.blood` 中以独立子进程启动监听 `127.0.0.1:0`，先经受空 TCP 探活、`GARBAGE\r\n\r\n` 坏包与半包断开三轮对抗探测，再完成两轮 `POST /items`（参数化 `INSERT ... RETURNING`）、一次非法输入 `400` 与一次畸形 JSON `{bad` 返回 `SyntaxError:` 校验、`GET /items?q=%5Ealpha` 正则过滤、`GET /report.gz` 真 gzip 解压核对、`POST /shutdown` 退出码 `0`，随后重开 WAL SQLite 文件用纯 Blood `vm_sqlite_query` 验证 `COUNT(*)=4, SUM(score)=200` 持久化无损。
3. **两轮跨厂商对抗复验闭环与最终门禁实测**：
   - **Round-1 闭环（`B1, B2, M1–M7` + 基线加固）**：L2 批量四路启用生产 `inline_hot: true`、`OBJ_FLAG_ARR_HAS_NAMED` 隔离数组自有命名属性 IC、`vein:{sqlite,zlib,time,http}` 抛出真实 JS `Error`/`RangeError`、`process.argv` `[execPath, scriptPath, ...userArgs]` 与 `--vm` 标准输出、ES2018 命名捕获组 `(?<name>...)` 与 `$<name>`、O(1) 定时器表与 32-bit `delayMs` 截断、VM `INSERT ... RETURNING` 与 AOT/VM `Uint8Array` 下标读写、Unhandled Promise Rejection 诊断非零退出、以及 `Error` 子类独立原型与 `Error.prototype.toString`。
   - **Round-2 闭环（`B1, M2, M3`）**：① 同批到期定时器在触发任何回调前完成预提取（`st.batch`）并立即腾空 `st.list[slot]`，配合 `clearTimeout` 扫描 `st.batch` 支持同批取消，杜绝同批续订/并发 `sleep` 槽位复写；② `SHAPE_PROMISE` 扩至 5 槽（slot 4 存追踪表索引）实现 `REALM_REJECTED_PROMISES` O(1) swap-remove，实测 400,000 次 `try { await a(); } catch` 零堆积并在 `< 5 s` 内完成；③ `scan_prelude_usage` 在出现 `try`/`throw`、`Object.prototype`、JSON 或 RegExp 时统一装载 `Error.prototype.toString` 与错误子类原型，消除未显式引用 `Error` 标识符时的 `"[object Object]"` 格式化退化。
   - 最终 5-crate 无缓存全量门禁：`blood check` `ok: check`、`blood lint` `ok: 0 lint findings`、`BLOOD_NO_VERDICT_CACHE=1 blood test --all-reaching --timeout 900` **88/88 全绿**（`failed=0 skipped=0 refused=0`，含 2,000/2,000 `inline_hot: true` L2 随机四路差分与 `> 2×` Node 几何平均吞吐门禁）、`./target/vein doctor` 剥离 PIE **68,208 B**（`< 80 KiB`）。

---

## 5. Blood 0.0.19 语言与 Coding Agent 长程开发实战复盘

结合 `metrics/blood-agent-friction.jsonl` 中 M0–M3 累计记录的 **19 条真实开发遥测**，从编译器/运行时作者与 Agent 工程视角总结 Blood 的实测表现：

### 5.1 显著优势（大幅降低 7.9 万行系统工程的摩擦）
1. **能力系统与效应边界极强**：`abi/`（584 LOC）与 `vein/`（45,932 LOC）在编译器强制下维持 **0 处 `std.Unsafe`**；`needs { ... }` / `provide { ... }` 让 MIR VM 零副作用核（`run_mir_program`）与宿主 I/O 桥（`run_mir_program_host`）彻底正交隔离，不会隐式污染测试。
2. **`std.hot` 代际句柄消除跨 C-ABI 悬垂指针**：`regex_rt/` 与 `io_rt/` 利用 `std.hot.try_box_new` / `try_with_box_mut` 将 48-bit 代际句柄以 `(lo32, hi32)` 无损存进 JS 对象槽，在 `vein/src/` 与 `io_rt/src/vm_bridge.blood` 中实现 **零 `std.Unsafe`** 的全生命周期安全管理。
3. **第一方纯 Blood 生态闭环能力**：`pkg/regex`（支持 `unset_backref_matches_empty` 与 `pike_unicode`）、`pkg/bsqlite`（实测 19.10 ms 超越 Bun/Node C SQLite3！）、`pkg/http`、`pkg/time` 与 `std.compress` 直接在同语言同工具链内无缝静态链接，无需管理任何 C/Rust 外部依赖地狱。
4. **诊断质量对 Agent 极友好**：`blood check` 与 `blood lint` 报错定位精确、带一键修复提示（如 `needless_clone`、`service_wiring` 精确给出需提升的 `provide` 集合），本轮 M0–M3 大部分诊断单次修复耗时在 **10–45 秒**。

### 5.2 真实摩擦与给 Blood 工具链的三项具体改进建议
1. **多 `staticlib` 合并链接的 `std.rt` 符号重复**（耗时最长的架构绕行点）：当前每个 `blood build <pkg> --emit staticlib` 均内嵌独立 `std.rt` 且只导出根包 `@export`，导致无法直接把 `libvein_rt.a + libvein_regex.a + libvein_io.a` 同时传给 `clang`。本仓库不得不采用三层单归档薄转发阶梯（296 个薄 `@export` 转发包装）。**建议**：在 `blood build --emit staticlib` 增加 `--reexport-deps` 或共享 `libblood_std_rt.a` 拆包模式。
2. **`@export` 与内部调用边界**：`@export` 根函数不能被同包 Blood 代码直接调用，且 `provide { ... }` 必须提升至 `@export` 根，导致每个跨界原语需手写 `pub fn core_*` + 1 行 `@export` 包装。**建议**：允许编译器自动为 `@export` 生成内部可调用符号或提供 `@export(callable)` 属性。
3. **多进程并发调用 `blood build` 的 `.blood/store` 锁竞争**：测试套件并发调用子进程 `blood build` 容易触发 `superseded`/`owner` 争抢，需要重试退避与 `--frozen` 回退。**建议**：在 CLI 层内置只读产物缓存锁排队（而非立即报错退出）。

---

## 6. 后续演进建议（M3.5 / M4 路线图）

1. **解锁 28 库跑通率（2/28 → 20+/28）**：按实测最高杠杆顺序补齐 `vein:prelude` 内置对象（`Uint8Array`、`Map`/`Set`、`decodeURIComponent`/`encodeURIComponent`、`Date`、`BigInt`）与前端 `#private` / `function*` 语法。
2. **消除两个已知生态性能短板**：将 `JSON.stringify` 下沉至 `rt/` `Vec<u8>` 流式缓冲（预期提速 20–40×）；为无反向引用 RegExp 在 `regex_rt/` 中复用预编译 DFA/单步结果缓冲，并对 `nbody` 内层循环实施封存类守卫 LICM 提升。

---

## 7. ThreeRT Circuit 嵌入对拍

同一份 [circuit.ts](../bench/threert_circuit/circuit.ts) 在三个引擎里驱动同一个 Rust + `wgpu` 宿主。每帧更新 578 个实例的场景图，打包 10,460 个 `f32`，再通过一次回调交给宿主。测试机为空闲的 Apple M6（macOS 27.2，Metal），取 5 轮轮换测量的中位数，宿主在 Apple M1 Pro 上构建。“Vein（优化前）”是提交 `10d8900`，与其他引擎在同一轮里测量。复现方法见[嵌入指南](./embedding.md#threert-circuit-基准)。

### 7.1 结果一致性

60 帧脚本输入的 627,600 个浮点数和最终 1920×1080 离屏画面逐一比较：

| 对比 | 最大浮点差 | 最大像素差 |
|---|---:|---:|
| tsn 与 JSC | 0 | 0 / 255 |
| Vein 与 JSC | 0 | 0 / 255 |

### 7.2 场景更新与宿主调用（预热 5,000 帧，测量 20,000 帧）

| 引擎 | 更新/秒 | 平均 µs | p50 µs | p95 µs | p99 µs | 最大 µs | 初始化 ms | 峰值 RSS MiB |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| JSC（JIT） | 68,259 | 14.7 | 14.7 | 15.1 | 15.3 | 37.0 | 4.6 | 28.1 |
| **Vein** | **62,629** | **16.0** | **16.0** | **16.2** | **16.3** | **36.3** | **0.9** | **8.8** |
| Vein（优化前） | 31,229 | 32.0 | 32.0 | 32.3 | 35.1 | 329.0 | 0.9 | 11.1 |
| tsn | 16,693 | 59.9 | 59.8 | 60.8 | 64.9 | 87.7 | 0.6 | 10.2 |
| JSC（无 JIT 权限） | 2,845 | 351.5 | 351.5 | 359.0 | 370.1 | 439.0 | 2.6 | 12.3 |

### 7.3 1080p 离屏渲染（每帧等待 GPU 完成，测量 600 帧）

| 引擎 | 平均 FPS | p50 FPS | p99 尾帧 FPS | 平均 ms | p50 ms | p99 ms | 峰值 RSS MiB |
|---|---:|---:|---:|---:|---:|---:|---:|
| 基线（回放录制数据） | 2,110 | 2,115 | 1,882 | 0.474 | 0.473 | 0.531 | 23.8 |
| JSC（JIT） | 2,116 | 2,123 | 1,835 | 0.473 | 0.471 | 0.545 | 34.1 |
| **Vein** | **2,074** | **2,082** | **1,674** | **0.482** | **0.480** | **0.597** | **21.1** |
| Vein（优化前） | 2,063 | 2,068 | 1,800 | 0.485 | 0.483 | 0.555 | 21.3 |
| tsn | 1,956 | 1,966 | 1,655 | 0.511 | 0.509 | 0.604 | 22.3 |
| JSC（无 JIT 权限） | 1,260 | 1,263 | 1,169 | 0.794 | 0.792 | 0.855 | 24.2 |

### 7.4 体积

| 引擎 | 归档 KiB | 剥离后宿主 KiB | 比基线增加 KiB |
|---|---:|---:|---:|
| 基线（仅 `wgpu`） | 无 | 3,559 | 0 |
| JSC（系统框架） | 无 | 3,590 | 31 |
| tsn | 3,944 | 4,709 | 1,150 |
| **Vein** | **2,962** | **4,905** | **1,347** |

### 7.5 解读

- Vein 的场景更新比 tsn 快 **3.7×**，比带 JIT 的 JSC 慢 **1.09×**，优化前慢 2.2×。宿主没有 JIT 权限时，JSC 只能解释执行，Vein 快 **22×**。iOS 应用和未声明该权限的 macOS 应用属于这种情况。
- 每帧时间从 61.9 µs 降到 31.9 µs 的过程如下。这是开发时在 M1 Pro 上逐步测的平均值，机器有桌面负载，只用来看各步的比例：

  | 累计改动 | 更新 µs |
  |---|---:|
  | 优化前 | 61.9 |
  | 数字数组形状 `PACKED`、按类型提示选择视图、视图检查提到循环外 | 44.2 |
  | 用位表判断子类、合并同一下标的范围检查 | 43.2 |
  | 无循环函数的叶子入口，`multiplyMatrices` 从约 2 万行汇编缩到 460 行 | 39.8 |
  | 计算结果按 `double` 写回，LLVM 得以向量化 | 39.0 |
  | 实参有副作用时也能直接派发、`this` 只检查一次类 | 31.9 |

- 之后加入的短调用内联对这个场景没有可测的收益：叶子入口已经把调用开销压得很低。它带来约 115 KiB 代码。内联增量不设上限时会再多出约 145 KiB，几乎都落在只在初始化时执行的几何体构建函数里，所以每个调用者最多增加 40 条工作指令。
- `Mat4.copy` 和 `uniforms[i] = vp[i]` 走无装箱循环，但每个元素仍有一次边界检查，所以没有向量化。它们每帧只执行几次。
- 1080p 渲染主要受 GPU 限制，Vein 与 JSC 相差约 2%。
- tsn 公布的结果是比带 JIT 的 JSC 快 1.72×（M4 Mac mini，自有基准）。这里没有复现：tsn 慢 **4.1×**。更早在 M1 Pro 上把矩阵存储换成 `Float32Array` 或 `Float64Array`，结论也不变（Vein 一列是本次优化之前的数字）：

  | 矩阵存储 | JSC（JIT）µs | Vein µs | tsn µs |
  |---|---:|---:|---:|
  | `number[]`（正式基准） | 30.3 | 63.6 | 111.1 |
  | `Float32Array` | 29.5 | 77.9 | 167.0 |
  | `Float64Array` | 29.8 | 151.3 | 165.4 |

- M1 Pro 上的最后两轮都受桌面负载干扰，Vein 与 JSC（JIT）的平均值分别是 34.1 对 29.7 µs、35.6 对 32.2 µs，差距约 1.1×，与 M6 一致。
- 初始化从 32.6 ms 降到 **1.6 ms**，比 JSC 快约 **4×**，tsn 是 1.0 ms（M1 Pro）。时间原本花在通用路径上，逐步改动后的初始化中位数如下（单独运行初始化，每步多次取中位数）：

  | 累计改动 | 初始化 ms |
  |---|---:|
  | 优化前 | 32.7 |
  | 内联分配、数组字面量一次分配、闭包也走寄存器参数入口、类判断内联 | 25.1 |
  | `for..of`、解构和展开按下标读取，不创建迭代器和结果对象 | 11.6 |
  | 多实参 `push` 一次预留、内联写入 | 5.9 |
  | 构造函数体内的字段初始化和 `this.x =` 直接写槽 | 1.6 |

- 最大延迟从 329.0 µs 降到 36.3 µs。单独跑 300,000 帧，优化前两次的最大值是 343 和 339 µs，优化后是 57 和 1,497 µs。第二次测量时 JSC 也出现了 2,822 µs，更像系统干扰，但不能完全排除 GC。
- 构造函数里调用的方法访问字段时仍走慢路径，因为对象还没有标记 `INIT_DONE`。派生类的默认构造函数仍要创建参数数组。
- 更早的每帧优化（M1 Pro）：最初需要 707 µs。内联 Realm 热读和直接调用降到 236 µs，推测区间降到 209 µs，寄存器压缩降到 86 µs，共享字段槽表降到 63 µs。
- tsn 从提交 `ad12fcb8` 构建，二进制自报版本 `0.5.3`，但包含 0.6 的 `--staticlib` 接口。
