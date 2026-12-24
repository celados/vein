---
type: Runbook
title: Vein Verification Harness Runbook
description: >
  冷启动 Agent 驱动 Vein CLI、三层单静态库运行时与 L0–L3 四层 Oracle 验证套件的标准启动、体检、驱动、取证与清理流程。
when: >
  修改 abi/、rt/、regex_rt/、io_rt/、vein/ 任何源码后验证真实产物，或在合并 PR 前做独立端到端验收时。
summary: Vein CLI、运行时、嵌入归档与 Oracle 套件的启动、体检、驱动、取证和清理步骤。
read_when: 改完源码要验证真实产物，或合并 PR 前做端到端验收时。
status: accepted
---

# Vein Verification Harness

## Launch

- 构建 `vein` CLI 与三层单静态库运行时（Tier 0 `vein_rt`、Tier 1 `vein_regex`、Tier 2 `vein_io` 按需单归档链接，杜绝双 `staticlib` 重复 `std.rt` 符号）：
  - `mkdir -p target`
  - `blood build vein -o target/vein`
- 运行真实端到端 TS 应用（CLI 自动按 `MirProgram` 特性选择 Tier 0/1/2 并两级 BLAKE3 缓存 `.vein-cache/`）：
  - `./target/vein build examples/cli_log_analyzer.ts -o target/cli_log_analyzer && ./target/cli_log_analyzer --tz-offset 28800 --filter 'INFO|ERROR'`
  - `./target/vein build examples/http_sqlite_service.ts -o target/http_sqlite_service`

## Doctor

- 只读端到端工具链与 Tier 0 纯核原生产物自检（编译、剥离符号、检查无 C++ `libunwind` 并运行最小 PIE）：
  - `./target/vein doctor`
- 合格标准：退出码为 `0`，输出 `vein doctor: ok (stripped PIE = <bytes> bytes, ...)` 且 `<bytes> < 81920`（`< 80 KB`，实测 `68,208 bytes`，证明 `regex_rt` / `io_rt` 未污染 Tier 0 纯核体积）。

## Drive

- 全量 5-crate 类型/所有权/Lint 与 L0–L3 四层门禁：
  - `blood check abi/ rt/ regex_rt/ io_rt/ vein/`
  - `blood lint abi/ rt/ regex_rt/ io_rt/ vein/`
  - `BLOOD_NO_VERDICT_CACHE=1 blood test --all-reaching --show-output --timeout 900`
- 定向运行 M3 端到端与四路差分测试：
  - `BLOOD_NO_VERDICT_CACHE=1 blood test -k m3_e2e --show-output --timeout 600`
- 定向运行 M4 嵌入与代码生成测试（C11 与 Rust 宿主，普通 GC 与 `VEIN_GC_STRESS=1`）：
  - `BLOOD_NO_VERDICT_CACHE=1 blood test vein -k embed_ -k m4_ --timeout 600`
  - `VEIN_GC_STRESS` 和 `VEIN_GC_NURSERY` 只对嵌入宿主生效。独立程序要用 `vein build --gc-stress` 才会进入压力模式。
- 复现 ThreeRT Circuit 三引擎对拍（全程离屏，不创建窗口，环境变量见 [embedding.md](./embedding.md#threert-circuit-基准)）：
  - `bun bench/threert_circuit/run.ts`
- 扩大随机探索种子扫掠（L1 双种子 `AbstractGraphModel` 精化对拍）：
  - `blood test 'vein.verify.L1 dual-seed exploration sweep' --seeds 0:32`

## Evidence

- 必留五项真实产物证据（禁止仅凭编译通过宣布完成）：
  - `blood test --all-reaching` 全部套件 `failed=0 skipped=0 refused=0`：
    - L0：`BoxF64` 262,144 + 10,000 样本、23 字段三方 `offsetof` 对齐、101 Trap 熔断、同帧 `catch` 移动 GC 与 64 KiB 栈余量 `RangeError`；
    - L1：Semispace + GenImmix（Nursery/Immix/512B Card Table/`los_dirty_set`）精化对拍、`ReachTracker`、变异注入 `verify.assert_all_break` 与 10,000 步原生 `clang -O2` 帧压测；
    - L2：隔离 Realm 四路差分（`Node == MIR VM == AOT Normal == AOT StressMoveAll`），覆盖 `R04–R10`、两级 BLAKE3 缓存失效测试与 M3 JS `/u` RegExp + `String.prototype.*` + `setTimeout`/`clearTimeout`/`Promise` 微任务时序；
    - M3 E2E：`examples/cli_log_analyzer.ts`（`< 1.5 MB` 剥离 PIE 且与 Node JSON 100% 一致）与 `examples/http_sqlite_service.ts`（真实 TCP HTTP/1.1 + WAL SQLite `RETURNING` + `/u` 正则过滤 + gzip 解压校验 + 持久化重开验真）。
    - M4 嵌入：`examples/embed` 的 4 个 C11 宿主和 1 个 Rust 宿主，覆盖初始化失败、9 种视图、句柄边界、重入与错线程、1,024 作业上限、预算迟滞和 `frame.ppm` 像素；`m4_codegen` 用 Node、MIR VM、AOT 与 AOT 压力模式四方对拍推测区间、寄存器压缩和类型化数组；`m4_packed_*` 覆盖 `PACKED` 数组的建立与降级、9 种视图的重叠和 `transfer`、短调用内联，在默认模式和 `--gc-stress` 构建下与 Node 对拍，并检查快路径确实出现在 IR 里；`m4_register_compaction` 按六项基准核对推测循环和叶子入口的数量。全量并发运行时，M2-2 的吞吐比值会受负载影响，可能掩盖回退，所以改动优化器后要在空闲机器上单独跑一次。
    - 数学函数：AOT 调用系统 libm，MIR VM 用 Blood 浮点库，超越函数可能相差 1 ulp，所以差分用例不比较它们的完整打印值。
  - `blood lint abi/ rt/ regex_rt/ io_rt/ vein/` 输出 `ok: 0 lint findings`。
  - `./target/vein doctor` 实测 Tier 0 `stripped PIE < 81,920 bytes`。
  - `docs/report-blood-vein-evaluation.md` 留存 28 库真实兼容性审计、L3 同机多引擎配对基准与 Blood 语言工程评估。
  - `metrics/blood-agent-friction.jsonl` 记录 M0–M3 真实 Blood 诊断与解决耗时。

## Cleanup

- 每个原生编译测试与 `vein doctor` 均使用 `std.r#test.TempDir` 自动回收临时文件；提交前清理 `target/`、`bench/threert_circuit/target/` 与 `.vein-cache/`，保持工作区 `git status` 干净。
