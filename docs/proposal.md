---
type: Proposal
title: Vein — 纯 Blood 实现的全局帕累托最优 TS/JS AOT 编译器与原生运行时方案
description: >
  以 100% 纯 Blood（零 Rust、零手写 C 业务运行时）从第一性原理构建高性能现代 TypeScript/JavaScript
  AOT 编译器与精确移动式运行时；经两轮本机实证探针、全局帕累托取舍收敛与两轮 GPT Astra 对抗压测闭环（F01–F20, R01–R12），
  定稿为 ~3 万行级高内聚正交架构与四层 Oracle Harness 执行蓝图。
summary: Vein 的架构契约、语义取舍、四层 Oracle 与里程碑准出门槛。
read_when: 修改 ABI、GC、IR、发射器、嵌入边界或语义契约之前。
status: accepted # draft | pressure-tested | accepted | superseded
version: 2.1
generated: { by: antigravity/gemini-4-carbon, at: 2026-12-23T14:36:00+08:00 }
tags: [blood, vein, typescript, compiler, aot, gc, immix, pareto, oracle-testing, harness]
---

# Vein：纯 Blood 实现的 TS/JS AOT 编译器与原生运行时方案（v2.1 执行定稿版）

> [!IMPORTANT]
> 本方案（v2.1）已完成完整实证与双轮对抗压测闭环：
> 1. **首轮底层探针与对抗压测**（[proposal.review.md](./proposal.review.md)，`F01–F20`）：验证 ABI 防火墙开销、262,144 样本 `BoxF64` 封闭性与 Trap 立即熔断；
> 2. **全局帕累托取舍收敛（§2.2 `T1–T6`）**：以 `<1%` 上古/病态动态特性的显式 Fail-Loud 拒绝，换取 `~90%` AOT 去虚化内联上限、Blood 第一方 `pkg/*` 复用与自研规模减半；
> 3. **第二轮契约内终审压测**（[proposal.v2.review.md](./proposal.v2.review.md)，`R01–R12`）：确认 `T1–T6` 全部成立，并将同帧 `catch` 根水位、构造期未完成前缀、笼内不移动 LOS 与外部 `SlabTable`、`pkg/regex` JS 字符类/反向引用适配及惰性 CJS 包装器全部合入本执行定稿。

---

## 1. 双重北极星目标与物理度量基线

1. **第一目标（纯 Blood 原生 AOT 与语言极限验兵）**：以 **100% 纯 Blood (`v0.0.19+`)** 实现现代 TypeScript / JavaScript AOT 编译器与原生微内核运行时（零外部 Rust crate、零手写 C 业务运行时），实测检验 Blood 在**机器码性能上限**与 **Coding Agent 长程无人值守开发低摩擦性**上的真实表现。
2. **第二目标（多维全局帕累托最优）**：拒绝为 1% Test262 历史糟粕牺牲 90% 静态不变量与系统简洁度，在 **吞吐性能 × 架构正交度 × Blood `pkg/*` 复用率 × Agent 可维护性** 上取全局最优。

### 1.1 本机实测物理地板与分列验收预算（[F15](./proposal.review.md#L165-L180), [R12](./proposal.v2.review.md#L221-L227)）

以下表 1 为 Apple Silicon (`Darwin arm64`, Blood `0.0.19 #54f5e63e`, Apple `clang 21`, Node `24.24.0`) 上的**已复现探针实测数据**；后文工程规模与吞吐倍数均为**明确验收设计目标**（严禁将探针数据外推冒充成品成绩）：

| 实测最小对照产物（arm64 PIE，`strip -x` 后） | 文件字节数 | 新进程 `posix_spawn -> 首字节输出` (p50 / p95) | 实测物理含义 |
|---|---:|---:|---|
| 纯 C 最小 `write(1, ...)` 基线 | **33,464 B** (~32.7 KB) | **1.757 ms** / 2.090 ms | macOS 进程创建 + dyld + 管道物理地板 |
| C 入口 + Blood `--release --emit staticlib` 叶函数 (`-Wl,-dead_strip`) | **50,152 B** (~49.0 KB) | **1.776 ms** / 2.111 ms | Blood 静态库死代码剥离后底噪仅 **+16.7 KB / +0.02 ms** |
| C 入口 + Blood 带 640B `setjmp` 防火墙慢路径导出 (`rt_slow`) | **50,656 B** (~49.5 KB) | **1.843 ms** / 2.321 ms | 完整防火墙慢路径底噪仅 **+0.086 ms** |
| 额外链接完整 `pkg/regex` 双查询的静态库可执行文件 | **730,240 B** (~713 KB) | — | 证实按模块导入可达性剥离有效，重型库不污染最小产物 |

**成品验收硬门槛（同机配对测量）**：
- **体积预算（`strip -x` PIE）**：最小 `console.log("hello")` **< 250 KB**；含基础对象/数组/GC 的常规 CLI **< 1.5 MB**。
- **双时钟冷启动预算**：① 进程内冷启（`main` → Realm 建立 → 首条用户 JS 执行）**< 0.25 ms**；② 端到端进程冷启（`posix_spawn` → 首字节 stdout）**距同机纯 C 基线增量 < 0.50 ms**。
- **吞吐与内存预算**：核心计算与 I/O 基准几何平均吞吐优于 Node 24 **≥ 1.5×**，峰值 RSS **< 0.5× Node 24**。

---

## 2. 全局帕累托取舍宪章（Explicit Semantic Contract & Non-Goals）

### 2.1 零妥协红线（0% 让步）
**内存安全、值域数学封闭性、跨界异常确定性与精确 GC 根完备性绝不妥协**。契约内行为必须 100% 语义精确；契约外行为必须在编译期或慢路径入口 **100% 确定性显式报错（Fail-Loud）或熔断（Fail-Closed）**，严禁产生 UB、悬垂指针或静默算错。

### 2.2 六大「1% 边缘舍弃 → 90% 全局收益」正式语义契约（`T1–T6`）

| 契约编号 | 主动舍弃并显式拒绝的 ~1% 边缘包袱 | 换取的 ~90% 全局架构与性能收益 |
|---|---|---|
| **T1 · 控制流自举** | **禁止 Blood `@export` 运行时同步回调任何用户 JS 函数**；`NoGC` 导出不触发回收，`MayGC` 导出仅传根槽索引/`ObjId`（不传可移动堆裸切片） | 一切可执行 JS 协议（高阶 `Array`/`String`、`JSON` `toJSON`/reviver/replacer、Getter/Setter、`ToPrimitive`、迭代器关闭、Promise thenable）全归自举 **`vein:prelude.ts`** 同模块 AOT 编译；**100% 删除跨界续体蹦床**，回调零防火墙税且可直接 LLVM 内联 |
| **T2 · 封闭世界封存** | **禁止对内置原型本身及未标 `@dynamic` 的 `class` 原型/实例已声明字段执行描述符重定义、`delete` 或 `setPrototypeOf`**（在最终目标对象上判定并抛 `TypeError`/退出码 `70`；普通派生接收者 `{}` 创建自有遮蔽属性完全合法） | 结合构造完成位 `init_done`，**已构造 `class` 实例在特化入口内跨任意 `MayCallJS` 永久定槽直取 + CHA/vtable 分派**；内置原型常驻 `PROT_READ` 只读静态区（目标是复现 [`tsn` §11.4](/Users/dio/workspace/.scratch/tsn/docs/design-v2-ir.md#L634-L660) 在真实 CLI/npm 语料上的零误伤并通过逐包验收记录实测确认） |
| **T3 · 全栈 UTF-8 标量** | **放弃未配对孤立代理项（`\uD800`）无损驻留**（在完整字面量/JSON 解码或切半切片边界统一按 `toWellFormed` 归一为 `U+FFFD`）；**`RegExp` 默认采用 `/u` Unicode 标量语义** | **免除从零手写数千行正则 VM 与全量 UCD 表**；通过显式 JS 方言重写层 + Blood [`pkg/regex`](/Users/dio/workspace/.scratch/blood/pkg/regex/README.md)（`pike_unicode` + `compile_pcre_with`）覆盖核心正则，未覆盖模式显式诊断；UTF-8 内存与 `std.fs`/`pkg/http`/`std.json.Cursor` 直通 |
| **T4 · 单文件可擦除 TS** | 对齐 TS 5.8 `--erasableSyntaxOnly` + `--verbatimModuleSyntax` + `useDefineForClassFields: true`；**拒绝未标 `type` 的纯类型导入、跨文件 `const enum`、`namespace` 值合并与旧实验装饰器** | 前端解析与 HIR 降级 **100% 单文件无状态 `std.tasks.par_map` 全核并行**；仅在轻量模块链接步核对 `ExportManifest` 值导出存在性，增量编译缓存严格收敛 |
| **T5 · Strict & 静态模块图** | 全程序强制 Strict Mode；**在编译期与内建构造入口双重拦截 `eval`、`new Function`（含别名间接调用）、`with`、非严格 `arguments` 别名与动态 `require(expr)`** | 词法作用域与调用图 **100% 编译期静态封闭**，局部变量直驻 SSA 寄存器；ESM 保真 live-binding/TDZ/顶层 `await`，`node_modules` 静态 CJS 按调用点惰性 factory 包装求值 |
| **T6 · 单一 `f64` 装箱 & 笼内 LOS / 外置字节** | **通用 `Val` 取消 `SMI` 整数标签**（装箱数唯一规范 `f64`，整数在 LIR 寄存器拆箱 `i32`）；**`>= 8 KiB` 对象置入笼内不移动 LOS，`ArrayBuffer` 纯字节块置入笼外 `SlabTable`** | 消灭所有通用算术/比较/键哈希的 `SMI vs f64` 双分支；保持 `ObjId` 全堆统一寻址公式不变，同时彻底封死异步 I/O 期间移动式 GC 搬移字节缓冲区的物理风险 |

---

## 3. 正交核心架构与深度边界闭合（`F01–F20` & `R01–R12`）

```mermaid
flowchart TB
  subgraph FE["1. 无状态并行前端 + 轻量模块链接 (vein.fe)"]
    SRC["现代可擦除 TS / ESM / 静态 CJS + vein:prelude.ts"] --> PARSER["单文件 Pratt Parser + 检查点回溯类型识别器<br/>消歧擦除类型 + 产出 HIR & ExportManifest (par_map 全核并行)"]
    PARSER --> LINK["轻量模块链接器 (零 TS 类型图求解)<br/>核验普通导入的值导出存在性 (TS1484 诊断) + 静态 CJS 惰性 factory 包装"]
  end

  subgraph MID["2. 语义真值与双轨特化中端 (vein.ir)"]
    LINK --> MIR["MIR (唯一语义真值)<br/>SSA + 五态 Completion + 全协议交由 prelude 编排"]
    MIR --> VM["内置 MIR 寄存器 VM (vein run & 差分基准)"]
    MIR --> SPEC["封闭世界 CHA + 严格三分离特化<br/>封存 class: (Cohen Display + init_done==1) -> 定槽直取 + 唯一目标直调/vtable<br/>未完成构造 / 动态对象 {}: 自有槽内联 IC + 原型 epoch 校验"]
    SPEC --> LIR["特化 LIR (Val / F64 / I32 / Bool / ObjId)<br/>帧常驻根区间 [frame_base..frame_end) + MayGC 后强制重载"]
  end

  subgraph BE["3. 热内联 LLVM IR + 批量/增量后端 (vein.emit)"]
    LIR --> EMIT["规范化 IR 发射器 (全依赖闭包 BLAKE3 缓存)<br/>内联: 4指令 BoxF64 / Bump Alloc / Card WB / 定槽 & IC<br/>慢调用: emit_rt_call 先查 Trap 101 熔断，再查 exc_has<br/>异常: 同帧 catch 保留帧根，仅离帧复位 frame_base (零 libunwind)"]
    EMIT --> SNAP["PROT_READ 只读快照 (字面量串 + 预建64B偏移表 / 静态 Shape / 封存内置原型)"]
    EMIT --> CLANG["并行 clang -O2 -Wl,-dead_strip"]
    SNAP --> CLANG
  end

  subgraph RT["4. 100% 原子无回调 Blood 微内核运行时 (vein.rt)"]
    CTX["@repr(C) VmCtx + 独立 mmap 扁平根栈 & 64KB 原生栈余量护城河"]
    GC["4/16GiB 统一地址笼: Copying Nursery + Immix Old-Space + 笼内不移动 LOS<br/>外部无引用 ArrayBuffer SlabTable (逐请求 ID 保活与重链析构)"]
    PRIM["纯原子 @export 原语 (NoGC 短借用 vs MayGC 根槽索引，零同步回调)<br/>16B PropDesc 返回 | JS 正则方言重写器 -> pkg/regex | std.json.Cursor next_doc"]
  end

  VM --> RT
  RT --> CLANG
  CLANG --> BIN["原生 PIE 可执行文件 (~50KB 底噪)"]
```

### 3.1 跨界 ABI、自举协议编排与跨导出内存纪律（闭合 `F03, F04, F16, R10`）

1. **快路径内联 LLVM IR，慢路径 100% 零同步 JS 回调**：
   - 本机实测 Blood `@repr(C) @derive(Copy)` 16B 描述符结构体（`{ kind_and_flags: u64, payload_val: u64 }`）经 `@export` 按值返回 `sizeof=16, align=8, Trap=0`（[R10](./proposal.v2.review.md#L186-L188)）。
   - **一切可能触发用户 JS 执行的协议均留在 `MIR / vein:prelude.ts` 编排**（[R10](./proposal.v2.review.md#L190-L217)）：
     - `rt_prop_lookup` 仅沿原型链做纯内存查找，返回 `{ DATA, val }`、`{ ACCESSOR, getter_closure_val }`（携带完整闭包对象 `ObjId` 而非裸代码 ID，确保不同捕获环境正确绑定）或 `{ PROXY_STOP, proxy_val }`，退出 Blood 后由外层生成的 LLVM 分派器在原 `receiver` 上调用；
     - `JSON.stringify` **绝不凭“未传 `replacer`”盲进纯 Blood 深遍历**（因任意对象或原型均可挂 `toJSON` getter / `Proxy`）：统一由 `vein:prelude` 编排 `toJSON` 取值、`this` 绑定、循环引用检测与 `replacer`，仅对叶子字符串转义与无访问器纯标量数组开放原子加速原语；
     - `ToPrimitive`、自定义迭代器关闭（`IteratorClose` 中 `return()` 抛新错不覆盖外层已有 `throw`）及 `Promise.resolve` thenable 取值同步/调用入队时序全部由 `vein:prelude` 统一实现，微任务队列项作为标准 `HeapKind.Job` 强持 `{ fn, receiver, resolve, reject, async_frame }`。
2. **`NoGC` vs `MayGC` 导出接口硬隔离与持久所有者**：
   - 编译期静态检查从每个 `@export` 可达的完整 Blood 调用图，严禁任何 `MayCallJS`；
   - **`NoGC` 导出**允许接收短时只读字节视图，**严禁返回任何 Blood 线程 scratch/arena 内部地址**（导出返回会回退 scratch，见 [`cdylib_embed.blood`](/Users/dio/workspace/.scratch/blood/compiler/llvm/ffi/cdylib_embed.blood#L6-L14)）；
   - **`MayGC` 导出**一律仅接收 `*mut VmCtx` 与 **根槽索引 `RootIdx(u32)`**（严禁传入指向可移动 GC 堆内的裸切片后触发回收）；跨调用存活的编译态 `Pike`/`PcreMatcher` 与 `bsqlite` 句柄均由 `VmCtx` 持久句柄表独立持有（注：`pkg/bsqlite` 参数接收 `OwnedVal`，边界做一次确定性 UTF-8 拷入，不虚标端到端零拷贝）。
3. **单点 Trap 立即熔断**：每次受保护导出返回后的首条逻辑先读 `blood_last_trap_code()`；一旦非零，输出诊断并以退出码 `101` 立即终止（`_Exit(101)`，独立程序与嵌入宿主一致），早于任何异常标志检查、返回值使用或根重载。

### 3.2 封闭单数值 NaN-Boxing（闭合 `F01, F02`，262,144 样本实测 0 误差）

- **唯一装箱门禁 `BoxF64`**：`%ord = fcmp ord double %v, %v` → `%val = select i1 %ord, i64 %bits, i64 9221120237041090560`（`0x7FF8_0000_0000_0000`，保留 `-0.0`）；判数 `%ok = icmp ult i64 %val, -2251799813685248`（`0xFFF8_0000_0000_0000`，Apple `clang -O2` 实测 3 条指令）。
- **互斥高 16 位分区**：`<= 0xFFF0` 唯一规范 `f64`；`0xFFF9` 四单例（`false/true/null/undefined`）；`0xFFFA` 内部哨兵（`0 = ARRAY_HOLE`, `1 = TDZ_UNINIT`，严禁逃逸至用户值域）；`0xFFFB` `ObjId(u32)`（`0` 空句柄，`base + (zext(id) << 3)`）；`0xFFFC` `SymbolId(u32)`（递增分配，在 `u32::MAX` 回绕前显式 OOM 终止）。

### 3.3 对象三分离契约、Receiver 写权限与只读静态快照（闭合 `F07, F12, R04, R05`）

1. **封存 `class` 的三分离证明（类族 × 构造完成态 × 方法目标，闭合 [R04](./proposal.v2.review.md#L101-L127)）**：
   - **固定前缀 + 逐步初始化存在性**：`class D extends A` 实例分配时按 `D` 的完整继承声明数据字段前缀分配固定槽（派生类同名公有数据字段**复用基类同一槽位**，不重复排槽；私有名 `#x` 按词法类身份独立分槽），所有尚未执行初始化式的槽预填内部哨兵 **`TDZ_UNINIT`**，对象头 `flags` 中 `INIT_DONE` 位置 `0`；
   - 构造链按标准 ES2022 顺序逐步将各字段槽从 `TDZ_UNINIT` 覆写为实际值（`TDZ_UNINIT` 在属性查询、`in`、`hasOwn`、`Object.keys` 中严格视为**属性尚未创建/缺席**，未命中时照常继续查原型！）；若基类构造函数返回替代外部对象（`return { b: 1 }`），该对象非 `D` 布局且绝不伪造品牌，派生字段通过通用 `DefineOwn` 定义；整条构造链正常跑完末端才将 `INIT_DONE` 置 `1`；
   - **特化入口双条件单字校验**：特化入口 `f_` 的准入守卫在**同一对象头读取中同时校验 `Cohen Display 匹配 C` 且 `INIT_DONE == 1` 且非 `@dynamic`**！因此基类构造中途 `this` 早逃逸或构造抛错残留半初始化对象时（`INIT_DONE == 0`），自动走通用慢路径（精确观测到子类字段尚不存在）；一旦进入 `f_`，前缀槽 100% 已存在且偏移永久不变（注意：槽内**值**跨 `MayCallJS` 仍可被合法赋值修改，LIR 跨 `MayCallJS` **只复用槽偏移证明、绝不缓存槽内旧值或盲信已擦除的 TS 槽类型**）；
   - **构造函数体的字段守卫**：构造函数内的 `this.x` 读写使用单独的守卫，接受 `INIT_DONE == 0`，但要求对象没有动态属性，并且目标槽不是 `TDZ_UNINIT`。槽仍是 `TDZ_UNINIT` 时属性还不存在，必须走慢路径，才能命中原型上的 setter 或只读属性。字段初始化式按 `CreateDataProperty` 语义直接写槽，不查原型；
   - **方法分派与闭包身份**：仅当封闭世界 CHA 证明候选子类集无覆盖（含无同名访问器/字段遮蔽）时直接调用，否则经静态类 `vtable[slot]` 单次间接分派；重复求值的类工厂（`v => class { m() { return v } }`）统一通过被调函数对象的 `callee.env` 读取捕获环境；
   - **动态尾部正交隔离**：封存 `class` 实例允许在固定前缀之后通过独立尾部 `ext_shape_id + overflow_vec` 动态追加、删除或重定义**未声明**的扩展属性，绝不移动前缀槽或清除前缀封存标志。
2. **基于最终目标的封存写权限与原型版本（闭合 [R05](./proposal.v2.review.md#L129-L148)）**：
   - 严格区分查找起点、`Holder`、`Receiver` 与最终 `DefineOwn` 目标：普通开放对象 `o = {}` 执行 `o.toString = 4` 或 `Reflect.set(Object.prototype, "toString", 6, q)` 时，命中原型上的可写数据属性会在实际 `Receiver`（`o` 或 `q`）自身调用 `CreateDataProperty`，**完全合法**！
   - **封存拦截仅当最终修改目标对象本身（`DefineOwn` / `delete` / `setPrototypeOf` / `freeze` / `seal` / 批量定义）带有 `SEALED_BUILTIN` 或 `SEALED_CLASS` 受保护键时触发**（且快写与写 IC 仅对已证明可写的**自有数据槽**填充，绝不绕过慢路径检查）；
   - 动态对象 `{}` 的内联读 IC 仅缓存自有数据槽命中；原型命中与负查找额外校验所属 Realm 的单调递增 `proto_epoch: u64`（任何原型修改或启动补丁发布均递增 `proto_epoch` 使旧缓存立刻失效）。
3. **纯净 `PROT_READ` 快照与按序发布的 Realm 补丁表**：
   - 只读静态区 `[1 .. static_end_id)` 仅含镜像内不可变边与静态预计算表（含字面量串的预建 64B UTF-16 偏移表），零可变槽、零对移动堆引用；对只读对象的所有写尝试在软件层先查 `SEALED_BUILTIN` 抛 `TypeError`/退出码 `70`，绝不靠触发硬件 `SIGSEGV` 报错；
   - 编译期仅对“模块顶层精确作用在已知内置原型身份上的字面量赋值/空值合并”授予补丁槽号，Realm 补丁表初始化为显式 `Absent`（`hasOwn` 为假），**严格在模块执行流实际跑到该语句时才发布描述符、递增 `proto_epoch`**，并作为每次 Minor/Major GC 的直接强根扫描更新。

### 3.4 单文件并行前端、值导出链接检查与惰性 CJS 包装（闭合 `F09–F11, R09`）

1. **单文件解析 + 轻量 `ExportManifest` 链接步**：
   - 每个源码文件由无状态 Pratt Parser + 检查点回溯类型识别器独立并行降级为 HIR，同时产出一张极小的值导出清单 `ExportManifest { value_exports, star_reexports, named_reexports }`；
   - 轻量模块链接器（零 TS 类型关系求解）对所有未标 `type` 的普通 `import { X } from "./m"` 沿重导出图校验 `X` 是否存在运行时值导出：**若目标仅导出了 `type X` 而无值导出，直接定位原导入行报确定性链接错误（对齐 `TS1484`）**，完美闭合单文件擦除与跨模块导入合法性检查！
2. **ESM 精确求值与 `node_modules` 静态 CJS 惰性 Factory 包装**：
   - ESM 保持标准深度优先后序求值、live-binding 间接槽、TDZ 与顶层 `await`；
   - 对 `node_modules` 内的静态 CJS 模块，编译期解析字面量模块 ID，但**绝不将 `require("./x")` 提升为顶层静态导入**！每个 CJS 模块编译为 `cjs_factory_<id>(mod_rec)`：仅当执行流真正运行到原 `require` 调用点时才惰性触发，先登记 `InProgress` 并暴露初始 `exports` 对象（完美支持循环 `require` 读取部分导出与后续 `module.exports = ...` 替换），成功则缓存最终 `module.exports`，抛错则从缓存移除以允许下次 `require` 重试（100% 对齐 [R09](./proposal.v2.review.md#L172-L184) Node 实测语义）。
3. **动态代码生成双层封锁**：除编译期拒绝直接 `eval` / `with` 外，运行时内置的 `Function` 构造器与全局 `eval` 绑定本身指向 Fail-Loud 拒绝桩，即使通过 `globalThis["ev" + "al"]` 或 `(() => {}).constructor` 间接获取调用亦 100% 确定性拦截。

### 3.5 全栈 UTF-8 (`USV-First`) 游标、JSON 单文档契约与 JS 正则重写层（闭合 `F13, F14, R06–R08`）

1. **半代理对游标、UTF-16 关系比较与编译期静态串索引（闭合 [R07](./proposal.v2.review.md#L166-L173)）**：
   - 字面量、`String.fromCharCode` 与 JSON 字符串均在**完整产出边界**先合并相邻合法代理对转义（如 `"\uD83D\uDE00"` -> `"😀"`），再将残余孤立半代理项归一为 `U+FFFD`；
   - UTF-16 下标定位返回 `(scalar_byte_idx: u32, in_surrogate_mid: bool)`：`charCodeAt` / `codePointAt` 对 4B 标量精确返回高/低代理码元值（如 `"😀x".charCodeAt(0/1) -> 55357 / 56832`）；`slice(start, end)` 先在码元区间裁剪（空区间直接返 `""`），非空结果若首/尾落在 `in_surrogate_mid` 则在首/尾各生成一次 `U+FFFD`（100% 对齐 Node `slice(...).toWellFormed()`，如 `"😀x".slice(1) === "\uFFFDx"`）；
   - **字符串 `< / <= / > / >=` 关系比较采用 UTF-16 码元字典序**（ASCII 前缀直接 `memcmp`，遇到非 ASCII 分歧码点时将 `>= 0x10000` 标量还原为高低代理码元比较，确保 `"😀" < "\uE000"` 为 `true`）；
   - 每 64B 记录 `{ prev_scalar_byte_start, cum_utf16_units }`：只读静态快照串在**编译期预生成旁表**（绝不运行时写只读页），动态长串作为笼内受管辅助块分配。
2. **`std.json.Cursor` 单文档与源序属性创建契约（闭合 [R08](./proposal.v2.review.md#L175-L184)）**：
   - 调用 [`Cursor.next_doc`](/Users/dio/workspace/.scratch/blood/std/json/cursor.blood#L1276-L1294) 读取唯一顶层值并强制校验外层 `at_end()`（拒绝 `"x"{}` 尾随垃圾）；
   - 对象解析按源码字段出现顺序迭代，调用 `key_str` / `as_str` 解码转义并做成对代理合并 + USV 归一后，统一以 `CreateDataProperty` 写入（重复键保留首次键序位置并覆写为最后一次值，`"__proto__"` 创建普通自有属性而不改原型）；
   - 数字解析区分语法错误与合法浮点上溢（如 `1e400` / `-1e400` 映射为 `±Infinity`，保留 `-0.0`），嵌套深度超限抛明确 `RangeError`；`reviver` 待整棵对象树构建完毕、彻底释放 `Cursor` 借用后再由 `vein:prelude` 执行。
3. **JS 正则语法方言重写器 + `pkg/regex` 精准路由（闭合 [R06](./proposal.v2.review.md#L150-L164)）**：
   - 先用纯 Blood 编写 **JS RegExp AST 解析与方言重写层**，消除 JS `/u` 与通用 Unicode 正则库的集合差异后再喂给 `pkg/regex`：
     - **行终止符与 `.` / `^` / `$`**：未开 `/s` 时将 `.` 重写为 `[^\n\r\u2028\u2029]`；开启 `/m` 时将 `^` / `$` 重写为匹配输入首尾或四种 JS 行终止符（`\n, \r, \u2028, \u2029`）边界；
     - **JS 字符类精确展开**：将 `\d`/`\D` 重写为 `[0-9]`/`[^0-9]`（不误配阿拉伯数字 `٣`）；`\w`/`\W` 重写为 `[A-Za-z0-9_]`（在 `/iu` 下显式并入 `\u017F` 与 `\u212A`，不误配汉字 `汉`），`\b`/`\B` 同步基于该词字符集降级；`\s`/`\S` 显式展开为完整 JS WhiteSpace + LineTerminator 集（含 `\uFEFF`）；
     - **未参与捕获组的反向引用（如 `(a|(b))\2c`）**：[`pkg/regex`](/Users/dio/workspace/.scratch/blood/pkg/regex/pcre/atoms.blood#L328-L341) 本身为纯 Blood 源码，在 vendor 入 `vein.rt` 的 `PcreOptions` 中增加 5 行 `unset_backref_matches_empty: bool` 分支（使未捕获端点匹配 0 字节而非直接 `Miss`）；对任何超出重写器支持域的罕见构造在编译/`new RegExp` 时给出确定性 `SyntaxError` 诊断；
     - **单步游标与 `AdvanceStringIndex`**：禁用 `pkg/regex` 会压掉相邻空匹配的批量 `find_all` API；`exec` / `matchAll` / `replace` 全部由 `vein:prelude` 循环调用单次 `captures_at(byte_pos)`（`/y` 额外校验 `match.lo == byte_pos`），零长匹配 `exec` 不自增 `lastIndex`，全局迭代由 `vein:prelude` 按标准 `AdvanceStringIndex` 步进。

### 3.6 同帧异常根水位、笼内统一 LOS 与外部 `SlabTable`（闭合 `F05, F06, F08, R01–R03`）

1. **两级根栈水位与编译期栈余量护城河（闭合 [R01](./proposal.v2.review.md#L58-L70)）**：
   - 每个 `MayGC` 函数帧在入口一次性申请常驻根区间 `[frame_base .. frame_end)`（先用无溢出减法校验 `K <= roots_cap - roots_top`，扩容失败抛独立 OOM 异常，与递归栈溢出严格区分），容纳本帧 `this`、`env`、实参、跨 `MayGC` 正常/异常并集活变量及 `finally` 五态 `Completion` 槽；
   - **关键不变量**：子调用抛 JS 异常且被**本帧 `catch / finally` 接住时，`roots_top` 仅回退至本帧的 `frame_end`（绝不提前回退至 `frame_base`！）**，先把 `VmCtx.exc_val` 存入本帧受保护的 `catch` 根槽并清空 `exc_has`，再从最新 `roots_base` 重载本帧全部活变量；**唯有函数真正 `return` 或未捕获向上传递离开本帧时，才执行 `roots_top = frame_base`**！
   - **原生栈帧上限校核**：LIR 发射器禁止在原生机器栈上生成 `> 1 KiB` 的局部 `alloca`（大帧统一外移至堆/根区），保证单步未检查调用链（含纯叶、640B Blood 防火墙及 `pkg/*` 内部帧）最大栈消耗有静态上界 `< 32 KiB`，并在非叶调用前留足 `64 KiB` 栈护城河，使递归超限 100% 在序言安全转为可被外层 `catch` 捕获的 JS `RangeError`。
2. **4/16 GiB 笼内统一不移动 LOS + Immix 行起点索引（闭合 [R02](./proposal.v2.review.md#L72-L81)）**：
   - 地址笼内静态划分为 `[只读静态区 | Copying Nursery | Immix Old-Space (<8KiB) | 笼内非移动 LOS (>=8KiB)]`：所有 JS 堆对象（含 `>= 8 KiB` 大数组）均在笼内分配，**100% 共享唯一解码公式 `heap_base + (zext(id) << 3)`**！
   - 记忆集双轨：`< 8 KiB` Immix 对象按 512B Card Table + 128B Line Header 中的**首个对象起点偏移**精确定位混合槽对象头；`>= 8 KiB` LOS 对象采用独立**按对象记脏集合 `los_dirty_set`**；对象晋升或批量复制后若仍含指向年轻代幸存区的边，保留脏记录直至跨代边消失；所有对象身份哈希由独立弱键表按对象搬迁同步更新，绝不依赖可变 `ObjId`。
3. **笼外纯字节 `SlabTable`、`TypedArray` 强边与逐请求 I/O 协议（闭合 [R03](./proposal.v2.review.md#L83-L99)）**：
   - 仅有**完全不含任何 JS 引用的 `ArrayBuffer` 原始字节块**在笼外分配（大小计入 GC 触发压力阈值）；
   - **所有 `TypedArray`、`DataView` 与 `subarray` 子视图头均直接持有指向父 `ArrayBuffer` 的标准强引用槽 `buffer_id: ObjId`**（由常规 GC 扫描器自动保活并重写转发后新 ID；每次跨 `MayCallJS` 后重新校验 `detached` 与可变长度有效区间）；
   - **外部不移动 `SlabTable` 取代堆内侵入式弱链表**：`VmCtx` 维护笼外 `Vec<SlabRecord { owner_id: ObjId, raw_ptr: u64, byte_len: u64, active_io_reqs: u32 }>`。每次 GC 在完成全部强可达闭包与 `WeakMap` ephemeron 不动点之后、复用旧空间之前，线性扫一遍 `SlabTable`：① 若 `owner_id` 在本轮收集区且已转发，更新为转发后新 `ObjId`；② 若在收集区未存活且 `active_io_reqs == 0`，释放 `raw_ptr` 并回收记录（Minor GC 自然保留老年代未收集 `owner_id`）；`transfer` 时原子清空旧记录所有权防双释放；
   - **逐请求 I/O 保活**：实际向内核/底层库提交缓冲借用的异步操作按独立 `(req_id, gen)` 登记强根槽并递增 `active_io_reqs`（`Poller` 仅监听 fd 就绪本身不持指针；异步写可移动 `JsString` 时拷入独立 I/O 稳定缓冲），仅在收到该请求最终完成或底层确认取消后精确递减释放一次；`active_io_reqs > 0` 期间执行 `detach/transfer` 或使区间失效的 `resize` 直接抛 `TypeError`。

### 3.7 宿主嵌入、数值快路径与自适应 Nursery 预算

1. **嵌入边界**：`vein build --staticlib` 产出自包含归档和 C 头文件，边界类型只有数值、布尔、`u32` 句柄和 9 种数值视图。C 胶水层负责线程、重入和参数检查，`rt/` 仍不同步调用用户 JS。用户契约见 [embedding.md](./embedding.md)。
2. **Realm 热读内联**：字面量串、ESM 绑定、闭包环境和 IC 值的读取直接用 LLVM IR 完成，不经过受保护导出。槽号常量只在 `vein.abi` 定义一份，`rt/` 与 `emit/` 共用。写入对象引用仍走带写屏障的导出。
3. **推测区间**：一段直线数值代码编译两份。快份把守卫合并后使用未装箱的 SSA 值，任一守卫失败就从首条未生效的指令恢复到通用份，因此副作用不会重复也不会丢失。
4. **寄存器压缩**：块内临时寄存器在发射前重新编号，缩小精确根帧。MIR VM 执行压缩前的程序，所以 VM 与 AOT 的差分同时检验这一步。压缩后同一个寄存器名会先后代表不同的值，按名字记录事实的分析（推测循环）必须先用 `split_local_webs` 还原成一名一值。
5. **数组迭代**：`for..of`、数组解构和展开在循环入口用 `IsPristineArray` 判断一次。值是普通数组、没有命名属性、没有改过原型、内置数组原型也没有打过补丁时，按下标读取，每步重新读 `length`，不创建迭代器和结果对象，也没有需要关闭的迭代器。循环开始后再修改 `Symbol.iterator` 不影响已打开的迭代，这与规范一致。其他值走完整协议。含 `await` 的函数体只保留协议路径。MIR VM 对 `IsPristineArray` 恒答假，因此 VM 与 AOT 的差分始终在比较两条路径。
6. **数组追加与字面量**：`push` 的 1 到 8 个实参先全部求值，再一次预留容量，然后内联写入。被调函数必须是内置 `push`，且接收者是普通数组，否则走通用调用。非空数组字面量一次分配到位。
7. **寄存器参数入口**：参数直接放在寄存器里的函数入口也接受闭包，被调函数对象作为末尾参数传入，用来取环境。封存类的构造函数同样用这个入口，不再创建参数数组。
8. **控制流边**：活跃性和 `TDZ` 分析必须使用 `mir_block_succs`。它包含 `break`、`continue`、`try` 出口和异常边。漏掉任何一条边，GC 都可能不更新仍在使用的寄存器。
9. **数组形状**：`KIND_ARRAY` 的 `shape_id` 有三个取值：`0` 是任意元素，`1` 是超过 1,024 个元素时的间接外壳（外壳恒为 `1`，形状记在后备数组上），`2`（`ARRAY_SHAPE_PACKED_F64`）承诺 `0..aux_len` 的每个元素都是规范化的装箱 `f64`，没有空洞和对象引用。空数组和全数字字面量从 `2` 开始。任何打破承诺的写入必须先清除形状，只写数字的增长保留它。承诺可以随时放弃，放弃后不恢复。GC 跳过 `2` 的元素区，仍追踪 `meta_word` 里的原型和扩展属性。
10. **元素视图**：编译器从类型注解、`new Float32Array(...)`、字段写入和模块绑定推断对象是哪种数组（`ir_hints`）。推断只用来选择快路径，每个视图仍检查一次真实种类和最大下标，之后的常量下标读写不再逐个检查。写入装箱槽的计算结果必须用 `@vein_canon_f64` 规范化（`T6`），只有编译期有限常量和从 `PACKED` 数组原样复制的位例外。
11. **叶子入口**：没有循环和分配的短函数另有一个不建根帧的入口。所有守卫先执行，写入推迟到路径末尾，守卫失败就尾调用原函数体，从头执行。推迟期间的读取必须证明与已推迟的写入不重叠：不同常量下标的装箱元素必定不重叠，`TypedArray` 视图可能共享缓冲区，所以同类元素一律视为可能重叠。
12. **短调用内联**：`inline_short_calls` 在 MIR 上内联模块级函数和单态封存类方法。上限是被调函数 28 条工作指令、4 个基本块、深度 2，调用者最多因内联增加 40 条、总计 220 条工作指令，200 个寄存器；常量、拷贝和帧读取不计数。增量上限用来控制体积：未命中快路径的每个访问都要带上寄存器落栈和重载代码。方法内联前用 `IsClassDirect` 检查接收者，检查放在原来查找方法的位置，所以实参的副作用不会改变调用目标。`R05` 禁止修改封存类的原型，因此这里不检查 `proto_epoch`；实例自己的同名属性会让检查失败，走原调用。MIR VM 对 `IsClassDirect` 恒答假，并且执行内联前的程序。
13. **Nursery 预算**：独立程序用整个半区触发 Minor GC。嵌入模式从 1 MiB 起步，按有分配的宿主调用的平均分配量减半、保持或加倍（阈值 4,096 与 8,192 字节），并把 `ArrayBuffer` 外部字节计入预算。

### 3.8 面向 Blood 语言特性的 Agent 低摩擦约束（闭合 `R12`）

1. **全仓 `≤ 6` 顶层扁平命名空间**（`vein.abi`, `vein.fe`, `vein.ir`, `vein.emit`, `vein.rt`, `vein.verify`），规避 Blood 无 `import` 别名下的全限定名猜测摩擦；全程采用 `Vec` + `u32` ID 数据导向结构与显式工作栈迭代。
2. **动态调用栈回溯（`Error.stack`）**：采用 `VmCtx` 内轻量显式影子调用点栈（非内联调用进出写 `u32 call_site_id`，内联展开通过编译期静态内联链还原完整虚拟帧，异步 `await` 挂起帧携带恢复点链），静态映射表按常规 CLI `< 8 KiB` 设计，大型程序自动多段扩展、**绝不静默截断**。

---

## 4. 四层 Oracle Verification & Harness 护航体系（里程碑精确对齐，闭合 `F17–F20, R11`）

### 4.1 L0：值域封闭、ABI 同源、栈护城河与机器码门禁
- 固化 262,144 高 16 位 + 随机位串 `BoxF64` 零误差探针、`vein.abi` 同源 `sizeof/offsetof` 校验、慢路径除零 Trap `_Exit(101)` 立即熔断测试、同帧 `catch` 根水位保留与 64 KiB 栈余量 `RangeError` 捕获测试，以及 `clang -O2` 反汇编无 `libunwind`/无快路径意外外调断言。

### 4.2 L1：分阶段接线的三轨道独立 GC 精化 Oracle（接真实 `clang` 调用帧）
使用零代码共享的 `AbstractGraphModel`，严格按里程碑真实落地能力接线（不虚报未落地路径）：
- **M0 启用 `Track-MoveAll`（真实 Semispace + 笼内 LOS）与 `Track-Lifecycle`（真实外部 `SlabTable`、`TypedArray` 子视图强边、并发 I/O 请求完成/取消、同帧 `catch` 再分配）**，并附独立分代数学模型预先校准写屏障变异集；
- **M2 强制切入生产 `Track-Generational`（真实 Nursery + Immix + 512B Card Table + `los_dirty_set`，Minor GC 严禁全堆扫描，仅在事后跑只读影子审计器对账）**，必达覆盖：`64/65` 槽边界、`8191/8192/8193 B` 对齐尺寸跨越、数组扩容双卡、连续两次 Minor 幸存边保留与局部撤离；
- 所有 `verify.breaks` 变异均先证干净版通过与 `ReachTracker` 命中，再绑定 `(op, FailureKind, 首个检查点)`，重放严格校验同一违约身份。

### 4.3 L2：隔离 Realm 批量差分对拍、全依赖缓存键与 `vein repro`
1. **严格隔离的批量分派编译**：32–64 个可达独立用例合编进单个分派二进制（加速比仅在实测真实可达分派与四路全流程计时后据实报告），**每例在全新独立 `VmCtx` Realm、独立模块缓存、独立补丁表与事件队列中运行**（若包含跨例全局 CHA 冲突则自动分桶），失配立即拆回单源码原生进程重放收缩。
2. **完备两级构建缓存键**：
   - 函数对象键：`BLAKE3(canonical_emitted_fn_ir || abi_hash || target_triple || clang_version_and_flags || gc_stress_mode)`（因内联结果、定槽偏移、去虚化目标与静态串 ID 均已具象化在最终规范化函数 IR 中，散列最终 IR 天然覆盖全部跨模块类层次与常量变更！）；
   - 链接产物键：叠加 `libvein_rt.a` 摘要、完整模块图、启动补丁表与静态快照摘要；用“仅改跨模块基类字段 / 改子类覆盖方法 / 改原型补丁”三组冷建 vs 增量回归测试锁死失效正确性。
3. **契约对齐的四路结构化观测**：
   - 固定 Node `24.24.0` 与显式 ESM/CJS 入口；对 T3 边界采用明确参考适配（字符串切片边界对照 `.toWellFormed()`，正则对照显式 `/u`，而非对最终打印的 JSON 做粗暴全局替换）；
   - 结构化比对 `±0`、`NaN`、`±Infinity`、`ARRAY_HOLE`、对象身份别名、异常种类及受控 I/O 就绪序列下的微任务/Timer 偏序；每阶段未实现特性显式拒绝并单列覆盖缺口表；任一失败自动产出 `vein repro` 四层快照包。

### 4.4 L3：配对性能面板与 Blood × Agent 摩擦遥测
- 每个里程碑同机轮转实测 `{手写 C 地板, Vein AOT, tsn, Bun, Node 24}` 双时钟冷启、p50/p95 吞吐、三分段内存（笼内提交页 / 笼外 `SlabTable` / Blood 线程 Arena）与 `strip -x` 体积，并持续采集 `metrics/blood-agent-friction.jsonl`。

---

## 5. 演进里程碑与准出硬门槛（Milestones & Exit Gates）

| 里程碑 | 核心交付范围 | 严格对齐真实实现的准出硬门槛（Exit Gate） |
|---|---|---|
| **M0：封闭值域、两级根栈、笼内 LOS 与 Semispace 核** | 建立 6 命名空间 `vein` workspace；落地 `BoxF64`、`VmCtx`、`emit_rt_call` 101 熔断、同帧 `catch` 保留水位 `[frame_base..frame_end)` + 64KB 栈余量护城河、笼内 LOS + 外部 `SlabTable`（子视图强边 + 逐请求保活）、~400 行 Semispace 复制 GC 及 **L0 + L1 (`Track-MoveAll` & `Track-Lifecycle`)** | L0 262,144 样本 0 混淆，Trap 100% 立即 101 退出；同帧 `catch` 再分配、递归溢出 `catch` 与 `TypedArray` 子视图并发请求压测 100% 通过；L1 真实 `clang` 帧 10,000 步随机图 0 腐败，绑定身份变异 100% `Caught`；最小慢路径 PIE `< 80 KB` |
| **M1：并行前端、模块链接、UTF-8/JSON、`vein:prelude` 与差分闭环** | 单文件 Pratt Parser + 回溯类型识别器 + `ExportManifest` 链接检查 + 静态 CJS 惰性 factory 包装 → 五态 Completion MIR → **MIR VM** + **全依赖 IR 缓存后端**；落地 UTF-8 半代理对游标/码元序比较、`std.json.Cursor` `next_doc` 构建器、自举 `vein:prelude.ts`（高阶控制流/`toJSON`/迭代器/thenable）及 **L2 独立 Realm 批量四路差分 Harness** | R07–R10 全部判别用例（半代理对 `slice`、`"\uD83D\uDE00"` < `"\uE000"`、`1e400` JSON、循环/条件/抛错 CJS、`TS1484` 链接拒绝、`toJSON` getter & 迭代关闭顺序）与 2,000 例随机程序四路对拍 100% 一致；`hello` PIE `< 250 KB`，冷启距 C 基线 `< 0.5 ms` |
| **M2：封存 `class` 三分离特化、Receiver 写权限与 GenImmix 升级** | 封闭世界 CHA/vtable + **封存 `class`（`Cohen Display + INIT_DONE == 1`、逐步 `TDZ_UNINIT` 初始化、动态尾部隔离）** + Receiver/Holder 写权限与 `proto_epoch` + `PROT_READ` 快照与按序发布补丁表；**升级为 Nursery + Immix + 512B Card Table + `los_dirty_set`，接通生产 L1 `Track-Generational`** | R04–R05 构造早逃逸/抛错残留/替代返回对象、普通 `{}` 遮蔽写内置原型方法、篡改封存目标 Fail-Loud 100% 通过；L1 生产分代轨杀死全部写屏障/跨卡/扩容/连续 Minor 变异；核心计算基准快于 Node 24 **≥ 1.5×**，RSS `< 0.5× Node 24` |
| **M3：JS 正则方言重写直连 `pkg/regex`、异步 I/O 与验兵报告** | JS 正则方言重写层 + `pkg/regex`（`pike_unicode` + 带 `unset_backref_matches_empty` 的 `PcreMatcher` + 单步 `AdvanceStringIndex`）；基于 `Poller` 的事件循环；收编 `pkg/bsqlite`、`pkg/http`、`pkg/time`、`std.compress` | R06 全部 `/u` 判别集（四种换行符、`\d\w\s`、未参与组反向引用、空匹配推进）与异步取消交错压测 100% 通过；编译运行真实 TS CLI 与 HTTP+SQLite 服务并实测检验 28 库封存兼容性；交付《Vein 性能与 Blood 语言 Agent 长程开发实测报告》 |
| **M4：宿主嵌入与 ThreeRT Circuit 验兵** | `--staticlib` 归档与头文件、`declare function` 回调、9 种 `TypedArray`、生命周期与 `step`、自适应 nursery 预算 | 5 组真实 C11 / Rust 宿主在普通 GC 与 `VEIN_GC_STRESS=1` 下全部通过；`circuit.ts` 60 帧与 JSC、tsn 的最大误差 `<= 1e-5`；`doctor` PIE 仍 `< 80 KB` |
| **M5（可选插件）：纯 Blood 零 LLVM 开发后端** | 基于 [`pkg/binfmt`](/Users/dio/workspace/.scratch/blood/pkg/binfmt/README.md) 实现 LIR 直出 Mach-O 64 (`codesign`) / ELF64 快速开发后端 | 冷构建达亚秒级，100% 通过 L0–L2 门禁 |
