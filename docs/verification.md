---
type: Runbook
title: Vein Verification Harness Runbook
description: >
  冷启动 Agent 驱动 Vein CLI、微内核运行时静态库与四层 Oracle 验证套件的标准启动、体检、驱动、取证与清理流程。
when: >
  修改 abi/、rt/、vein/ 任何源码后验证真实产物，或在合并 PR 前做独立端到端验收时。
---

# Vein Verification Harness

## Launch

- 构建 `vein` CLI 与 `libvein_rt.a` 静态库（无后台常驻守护进程，所有运行彼此目录隔离）：
  - `mkdir -p target`
  - `blood build vein -o target/vein`
  - `blood build vein_rt --emit staticlib --emit-header target/vein_rt.h -o target/libvein_rt.a`
- 就绪判定：`./target/vein` 退出码为 `0` 且输出 `vein 0.1.0 (m0 foundation, canon_nan=9221120237041090560)`。

## Doctor

- 只读端到端工具链与原生产物自检（在独立临时目录编译、剥离符号、检查无 C++ `libunwind` 并运行最小 PIE）：
  - `./target/vein doctor`
- 合格标准：退出码为 `0`，输出 `vein doctor: ok (stripped PIE = <bytes> bytes, ...)` 且 `<bytes> < 81920`（`< 80 KB`）。

## Drive

- 全量四层门禁与类型/所有权/Lint 检查：
  - `blood check abi/ rt/ vein/`
  - `blood test --all-reaching`
  - `blood lint abi/ rt/ vein/`
- 扩大随机探索种子扫掠（L1 双种子 `AbstractGraphModel` 精化对拍）：
  - `blood test 'vein.verify.L1 dual-seed exploration sweep' --seeds 0:32`

## Evidence

- 必留四项真实产物证据（禁止仅凭编译通过宣布完成）：
  - `blood test --all-reaching` 全部套件 `failed=0 refused=0`（覆盖 L0 262,144 + 10,000 `BoxF64` 样本、23 字段三方 `offsetof` 对齐、`101` Trap 立即熔断、同帧 `catch` 移动 GC 与 64 KiB 栈余量 `RangeError`、L1 12,800 步精化 + 8 站点 `ReachTracker` + 6 变异 `verify.assert_all_break` + 10,000 步原生 `clang -O2` 帧压测）。
  - `blood lint abi/ rt/ vein/` 输出 `ok: 0 lint findings`。
  - `./target/vein doctor` 实测 `stripped PIE` 字节数 `< 81920`。
  - `metrics/blood-agent-friction.jsonl` 记录本次迭代真实遇到的 Blood 诊断与解决耗时。

## Cleanup

- 每个原生编译测试与 `vein doctor` 均使用 `std.r#test.TempDir` 自动回收临时文件；工作目录构建产物保留在 gitignore 的 `target/` 下，无需按进程名清理任何后台进程。
