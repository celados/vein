---
type: Overview
title: Vein
description: >
  100% 纯 Blood 实现的现代 TypeScript / JavaScript AOT 编译器与精确移动式原生微内核运行时。
---

# Vein

Vein 是用 100% 纯 Blood（`v0.0.19+`，零外部 Rust crate、零手写 C 业务运行时）从第一性原理构建的现代 TypeScript / JavaScript AOT 编译器与精确移动式运行时，同时承担 Blood 语言机器码上限与 Coding Agent 长程低摩擦开发的实战验兵。

## Workspace Map

- `abi/`（`vein.abi`）：单一 `f64` 封闭 NaN-Boxing（`Val`、`BoxF64`）、统一地址笼对象头 `HeapHeader`、跨界共享控制块 `@repr(C) VmCtx` 与 16B 属性描述符 `PropDesc` 的唯一同源定义。
- `rt/`（`vein.rt`）：产出 `libvein_rt.a` 的纯原子无回调微内核运行时，包含 4 GiB 统一地址笼（只读静态区 + Semispace/GenImmix 移动堆 + 笼内不移动 LOS）、两级精确根栈 `[frame_base .. frame_end)` 与笼外 `ArrayBuffer` `SlabTable`。
- `vein/`（`vein.fe` / `vein.ir` / `vein.emit` / `vein.verify`）：单文件并行前端、MIR/LIR 双轨中端、热路径内联 LLVM IR 发射器（含 `blood_last_trap_code()` 立即 101 熔断与 64 KiB 栈余量护城河）及 L0–L3 Oracle 验证套件。
- `docs/`：架构蓝图 [proposal.md](docs/proposal.md)（v2.1 `accepted`）及两轮对抗压测实证记录 [proposal.review.md](docs/proposal.review.md)、[proposal.v2.review.md](docs/proposal.v2.review.md)。
- `metrics/`：`blood-agent-friction.jsonl` 语言与工具链长程开发摩擦遥测账本。

## Quick Commands

```sh
blood check
blood test
blood lint
blood build vein_rt --emit staticlib --emit-header target/vein_rt.h -o target/libvein_rt.a
```
