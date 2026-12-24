---
type: Overview
title: Vein
description: >
  100% 纯 Blood 实现的现代 TypeScript / JavaScript AOT 编译器与精确移动式原生微内核运行时。
summary: Vein 的仓库地图、常用命令、嵌入入口与实测摘要。
read_when: 第一次进入仓库，或要找某个包、文档、命令时。
status: accepted
---

# Vein

Vein 是用 100% 纯 Blood（`v0.0.19+`，零外部 Rust crate、零手写 C 业务运行时）从第一性原理构建的现代 TypeScript / JavaScript AOT 编译器与精确移动式运行时，已完成 **M0 → M1 → M2 → M3 → M4（宿主嵌入）** 里程碑端到端闭环，并承担 Blood 语言机器码上限与 Coding Agent 长程低摩擦开发的实战验兵。

## Workspace Map（严守 6 个命名空间上限）

- `abi/`（`vein.abi`，零 `std.Unsafe`）：封闭单数值 `f64` NaN-Boxing（`Val`、`BoxF64`）、统一 4 GiB 地址笼对象头 `HeapHeader`、跨界控制块 `@repr(C) VmCtx` 与 16B 属性描述符 `PropDesc`。
- `rt/`（`vein.rt`）：**Tier 0** 纯核单静态库 `libvein_rt.a`（`doctor` / `hello` 剥离 PIE 仅 **~68 KB** `< 80 KB`），包含 4 GiB 地址笼、GenImmix 分代移动 GC（Nursery + Immix + 512B Card Table + 笼内不移动 LOS）、两级精确根栈 `[frame_base..frame_end)` 与笼外 `ArrayBuffer` `SlabTable`。
- `regex_rt/`（`vein.rt`）：**Tier 1** 自包含单静态库 `libvein_regex.a`，基于纯 Blood `pkg/regex`（`pike_unicode` + `PcreMatcher`）构建 JS `/u` 方言重写层（`R06`）并薄转发全部 `rt/` C-ABI 符号。
- `io_rt/`（`vein.rt`）：**Tier 2** 自包含单静态库 `libvein_io.a`，集成纯 Blood `Poller` 定时器、`pkg/bsqlite`、`pkg/http`、`pkg/time`、`std.compress.{gzip,deflate}`，按子系统拆分 C-ABI 入口配合 `-Wl,-dead_strip` 精准裁剪，同时提供零 `Unsafe` 的 `MirVm` 桥接。
- `vein/`（`vein.fe` / `vein.ir` / `vein.emit` / `vein.verify`，零 `std.Unsafe`）：单文件并行前端、ESM/CJS 链接器与虚拟内置模块 `vein:{sqlite,http,time,zlib}`、五态 Completion MIR + MIR VM + 封闭世界 CHA/vtable & 纯数值特化 LLVM IR 发射器（两级 BLAKE3 对象/链接缓存）、以及 L0–L3 Oracle 验证套件。
- `bench/threert_circuit/`：离屏 Rust + `wgpu` 宿主，用同一份 `circuit.ts` 对比 JavaScriptCore、tsn 和 Vein。
- `examples/`：[embed/](examples/embed) 是 C11 与 Rust 嵌入宿主；另有两个真实可编译运行的端到端 TypeScript 应用——[cli_log_analyzer.ts](examples/cli_log_analyzer.ts)（剥离 PIE `< 1.5 MB`）与 [http_sqlite_service.ts](examples/http_sqlite_service.ts)（原生 HTTP/1.1 + WAL SQLite + `/u` RegExp + gzip 微服务）。
- `docs/`：架构蓝图 [proposal.md](docs/proposal.md)、对抗压测记录 [proposal.review.md](docs/proposal.review.md) / [proposal.v2.review.md](docs/proposal.v2.review.md)、宿主嵌入指南 [embedding.md](docs/embedding.md)、验证手册 [verification.md](docs/verification.md) 与终局实测评估报告 [report-blood-vein-evaluation.md](docs/report-blood-vein-evaluation.md)。
- `metrics/`：`blood-agent-friction.jsonl` 长程开发摩擦与诊断遥测账本。

## Quick Commands

```sh
blood check abi/ rt/ regex_rt/ io_rt/ vein/
blood lint abi/ rt/ regex_rt/ io_rt/ vein/
BLOOD_NO_VERDICT_CACHE=1 blood test --all-reaching --show-output --timeout 900
blood build vein -o target/vein
./target/vein doctor
./target/vein build examples/cli_log_analyzer.ts -o target/cli_log_analyzer
./target/vein build examples/http_sqlite_service.ts -o target/http_sqlite_service
./target/vein build --staticlib -v examples/embed/frame.ts -o target/libframe.a
```

## 宿主嵌入实测

同一份 ThreeRT Circuit 场景脚本，60 帧输出与 JavaScriptCore 数值完全一致（Apple M1 Pro，1080p 离屏）：

| 引擎 | 初始化 | 每帧更新 | 渲染 | 更新时峰值 RSS |
|---|---:|---:|---:|---:|
| JSC（JIT） | 7.0 ms | 30.3 µs | 1,405 FPS | 28.4 MiB |
| **Vein** | **1.6 ms** | **61.8 µs** | **1,318 FPS** | **11.0 MiB** |
| tsn | 1.0 ms | 110.8 µs | 1,258 FPS | 10.2 MiB |
| JSC（无 JIT 权限） | 5.3 ms | 591.2 µs | 777 FPS | 12.2 MiB |

完整数据和已知短板见[评估报告第 7 节](docs/report-blood-vein-evaluation.md#7-threert-circuit-嵌入对拍)。
