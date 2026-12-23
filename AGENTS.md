---
type: StandingOrders
title: Vein Agent Standing Orders
description: >
  Vein 仓库（100% 纯 Blood 实现的现代 TS/JS AOT 编译器与精确移动式微内核运行时）的架构红线、
  命名空间上限、Blood 语言纪律与四层 Oracle 验证门禁。
status: normative
---

# Vein Standing Orders

## Architecture & Semantic Boundaries

- 执行架构与语义契约以 [docs/proposal.md](docs/proposal.md)（v2.1 `accepted`）及压测账本 [docs/proposal.review.md](docs/proposal.review.md)、[docs/proposal.v2.review.md](docs/proposal.v2.review.md) 为唯一权威规范。
- 全仓顶层命名空间严格限制在 6 个以内：`vein.abi`、`vein.rt`、`vein.fe`、`vein.ir`、`vein.emit`、`vein.verify`，禁止拆出更深或额外的包级命名空间，降低 Blood 无 `import` 语法下的全限定名查找摩擦。
- `rt/`（`vein_rt` 静态库）必须是 100% 原子、零用户 JS 同步回调的纯数据面微内核：一切可能触发用户 JS 回调的控制流协议一律归入 `vein:prelude` 与 `MIR/LIR` 编排；`NoGC` 导出禁止返回线程 scratch 地址，`MayGC` 导出仅接收 `*mut VmCtx` 与根槽索引 `RootIdx(u32)` 或 `ObjId(u32)`。
- 每次从生成的 LLVM IR 调用受保护 `@export` 返回后，第一条逻辑必须先检查 `blood_last_trap_code() != 0` 并立即执行 `_Exit(101)` Fail-Closed 熔断，早于 `exc_has` 检查、返回值消费与根重载。
- 同帧 `catch/finally` 接住子调用 JS 异常时，`VmCtx.roots_top` 仅可回退至本帧 `frame_end`，严禁提前回退至 `frame_base`；唯有函数真正 `return` 或未捕获离帧才复位 `frame_base`。LIR 禁止在原生机器栈生成 `> 1 KiB` 的局部 `alloca`，非叶序言必须保留 `64 KiB` 栈余量护城河。
- 契约外动态边缘特性（`T1–T6`）必须在编译期或慢路径入口显式 Fail-Loud 报错，严禁退化为静默算错或内存 UB。

## Blood Toolchain & Coding Discipline

- 除 `rt/`（`vein_rt`）显式声明的底层虚拟内存与 C ABI 边界外，`abi/` 与 `vein/` 严禁开启 `std.Unsafe`。
- 所有新增顶层项与 `pub struct` 字段显式标注 `pub` 或 `priv`，不留裸可见性；深层递归遍历一律改用显式 `Vec` 工作栈 + `loop (...) { ... continue(...) }`。
- 内循环迭代运行 `blood test`；单元收尾必跑 `blood check && blood lint` 以及 `blood build vein_rt --emit staticlib`。
- 遇到真实 Blood 编译器/标准库诊断或语法摩擦时，将根因与消解方式追加记录到 `metrics/blood-agent-friction.jsonl`。

## Oracle Testing

- 新增或修改核心状态机与底层不变量（`abi/` 值域编码与跨界布局、`rt/` 地址笼/GC/根栈/`SlabTable`、`emit/` 调用与异常模板、`ir/` 特化 pass）时，优先在 `vein/src/verify_*` 用独立参考模型与 `pkg/verify` 验证核心契约，不堆砌脆弱的手写排列单测。
- 编写或评审 Oracle 前先读 `~/workspace/docs/guide/oracle-testing/README.md` 与 [docs/proposal.md](docs/proposal.md) §4：参考模型必须与生产实现零代码共享，同时具备 `ReachTracker` 可达性见证与 `verify.breaks` 绑定 `(op, FailureKind)` 的变异校准门禁。
- 修改已被 L0–L2 Oracle 覆盖的模块时：修 bug 先让 Oracle 在旧实现上复现失败再改生产代码；改契约必须同步更新 `docs/proposal.md` 与参考模型，严禁用生产输出反推模型或调低预算凑绿灯。
- 运行全套验证门禁：`blood test --all-reaching && blood check abi/ rt/ vein/ && blood lint abi/ rt/ vein/`；端到端原生 CLI 与静态库产物验收流程见 [docs/verification.md](docs/verification.md)。修改 `--staticlib` 边界、嵌入生命周期或 nursery 预算前先读 [docs/embedding.md](docs/embedding.md)。
