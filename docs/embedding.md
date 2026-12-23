---
type: Guide
title: Vein 宿主嵌入（--staticlib）
summary: >
  把一个 TypeScript 入口编译成自包含静态库和 C 头文件，由 C、C++ 或 Rust 宿主在同一线程上驱动；
  定义边界类型、生命周期、错误码、作业推进与 nursery 预算。
read_when: >
  要在原生宿主（游戏、渲染器、桌面应用）里运行 TypeScript，要改 `vein build --staticlib` 的边界或运行时行为，
  或要复现 ThreeRT Circuit 基准时。
status: accepted
---

# Vein 宿主嵌入

宿主拥有线程、窗口、GPU 和时间。TypeScript 只在宿主调用它时运行，只通过入口模块声明的函数和宿主交换数据。

```mermaid
flowchart LR
    TS["入口 .ts"] -->|vein build --staticlib| A["libname.a + libname.h"]
    A --> H["宿主进程（C / C++ / Rust）"]
    H -->|"vein_export_*"| R["TypeScript"]
    R -->|"declare function"| H
```

## 构建

```sh
vein build --staticlib -v frame.ts -o libframe.a
```

- 输出 `libframe.a` 和同名 `libframe.h`。归档自带所需的运行时层，宿主不再链接别的 Vein 库。
- `-v` 在 stderr 输出一行 `vein: link the host with <archive> followed by <flags>`。构建脚本应读取这一行，不要写死参数。
- 替换旧文件之前，编译器先用 `clang -std=c11 -Wall -Wextra -Werror` 编译并链接一个引用全部符号的探针。任何失败都不动已有输出。
- 已有的 `.h` 如果不是 Vein 生成的，构建会拒绝覆盖。
- 在仓库外运行时，用 `VEIN_WORKSPACE` 指向 Vein 仓库。

C 和 Rust 的完整宿主在 [examples/embed](../examples/embed)：

```sh
clang -std=c11 edge.c libedge.a -lSystem -o edge
rustc -O host.rs -L . -l static=frame -o frame
```

## 边界

入口模块的 `export function` 变成 `vein_export_<name>`，`declare function` 变成 `vein_host` 里的必填回调 `host_<name>`。

| TypeScript | C 参数 | C 结果 |
|---|---|---|
| `number` | `double` | `double *out` |
| `boolean` | `uint8_t`，只接受 `0` 和 `1` | `uint8_t *out` |
| `type VeinHandle = number` | `uint32_t` | `uint32_t *out` |
| 9 种数值 `TypedArray` | `const T *data, size_t count` | 不支持 |
| `void` | 无 | 无 |

- `VeinHandle` 是宿主资源的不透明编号。值必须是 `0` 到 `4294967295` 的整数，`-1`、`0.5`、`NaN` 都会失败。`-0` 会转换为 `0`，和 JS 的 `-0 === 0` 一致；`TsnHandle` 相同。为了让同一个文件也能用 tsn 编译，`type TsnHandle = number` 同样有效。
- 传给导出函数的数组会被**复制**到新的 `ArrayBuffer`，TypeScript 可以保留它。`NULL` 只能和长度 `0` 一起使用。
- 传给回调的数组是**借用**，指针只在回调返回前有效。宿主要保留数据就必须自己复制。已分离的视图和类型不符的视图会在 TypeScript 里抛出 `TypeError`，宿主不会被调用。
- 字符串、对象、可选参数、剩余参数、`async`、生成器和顶层 `await` 都在编译期报错。

## 生命周期

```mermaid
stateDiagram-v2
    [*] --> UNINIT
    UNINIT --> UNINIT: init 参数错误
    UNINIT --> ACTIVE: init 成功
    UNINIT --> CLOSED: 模块顶层抛错
    ACTIVE --> ACTIVE: export / step
    ACTIVE --> CLOSED: close
```

每个进程只有一个运行时，关闭后不能重新初始化。

| 函数 | 作用 |
|---|---|
| `vein_embed_init(&host)` | 复制回调表并执行模块顶层代码。顶层代码可以调用回调。 |
| `vein_embed_step(&pending)` | 推进微任务和到期的定时器，最多 1,024 个作业，从不睡眠。`pending` 为 `1` 时还有工作。 |
| `vein_embed_close()` | 释放运行时。未到期的定时器不再触发。 |
| `vein_embed_last_error()` | 最近一次失败的说明，下一次调用前有效。 |
| `vein_embed_nursery_budget_bytes()` | 当前 nursery 预算，用于诊断。 |

| 状态码 | 值 | 含义 |
|---|---:|---|
| `VEIN_OK` | 0 | 成功 |
| `VEIN_ERR_STATE` | 1 | 未初始化、已关闭、线程不对，或在回调里重入 |
| `VEIN_ERR_ARGUMENT` | 2 | C 参数无效，TypeScript 没有运行 |
| `VEIN_ERR_EXCEPTION` | 3 | TypeScript 抛出异常，或有未处理的 Promise 拒绝 |
| `VEIN_ERR_RESULT` | 4 | 函数已运行，但返回值不能转换成声明的类型 |

- 除 `init` 的顶层异常外，返回错误后运行时仍可继续使用。
- 回调返回非零时，TypeScript 收到一个可以捕获的 `Error`。Rust 宿主必须在回调里拦住 panic，不能跨越 C 边界展开。
- 运行时内部断言失败时，进程打印诊断并以 `101` 退出，不会带着损坏的堆继续运行。

## Nursery 预算

嵌入模式的 nursery 预算从 1 MiB 起步，让每帧的 GC 停顿保持短小。一个 GC 周期结束时，按**有分配的宿主调用**平均分配量调整：

| 平均每次调用 | 预算 |
|---|---|
| 不超过 4,096 字节 | 减半，最低 1 MiB |
| 4,097 到 8,192 字节 | 不变 |
| 超过 8,192 字节 | 加倍，最高为 nursery 容量 |

没有分配的 `step` 不计数，所以轮询频率不影响预算。`ArrayBuffer` 的外部字节计入预算。

- `VEIN_GC_NURSERY=<N|NK|NM>` 固定预算并关闭调整，低于 64 KiB 时按 64 KiB 处理。
- `VEIN_GC_STRESS=1` 让 GC 在每个分配点移动对象，用来发现宿主保留了借用指针的错误。

## ThreeRT Circuit 基准

[bench/threert_circuit](../bench/threert_circuit) 用同一份 `circuit.ts` 对比 JavaScriptCore、tsn 和 Vein。所有渲染都写入离屏纹理，不创建窗口。

```sh
export VEIN=$PWD/target/vein VEIN_WORKSPACE=$PWD
export TSN=/path/to/tsn TSN_HOME=/path/to/tsn-source
bun bench/threert_circuit/run.ts
```

脚本先核对 60 帧的全部浮点数据和离屏画面，不一致就停止，然后轮换引擎顺序测量，把结果写到 `bench/threert_circuit/target/circuit/results.md`。实测数据见[评估报告](./report-blood-vein-evaluation.md#7-threert-circuit-嵌入对拍)。

Apple 芯片上的 JavaScriptCore 只有在宿主带 `com.apple.security.cs.allow-jit` 权限时才启用 JIT。脚本给 `jsc` 宿主签上这个权限，并保留一份没有权限的 `jsc-nojit` 作对照。
