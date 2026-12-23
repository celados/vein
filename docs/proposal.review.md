---
type: Review
title: Vein v0.1 对抗评审
description: >
  用 Blood 静态库、Apple clang、Node 24 和 TypeScript 发射结果检验 Vein 的数值、调用、移动根、模块、文本与验证契约。
resource: ./proposal.md
verdict: request-changes
version: 0.1
generated: { by: codex/gpt-6.3-astra, at: 2026-12-23T13:22:57+08:00 }
tags: [blood, vein, compiler, gc, oracle-testing]
---

# Vein v0.1 对抗评审

**结论为 request-changes。** 保留纯 Blood、统一对象模型、MIR 与冷热分离。最早的两个反例只需要一次浮点装箱和一次跨界调用。先把“值如何产生、调用何时失效、谁持有引用”写成可执行契约，再决定老年代算法。

评审对象为 [方案 v0.1](./proposal.md)。快照为 [Blood](../blood/README.md) `d45bee7` 和 [tsn](../tsn/README.md) `ad12fcb8`，实测工具为 Blood 0.0.19 `54f5e63e`、store `c0ae8ad1`、Apple clang 21、Darwin 25.6 arm64、Node 24.24.0 和 tsrs 7.1.0-rc.5。快照和已安装编译器提交不同。下文“实测”指独立探针，其余反例按方案推演。目前没有 Vein 成品可供端到端测量。

| 阶段 | 优先证明的行为 | 推荐的最小实现 |
|---|---|---|
| M0 | 数值装箱封闭，Trap 后无继续执行，移动后身份与边不变 | 停世界双空间复制堆，真实跨界根测试 |
| M1 | TS 发射语义明确，VM 与 AOT 共享完成记录、文本与调用契约 | 多文件样本对拍，未支持语法定位拒绝 |
| M2 | 副作用能使特化失效，可变原型保持身份 | 局部守卫、不可变镜像，测到收益后加分代与 Immix |
| M3 | 模块求值、正则、JSON 与异步顺序可独立验证 | 按语义子集接库，声明回退路径 |

这套顺序应用 [Architecture Lens](../../docs/guide/architecture-lens/README.md) P1、P2、P4、P5、P7，分别约束合法状态、单一布局、引用所有权、边界校验和新增复杂度。

## 一、表示、调用与移动回收

### F01 · Blocker · 数值与标签的取值域相交（§3.1）

**触发与证据。** Apple arm64 上 `volatile double a=-NAN, one=1` 的 `a`、`a+one` 均实测为 `fff8000000000000`，正好等于方案的 SMI 0。`0/0` 此次为正 NaN，无法代表其他来源。`Float64Array` 和 `DataView` 可从任意 64 位字节读数，负 quiet NaN 集合包含全部四段标签。若直接 bitcast 到 `Val`，数值可能被错误分类为堆引用。由公式只能推出按 32 位槽号产生错误偏移，不能推出任意进程地址可达。对照 [tsn2_num](../tsn/rt/tsn2.h#L80) 显式归一化。

**结构解。** 唯一 `BoxNumber(F64) -> Val` 在首次进入通用值域时把所有 NaN 归一为 `0x7ff8000000000000`。覆盖常量折叠、外部读、FFI、内建、反优化、VM 与浮点槽回装。未装箱运算和缓冲区字节保持原样。禁止在证明链使用 `nnan`、`fast` 或破坏负零的假设。仅当范围证明排除 NaN 时删除归一化。对位串统一加偏移是 64 位空间的置换，仍占满所有码字。单靠 bias 无法腾出标签，指针压缩也只解决寻址。

```llvm
define i64 @box(double %v) {
  %ok = fcmp ord double %v, %v
  %bits = bitcast double %v to i64
  %c = select i1 %ok, i64 %bits, i64 9221120237041090560
  ret i64 %c
}
```

`clang -O2 -S` 实测生成 `fcmp / fmov / mov / csel / ret`，常量已驻寄存器时可再省装载。这是本机短序列，未证明跨架构全局最短。两个负 NaN 均变为 `7ff8000000000000`，`-0` 与 `+Infinity` 保持 `8000000000000000`、`7ff0000000000000`。L0 独立检查任意浮点位串装箱后均为数值，非 NaN 逐位往返，别名读取仍见原字节。

### F02 · Blocker · 空洞、单例与键没有互斥编码（§3.1）

**触发与证据。** [编码表](./proposal.md#L135-L138) 为五种状态只给四个码位。`0 in [,]` 为假，`0 in [undefined]` 为真。两者共码且无独立存在位就无法实现。`"a"` 与 `"a\0"` 若零填充且无长度会碰撞，短串同一载荷还分给了 `SymId`。同描述的两次 `Symbol("a")` 也必须保持不同身份。

**结构解。** M0 只保留规范 double、四个单例、独占空洞码和按 kind 分类的堆引用。空洞禁止逃到 JS 层，缺项读继续查原型。`PropertyKey` 独立区分驻留字符串与 Symbol 身份。SMI、短串等测到收益再引入，届时给出互斥子标签、显式长度与往返测试。`i32` 可先留在 LIR，见 [tsn 标量取舍](../tsn/docs/design-v2-ir.md#L495)。

### F03 · Blocker · Trap 让线性根与真实水位分离（§2.1、§2.3、§3.1）

**触发与证据。** `linear Root` 加 `defer pop` 通过 release 构建。共享切片水位初始 7，依次正常、除零、正常，C 侧实测如下。复现源见附录。

```text
ret=42 top=7 code=0 msg=
ret=0 top=8 code=2 msg=trap: division_by_zero in probe:probe.slow at probe.blood:14
ret=42 top=8 code=0 msg=
```

另一次除零后紧接合法 `rt_leaf(3,3)`，得到 `top=8 ret=0 code=2 then ret=0 code=0`。单个 `mut u64` 替代共享切片的对照在 Trap 后仍为 7，不能据此推断事务回滚。参见 [defer 规则](../blood/docs/guide/effects.md#L61)、[导出防火墙](../blood/compiler/llvm/ffi/cdylib_embed.blood#L16-L32)、[线性 Trap 测试](../blood/compiler/own/linear_trap_tests.blood#L29-L40)。Blood 清理自己的运行时状态，无法恢复 Vein 根、转发或卡表。错位可持续到显式重置或 VM 销毁。

**结构解。** 唯一生成的跨界模板在同一线程紧接每次受保护调用读取 `blood_last_trap_code()`，早于使用返回值、调用下一个导出、检查 JS 异常或重载根。嵌套回调同样执行。结果分 `Ok / JsThrow / FatalTrap`。前两边执行正常根协议。后一边先复制诊断，独立 PIE 直接终止，嵌入式则弃置整个隔离实例，禁止继续 JS、运行用户 finally 或再次遍历可能损坏的堆。恢复水位无法撤销半写的转发和对象头。预期资源失败走显式返回值。

### F04 · Blocker · 回调重入与借用边界冲突（§2.1、§2.3）

**触发与证据。** `sort` 慢路径以 `mut VmCtx` 或可写切片进入 Blood，比较器回到 JS 并沿另一个指针访问同一上下文。即便未发生 GC，也违反生成头文件的整个调用期间独占约束，见 [头文件生成器](../blood/compiler/emit/cdylib_header.blood#L469-L481)。独立构造的 `NoGc{epoch:h.epoch}` 在 `collect(mut h)` 后仍可读，实测新旧 `epoch` 差 1。改成 `fn token(h: Heap) -> view NoGc from { h } { h.lock }` 并在回收后读 `t.epoch`，实测拒绝 `[access] rejected live_view`。即使有真实借用，复制出的 `u32` 仍无世代信息。先消费较早的根也满足恰好一次，不能证明 LIFO。

**结构解。** 安全 API 只让外部持有根槽索引，解引用局限于从同一堆借出的短作用域，不返回可跨边界的地址。可重入慢操作先将续体和参数放进可追踪帧，返回 `CallJs` 请求，结束 Blood 借用。外层分派器运行 JS，按帧索引恢复。普通慢操作仍只调用一次。按帧回退根，`linear` 约束帧所有权，调试版核验栈顶和代次。

### F05 · Blocker · 活跃根集合与异常协议缺失出边（§2.3、§3.1）

**触发与证据。** `use(makeObject())` 的实参在调用者返回后已死，被调方若先分配再读参数，按“跨调用仍活”筛选会漏它，除非提前建立被调方根。`try { mayThrow() } catch { read(x) }` 中 `x` 只在异常边活跃。`try { return obj } finally { await p }` 的待返回对象既不在普通返回边也不在 `exc_val`。多层 finally 的新 throw 还会覆盖旧异常。参见 [tsn 完成记录及恢复种类](../tsn/src/mir_exc.rs#L3-L17)、[参数和捕获区](../tsn/src/emit_gc.rs#L3-L8)。[方案](./proposal.md#L143-L146) 混用 `root_sp/root_top`、`exc_pending/exc_has`，将弹根与跨机器帧返回混为一谈。

**结构解。** 只存 `roots_base, top, capacity`，水位用槽索引。发布前检查容量，扩容自身不得触发 JS GC。调用者发布或由无 GC 被调序言接管实参、`this`、环境和所有出边活跃的 `Val/ObjId`。返回两边均从最新基址按保存索引重载，重算派生地址，再回退。验证器拒绝旧 SSA 引用跨移动点复用。`MayGC`、`MayThrow`、`MayCallJS` 独立建模。`Normal / Throw / Return / Break / Continue` 完成记录携带值与目标，挂起时进入堆帧，finally 的突变完成覆盖旧记录。单帧回退是 O(1)，显式异常边跨 d 层返回仍需 O(d)。

### F06 · Blocker · 一张 64 位掩码无法描述完整对象图（§2.3、§3.1）

**触发与证据。** 第 65 个内联槽持有唯一引用时，`inlined_cap:u16` 允许而 `ref_mask:u64` 无位可记。把所有槽当 `Val` 又会误扫原始浮点位。`aux` 同时需要表示溢出表与身份哈希时无法无损共存。移动中的对象地址不能充当稳定哈希。只存 `shape_id` 还缺少 Shape 自身的 `proto_id`、IC、驻留表与闭包 cell 的更新规则。数组扩容的分配点可能把数组晋升，新 backing store 此时是唯一年轻子对象。只在写元素时打卡，下一次 minor 即可漏边。参见 [数组扩容屏障](../tsn/rt/tsn2_arr.h#L275-L305)、[按种类追踪](../tsn/rt/tsn2_gc_impl.h#L917-L958)、[原型更新](../tsn/rt/tsn2_gc_impl.h#L1141)。

**结构解。** 单一布局描述生成对象大小、访问器、可写引用遍历与屏障。M0 限内联容量 64，超出放受管向量，先统一为 `Val`，引入混合槽后明确 `Scalar / Tagged / Ref`。身份哈希单独存储并随对象搬迁，`aux` 按 kind 唯一解释。扩容时根住 owner 和旧存储，分配后重取地址，复制有效元素，在无安全点区发布新边与长度。按真实目标地址给 owner 的指针和批量写入区打卡。晋升时记录仍指向幸存区的边。大对象跨卡须能找到对象起点。转发表可先外置，禁止在原大小和扫描类型仍需使用时覆盖对象头。

**挂起验证。** `let x={}; let f=()=>x; await p; return f()` 在栈释放后仅由反应队列保活。用同一布局机制表示共享 cell、生成器 PC 与活槽、Promise 反应、任务队列、模块环境和原生持久句柄。登记后才弹栈，恢复前先接回根，完成后清掉失活槽。强边重写，弱表在强标记后按 ephemeron 不动点处理，IC 可直接按 epoch 作废。对照 [tsn 异步帧](../tsn/rt/tsn2_async.h#L13-L50) 和 [弱处理](../tsn/rt/tsn2_gc_impl.h#L978)。

### F07 · Blocker · 可变原型不能放进永不追踪的只读区（§2.4）

**触发与证据。** Node 24 实测 `const k={}; Object.prototype.test=k; ({}).test===k` 为真。按[静态区规则](./proposal.md#L78-L81)，直接写只读页会失败，改可写但跳过屏障则丢失静态到年轻对象的唯一边。即使原型不可写，也可能通过 `Shape.proto_id` 指向可变对象。`static_limit` 若是字节界却与槽号比较还会将动态对象误归为静态。

**结构解。** 先仅快照无动态出边的不可变数据及初始化配方，原型、模块实例和可变 Shape 状态按 realm 分配并登记。需要更快启动时用私有可写映射保持对象身份，写入仍记卡并追踪。明确 `static_end_id` 是以 8 字节计的排他上界，验证最后一个静态与第一个动态对象。区分镜像内部无需地址修补和整个 PIE 的动态绑定。模块求值保留依赖顺序、TDZ、异常和顶层 await，未证明纯的初始化留到运行时。

### F08 · Major · 地址笼与宿主分配器需要不同的生命周期（§2.3、§2.4）

**触发与证据。** 本机预留 32 GiB `PROT_NONE` 成功，头 32 KiB `mprotect` 实测 `pagesize=16384 commit=0`。这只证明一次预留和改权限成功。`u32(id << 3)` 先移位再扩宽会在 4 GiB 回绕。降到 512 MiB 后仍按理论上限发放 ID 会越过预留范围。每 512 B 一卡时满笼卡表另需 64 MiB 虚拟空间。Blood [arena_adopt](../blood/std/rt/arena.blood#L395-L417) 独立使用宿主分配器，[导出返回](../blood/compiler/llvm/ffi/cdylib_embed.blood#L6-L14) 会回退 scratch。把其中地址跨调用保留或把宿主缓冲内的 JS 引用当作已追踪都会失效。另见 [目标支持矩阵](../blood/docs/guide/ffi.md#L45-L58)，wasm32 无法直接使用 32 GiB 指针模型。

**结构解。** 单一实例拥有笼、实际容量、页提交表与释放流程，`zext(id) << 3`，预留无效槽，按实际容量扣除快照、元数据、撤离后备与大对象。先准备撤离空间，失败时在改写图之前选择原地回收或显式 OOM。宿主内存只存无引用数据或已登记的可更新根，独立统计线程 arena、外部 buffer 和进程 RSS。先支持实测原生目标，后续用页分配接口隔离 Windows 和 Wasm 的保留、增长与 Trap 差异。

## 二、无 Checker 的边界

### F09 · Blocker · 平衡括号不足以确定擦除终点（§2.2）

**触发与证据。** 对同一串 `a < b, c > (d)`，以 JS 表达式执行，`a=x=>x+10,b=2,c=3,d=4` 得 `false`。Node 24 的 `stripTypeScriptTypes` 将其擦为 `a          (d)`，以类型别名 b、c 执行 TS 得 14。下列输入的嵌套层级无法决定冒号和箭头角色，实测擦除结果已压缩空白。

| TS 输入 | 输出 |
|---|---|
| `q ? (x): T => x : y` | `q ? (x) => x : y` |
| `q ? (x) : y => y` | `q ? (x) : y => y` |
| `(x: T): (y: T) => T => y => x` | `(x) => y => x` |

TSX 中 `<T,>(x:T):T=>x` 与 `<div>{id(3)}</div>` 可以共存，tsrs `--jsx preserve --noCheck` 实测只擦前者的类型。TSX 不是原案明示承诺，若不支持应在文件入口诊断。类型里的条件、模板插值、嵌套泛型闭合和换行还要求词法上下文。真正的风险是选错 JS 表达式后仍生成可运行程序。

**结构解。** 保留一个 token 流和 JS Pratt 主干，按扩展名固定 JS、TS、TSX 模式。歧义处保存词法模式、换行、游标和诊断检查点，调用可丢弃的类型语法识别器，按合法后继 token 和上下文提交或回滚。类型产生消费区间及可选浅签名，无需构造完整类型图。缓存歧义位置结果，显式限制递归深度，超限定位拒绝。保留源区间，差分比较运行时 AST 和行为。单趟读文件可行，任意类型只用 O(1) 平衡略读的承诺应撤回。

### F10 · Blocker · 导入边由发射模式与绑定共同决定（§2.2、M3）

**触发与证据。** `m.ts` 打印 `m ran`，导出 `type Foo=number` 和 `const enum E { A=5 }`。消费者普通导入 Foo、E，执行 `const v:Foo=E.A; console.log(v)`。实测 tsrs `--module esnext --target es2022` 消除两条边并内联 5，只打印 `5`。启用 `--verbatimModuleSyntax` 后普通 Foo 导入报 `TS1484`。改为 `import { type Foo } from "./m.js"` 会发射 `import {}`，先打印 `m ran`；`import type { Foo }` 整句消失。Node 24 直接 strip 保留未标注的导入，裸 `const enum` 报 `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`。仅看声明类别、标识符出现次数或 Node 直跑都无法同时实现两种产品语义。

**结构解。** M1 明确原生支持的发射配置，建议以显式类型导入、逐文件可转译语法和确定的 ESM 规则起步。保留独立的副作用边，不能因绑定列表为空而删除它。需要经典消除时做轻量 binder，记录类型与值空间、遮蔽、值使用、重导出、合并符号和编译期常量依赖，按模块 SCC 求解后才删除运行边。无法静态决定的 ambient 或声明依赖给出诊断。用 tsrs 输出作为测试参考，不作为产品依赖。若承诺兼容任意 tsconfig，需单独验证其发射规则，不能把受限模式计作“零改动覆盖”。

### F11 · Major · 枚举、合并和字段初始化是有序执行（§2.2）

**触发与证据。** 普通数字枚举需反向映射，字符串成员没有反向映射。跨模块 `const enum` 改值可使消费方旧内联常量失效。`class C {} namespace C { export const x=1 }` 必须共用同一个值绑定，纯类型 namespace 不应制造对象。实测合法程序 `class C { y=this.read(); read(){return this.x}; constructor(public x:number){} }`，同为 ES2022，`useDefineForClassFields=true/false` 时 `new C(3).y` 分别为 `undefined / 3`。参见 [tsn 枚举与合并](../tsn/src/hir_ns.rs#L1-L24) 和 [字段与参数属性](../tsn/src/hir_class.rs#L513-L529)。

**结构解。** binder 给合并声明统一符号，HIR 发射按源码顺序执行的初始化步骤，区分定义字段和普通赋值，派生类按实际 `super()` 返回点初始化。保留常量依赖边供增量失效。分别冻结装饰器语义与求值顺序，依赖类型元数据但未提供对应能力的模式明确拒绝。把这些交给一个有模式参数的降级阶段，避免散落到 parser 和后端。

### F12 · Blocker · 入口检查不能永久证明布局与方法（§2.2、M2）

**触发与证据。** 对 `class C { x=1 }` 的实例，`f(o,k){let a=o.x; k(); return [a,o.x]}` 的回调通过 `Object.defineProperty` 将 x 换为 getter。Node 实测 `[1,9]`。只用入口 Cohen Display 的定槽读会复用旧值或跳过 getter。类似地，删字段使原型值重新可见，冻结改变写入许可，缓冲区移交使旧指针失效。[tsn §11.4](../tsn/docs/design-v2-ir.md#L614-L633) 依赖写路径限制甚至拒绝动态替换，其入口收益不能直接外推到完整 JS 语义。

**结构解。** 入口守卫只建立当前成立的事实。让可能执行用户代码的操作杀掉可变事实，在下次使用处按需检查布局、属性种类、原型依赖和缓冲状态，失败从当前操作继续通用路径，禁止从函数开头重放副作用。先保守失效，测到成本再细分版本。无副作用区仍可合并检查。类型预测负责选候选，代码生成只消费有支配关系和有效期的证明。

## 三、文本与标准库

### F13 · Blocker · UTF-8 桥会改变字符串和 JSON 键（§2.4、M1、M3）

**触发与证据。** Node 24 实测 `"😀x".length` 为 3，首码元为 `0xd83d`，`slice(0,1)` 单独保留高代理项。Blood `"😀x".len()` 为 5。探针只有当 `std.json.Value.parse` 将 JSON 文本 `"\ud800"` 解为 U+FFFD 才返回该长度，实测 `json=5 code=0`。Node 的 JSON 往返仍为 `"\ud800"`。因此键 `"\ud800"` 和 `"\ufffd"` 可在解码时合流，事后无法恢复。[std.json](../blood/std/json/doc.blood#L39-L40) 默认替换，Reject 只会把合法 JS 输入拒绝。对照 [tsn 字符串](../tsn/rt/tsn2_str.h#L4-L25)。

**结构解。** M1 确立按 UTF-16 码元计长的 `JsString`，首先支持平坦 `u16`，Latin-1 是可选紧凑表示，rope 后加。比较、哈希、索引、切片都按码元，迭代另设码点游标。I/O 按各 API 指定的有损或严格规则转码。JSON 从原始 token 区间直接解码转义到码元，键与值统一处理，序列化孤立项写转义。只在已证明语义等价的输入上复用 std.json。另验重复键、负零、数字格式、属性枚举和 reviver 顺序。

### F14 · Blocker · 匹配策略与索引单位同时不同（M3）

**触发与证据。** 用快照 `pkg/regex` 编译两个 `Matcher.compile(..., word: false)`，执行 `regex.find` 后实测 `hi=2 lo=4 code=0`。前者是 `a|ab` 在 `ab` 的结束，后者是 `x` 在 `😀x` 的开始。Node 24 对应为 1、2。`/(.)/gd` 首次捕获半个代理对，范围 `[0,1]`，`lastIndex=1`；加 `u` 后范围 `[0,2]`，`lastIndex=2`。仅换算 UTF-8 边界无法表达半个码点。[Blood 正则契约](../blood/pkg/regex/README.md#L30-L43) 还规定默认 DFA 最长优先，Pike 首选分支，部分 PCRE API 预算耗尽返回未命中。

**结构解。** 先用 JS 语法层确定 flags、分支优先级和捕获语义。仅将可证明等价的字面量或受限模式交给 Blood，优先复用预过滤。通用路径用码元游标，`u/v` 下组合有效代理对，全部位置和 `d` 捕获仍返回码元。`g/y` 成败、超界重置与空匹配分别测试，`exec` 的零长成功不自行前进，迭代算法按 `AdvanceStringIndex` 前进。使用可报告预算耗尽的接口，不能把资源失败当作无匹配。M3 之前若缺通用实现，列出支持域与拒绝样本。

## 四、构建、启动与 Oracle

### F15 · Major · 体积下限通过，启动门槛缺少计时边界（§1、§2.1、§2.4、M1）

**触发与证据。** 新进程执行一次调用后直接 `write` 12 字节。`posix_spawn` 前到父进程首次读到输出，用 `CLOCK_MONOTONIC_RAW`，四种程序轮转，各预热 5 次后取 101 次，第 51 和 96 个次序统计量。每次校验输出长度和退出码。各产物均由 `otool -hv` 确认为 arm64 PIE。

| 最小可执行文件 | strip -x 后字节 | p50 ms | p95 ms |
|---|---:|---:|---:|
| C 直接输出 | 33,464 | 1.757 | 2.090 |
| Blood XOR 叶函数 | 50,152 | 1.776 | 2.111 |
| XOR 加显式 enter，输出后 leave | 118,216 | 1.910 | 2.328 |
| Blood 共享切片慢路径，正常返回 | 50,656 | 1.843 | 2.321 |

`leaf.a` 441,304 B，`slice.a` 444,064 B。单独链接 F14 两个实际正则查询的程序为 730,240 B，可见功能可达性很重要。不能把各程序大小相加。最小库没有击穿 1 MB，完整 Vein 尚未验证。这里是文件缓存预热后的新进程首输出，包含调度与管道，未清系统页缓存，未测真实 VM 初始化，也无法归因两次中位数的细小差值。连 C 基线都超过 1 ms，不能认定 std-store 独自导致超标。

**结构解。** 同机分列新进程到首输出、入口到首条用户代码、首次使用库的延迟，保留配对基线与分位数。统一 §1 的 1.5 MB、M1 的 1 MB 以及 §2.4 的 0.5 ms 所指产物和时钟。发布基准必须真实走 VM 建立、内置访问和 JS 输出，并保留链接 map，防止整段被删除。

**启动顺序。** 建立宿主上下文和根区后即可调用导出，按 F03 立即查 Trap。`blood_thread_enter()` 可在外部线程第一次调用前主动挂退出钩子，内存仍按需获得。上述叶、慢路径、JSON 与正则探针都未显式 enter 且成功。需要提前释放时，在该线程最后一次调用完成、无活动 Blood 帧后执行 `blood_thread_leave()`。默认按需挂钩并在线程退出时清理，见 [嵌入 ABI](../blood/compiler/llvm/ffi/cdylib_embed.blood#L6-L14) 和 [线程 API](../blood/compiler/llvm/ffi/cdylib_embed.blood#L150-L163)。

### F16 · Major · 防火墙成本与 L0 指标混淆（§2.1、§4.1）

**触发与证据。** `otool -tvV` 实测 XOR 叶函数保存 32 B，调用 `__blood_trap_guard_reset` 后 `eor`，没有 setjmp。共享切片函数先保存 80 B 再 `sub sp, sp, #0x280`。[编译器有纯叶豁免](../blood/compiler/llvm/unit/export.blood#L1264-L1288)。[tsn 的 29,542 ms](../tsn/docs/design-v2-ir.md#L673-L677) 统计全部出线工作，没有测 Blood 边界单价。动态调用比例本身不能推出 20–50 倍退化或小于 0.05% 的均摊开销。原始 IR 的 `call` 也可能是会消失的 intrinsic，后端反过来可能插入辅助调用。

**结构解。** 保留热内联，在真实对象访问、回调、分配负载上计数各类调用，配对测有无跨界的增量周期并按总耗时归一。L0 同时检查语义上的禁用外部目标、优化后机器码与实际分配计数。`@budget` 只证明受计量的 Blood 分配，不能代替外部堆和生成代码验证。

### F17 · Blocker · 全搬移测试可能放过坏写屏障（§4.2、M0）

**触发与证据。** 先晋升 A，再让 A 成为年轻对象 B 唯一持有者，跳过标卡。若每次回收从所有根重扫全堆，仍能找到 B，坏屏障存活。若每次都搬光，真实留存、晋升、卡清理、行洞复用也未必发生。[L1 动作集](./proposal.md#L175-L180) 没有挂起、重入、静态根、扩容、部分失败，无法证明对应变异可达。毒值可被当作普通数，旧址也可被重用，下一次读取不保证失败。minor 后未收集的老垃圾不等于泄漏。

**结构解。** 独立图只保留稳定身份、值、强弱边、根所有者及挂起状态，每步观察真实读取、别名、异常和句柄有效性。真实 minor 必须只用生产路径找边，独立全图扫描仅在事后校验，不得补救。分三条执行轨道，共用同一可重放逻辑历史。

| 轨道 | 最短构造历史 | 校准故障与观测 |
|---|---|---|
| 全搬移 | 双入边 → 仅异常边引用 → 回调扩根 → 搬移 → catch 或 resume | 漏第二入边、错用旧基址、漏重载，校验每条边的目标身份与地址代次 |
| 真实分代 | 晋升 → 扩容并发布新向量 → 跨卡写 → 连续两次 minor → 删除最后强根 → major | 漏 owner 屏障、清卡过早、晋升漏记、静态边界偏一，分别检查存活和最终释放 |
| 生命周期及故障 | 共享 cell → 挂起 → 队列独占 → 重入或取消 → finally，另在发布前耗尽空间、在移动中 Trap | 漏队列根、重复释放、继续使用中毒实例，观察完成记录、根水位和终止状态 |

再用确定性布局夹具打到第 64/65 槽、跨 block、行洞重用和大对象释放。将“零泄漏”限定到清空外部根并完成 major 后的明确保留集合。M0 接真实 clang 调用者，不能只在 Blood 内部测抽象图。

### F18 · Major · 一例一编与缓存失效都会破坏对拍（§2.5、§4.3）

**触发与证据。** 同机串行 `clang -O2`，每轮改常数，丢弃两轮后取 11 次中位数。单个加法函数加 `main`，编译到对象 29.95 ms，编译并链接 59.11 ms。64 个函数相应为 37.54 和 66.80 ms。单例串行约 17 次链接/秒，1,000 例仅这一步按中位数外推约 59 秒。空 main 未调用这些函数，链接可死剥离，此数据仅说明工具启动与小输入成本。常驻 Node 无法抵消它。另按[提案缓存键](./proposal.md#L91)仅含签名和预测摘要，`return x+1` 改 `x+2` 可以命中旧代码，跨模块枚举和内联也会污染结果。

**结构解。** 将 32–128 个独立函数聚到一个可达分派入口，按运行时 case ID 调用，按例建立新 realm 或新进程，失败拆分并以单例原生重放。每例仍跑要求的 O2 与压力模式，保留独立的非压力对照。按整轮吞吐与尾延迟选批量。构建缓存直接散列最终规范化 IR 及实际消费的 ABI、目标、工具链、选项、布局和外部依赖摘要，链接键另含运行库与快照。用只改函数体、跨模块常量和内联方三组样本比较冷构建与增量产物行为。

### F19 · Major · 三方结果不能唯一定位根因，异步时序尚无权威（§4.3、M3）

**触发与证据。** Node 24 对同一顶层程序依次登记 `process.nextTick`、`Promise.resolve().then`、`queueMicrotask`，实测 CJS 输出 `tick promise micro`，ESM 输出 `promise micro tick`。守护进程把所有案例包装在同一种回调中就改变了起始上下文。VM 与 AOT 共享 Runtime，若二者都错误替换代理项，差异无法定位到前端。即使三者 stdout 相同，`-0`、NaN、空洞、别名、未捕获异常和未决任务仍可能不同。Blood 的 `MemFs` 不会自动接管外部 Node 进程，见 [子进程边界](../blood/std/sys/process.blood#L1-L9)。

**结构解。** 固定 Node 补丁版本、入口类型、TS 发射选项和宿主条件。纯 JS 用新 realm，模块与进程行为用真实独立入口。TS 用指定发射器生成 JS 后交给 Node，另设原生 strip 子集。记录结构化值、完成种类、同步副作用、任务入队与执行、拒绝事件及退出状态。用可重放输入控制时钟、随机数和外部 I/O 就绪，保留各引擎自身的微任务语义。约束未指定顺序用允许的偏序，不强求偶然的墙钟次序。逐轮检查 nextTick、Promise、微任务、timer、poll、check 和回调重入，设置有限步数与静止条件。外部进程使用临时工作目录及显式资源限制。差异矩阵只给排查优先级，补上未优化 MIR、AOT 非压力与压力交叉复跑。

### F20 · Minor · 收缩与变异结论强于工具证据（§4.2）

**触发与证据。** [shrink.blood](../blood/pkg/verify/shrink.blood#L3-L10) 明示 ShortLex 严格下降是启发式，预算未耗尽也不保证全局最短。[break_gate](../blood/pkg/verify/break_gate.blood#L36-L65) 将 `Proof.Violated` 转换为 `Caught / WrongFailure / Survived`，不绑定失败身份时其他错误也可能被算作击杀。固定五个开关全过仍不覆盖生产路径上的其余变异。

**结构解。** 按 [Oracle 准则](../../docs/guide/oracle-testing/README.md#L48-L67) 每个变异先证明干净版本通过和目标路径命中，再绑定 op、kind 及首个失败检查点。记录固定与探索 seed、原始历史、收缩后合法历史、预算、工具版本、生成器配置和 `bt1_`，重放时校验同一违约。明确区分采样、有限边界验证和证明，存活变异按缺口分类，不能靠改阈值消除。

## 附录 · 最小复现

### 共享根与真实静态库

在空临时目录执行下列脚本。C 仅作外部 ABI 观察器。刻意在 Trap 后再次调用，验证 TLS 记录寿命，生产协议应按 F03 停止。仅取 `probe.blood` 前三行构建即为叶函数对照。

```sh
cat > package.blood <<'EOF'
Package {
    name: "probe"
    src: "."
    ffi: Ffi { symbols: ["rt_*"] }
}
EOF
cat > probe.blood <<'EOF'
namespace probe;
@export("rt_leaf")
pub fn leaf(a: u64, b: u64) -> u64 { a ^ b }
linear struct Root { slot: u64 }
fn pop(mut top: [u64], move tok: Root) {
    let Root { slot } = move tok
    top[0] = slot
}
@export("rt_slow")
pub fn slow(mut top: [u64], ok: u64) -> u64 {
    let tok = Root { slot: top[0] }
    top[0] = top[0] + 1
    defer pop(mut top, move tok)
    42u64 / ok
}
EOF
cat > check.c <<'EOF'
#include "slice.h"
#include <stdio.h>
int main(void) {
  uint64_t top=7;
  for (int j=0;j<3;j++) {
    uint64_t ret=rt_slow(&top,1,j!=1);
    printf("ret=%llu top=%llu code=%d msg=%s\n",ret,top,blood_last_trap_code(),blood_last_trap_msg());
  }
}
EOF
/Users/dio/.blood/bin/blood build probe --release --emit staticlib --emit-header slice.h -o slice.a
clang -O2 -Wl,-dead_strip check.c slice.a -o check
./check
otool -tvV check
```

F15 的输出版本将循环换成单次 `rt_slow(&top,1,1)`，检查返回 42、水位 7、Trap 为 0 后 `write(1,"Hello World\n",12)`。叶函数用 `rt_leaf(6,3)` 检查返回 5。显式线程组在调用前 enter、写出后 leave。统一 `strip -x -o program.strip program`，`wc -c program.strip` 计实际文件字节。F18 的 clang 探针固定一个返回零的 `main` 和 N 个 `i64(i64)` 加常数函数，分别执行 `clang -O2 -Wno-override-module cases.ll -o cases -c` 及将 `-c` 换为 `-Wl,-dead_strip` 的链接版。

### 正则及 JS 对照

在临时 workspace 中复制快照 `pkg/regex`，保留该目录层级，应用通过 Path 依赖引入并授权 `rt_rx`，用同一 release staticlib 流程导出以下函数。C 取返回值的十位与个位，紧接着检查 Trap。实测返回 24。

```blood
namespace rxprobe;
@export("rt_rx")
pub fn rx() -> u64 {
    try {
        let a = regex.Matcher.compile("a|ab", word: false)?
        let b = regex.Matcher.compile("x", word: false)?
        let hi = match regex.find(a, "ab") { .Some(s) => s.hi, .None => 9u64 }
        let lo = match regex.find(b, "😀x") { .Some(s) => s.lo, .None => 9u64 }
        hi * 10 + lo
    } catch { _ => 99u64 }
}
```

```js
const s = "😀x"
console.log(/a|ab/d.exec("ab").indices[0], /x/d.exec(s).indices[0])
for (const re of [/(.)/gd, /(.)/gud]) {
  const m = re.exec(s)
  console.log(JSON.stringify(m[0]), m.indices[1], re.lastIndex)
}
console.log(JSON.stringify(JSON.parse('"\\ud800"')))
```

### 完成评审的判据

先在同一原生程序里组合 F01、F03、F04、F05 的边界，再用 F17 校准独立模型。M1 的用例清单应包含 F09–F14 的判别输入，完整库能力按阶段单列，未支持项单列失败或预期诊断。只有执行域、观测点和参考语义固定后，才有可比较的通过率和性能数据。
