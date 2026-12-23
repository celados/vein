---
type: Review
title: Vein v2.0 契约内终审与实证压力测试
description: >
  逐项复核 F01–F20，以 Blood 静态库、clang、Node 与 tsrs 验证异常根、对象布局、文本、模块与异步缓冲区的边界。
resource: ./proposal.md
version: "2.0"
verdict: request-changes
generated: { by: codex/gpt-6.3-astra, at: 2026-12-23T14:29:06+08:00 }
tags: [vein, blood, typescript, runtime, gc, oracle-testing]
---

# Vein v2.0 契约内终审

**结论为 request-changes。保留 T1–T6。** 先改 M0 的异常根与回收协议。照现文在同帧 catch 前弹根，一次普通调用即可覆盖仍需使用的对象。即使不发生任何原型篡改，基类构造期间也能调用子类方法并观察到尚不存在的字段。即使只测显式 Unicode 正则，Blood 也会在合法输入上静默返回错误的未命中。

评审基准为[方案 v2.0](./proposal.md)（内容摘要前缀 `ea8cd0f19eac`）及[首轮记录](./proposal.review.md)。本轮归并为 **7 个 Blocker、4 个 Major、1 个 Minor**。Blocker 会破坏安全不变量、产生可复现的错误语义或使承诺的程序无法链接。Major 表示适配或验收规则仍待明确。分级针对设计，未发现可执行的 Vein 成品。

- **实测**使用 Darwin arm64、Apple clang 21 `-O2`、Blood 0.0.19 `54f5e63e`（store `c0ae8ad1`）、[Blood 源码](../blood/README.md) `d45bee7` 的正则包、Node 24.24.0、tsrs 7.1.0-rc.5。编译器自带 std 与源码快照不是同一个提交。默认 PATH 的 Node 为 26，探针显式选用 24。
- **模型**为独立的 clang 小程序，以槽、对象身份和转发表模拟文中的规则，能否决错误规则，不能证明未来的 Vein 会触发同一故障。其余明确为源码分析或推演。对照 [tsn](../tsn/README.md) `ad12fcb8`，未重跑其库表。
- **产品边界**按 §2.2。孤立代理项替换、默认 Unicode、严格模式、封存、禁动态代码、可擦除 TS、去 SMI 与零同步重入均接受。以下样本只要求支持契约内行为，或在拒绝点给出确定性诊断。

## 首轮闭环账本

“闭合”仅表示首轮反例已有足够明确的结构解。“部分”表示原风险仍有一条可达路径，或门禁缺关键前提。“未闭”表示现有规则本身会导向冲突。13 个原 Blocker 中 5 项闭合，7 个原 Major/Minor 中 3 项闭合。

| 原项 | 判定 | v2.0 依据与残余 |
|---|---|---|
| F01 Blocker | 闭合 | §3.2 唯一装箱门禁。实际 LLVM 262,144 样本零错误，见附录。 |
| F02 Blocker | 闭合 | `FFF9/FFFA/FFFB/FFFC` 分域，字符串、Symbol、hole、TDZ 互斥。ID 耗尽须在回绕前失败。 |
| F03 Blocker | 闭合 | §3.1 立刻读 TLS，Trap 终止。实测水位 8、code 2、退出 101，无继续执行。 |
| F04 Blocker | 闭合 | T1 消除原同步回调别名路径。16 B 结构体返回可行，跨导出借用和闭包身份见 R10。 |
| F05 Blocker | 未闭 | §3.6.1 增补异常边，§3.6.4 却在本帧处理前撤根，见 R01。 |
| F06 Blocker | 部分 | 去掉单掩码与增加数组双卡只解决局部，仍缺扫描布局、晋升边、弱边和 LOS，见 R02–03。 |
| F07 Blocker | 部分 | 静态上界和外置强根方向正确，补丁的缺席状态、依赖失效与只读串附表见 R05、R07。 |
| F08 Major | 部分 | 先扩宽再移位已修。笼外 LOS 如何寻址、实际容量、撤离失败和导出 scratch 见 R02、R10。 |
| F09 Blocker | 闭合 | §3.4 回溯语法识别替换平衡略读。按后缀选择 JS/TS，检查点含词法模式和换行，首轮歧义串保留作回归。 |
| F10 Blocker | 部分 | 两种 type 导入的副作用边正确。普通导入的拒绝仍要链接期值导出检查，见 R09。 |
| F11 Major | 闭合 | T4 排除有运行时代码的 TS 专属语法，固定标准字段初始化顺序。实例布局另见 R04。 |
| F12 Blocker | 未闭 | 禁回写不足以证明已完成初始化，也不证明方法唯一，见 R04–05。 |
| F13 Blocker | 部分 | 接受 USV 合流。合法串的半码元位置、比较和 JSON 转义仍缺适配，见 R07–08。 |
| F14 Blocker | 未闭 | Pike 分支优先级修正成立。显式 /u 仍有实测错配，见 R06。 |
| F15 Major | 闭合 | §1.1 区分进程内与首输出时钟，明确产物。完整 Vein 尚无成绩。 |
| F16 Major | 部分 | §3.1 区分纯叶和受保护导出。§3.6 将内存标志检查等同一条机器指令，见 R01、R12。 |
| F17 Blocker | 部分 | §4.2 三轨正确，M0 只有复制堆却要求真实分代轨通过，见 R11。 |
| F18 Major | 部分 | 函数体与内联依赖已加入键。外部布局、工具链、快照和批量隔离见 R11–12。 |
| F19 Major | 部分 | 四路和 ESM 入口已明确，缺 T3 参考适配、模块执行上下文与异步可重放顺序，见 R09、R11。 |
| F20 Minor | 闭合 | §4.2 绑定操作、失败类别及首个检查点，不再声称全局最短。重放须保持相同违约。 |

## M0 必须先定的安全契约

### R01 · Blocker · 同帧异常处理仍需拥有本帧根

[§3.6.1、§3.6.4](./proposal.md#L171-L183) 将本地跳转和离开函数合并成一次回退。最小例为 `const x = {}; try { fail() } catch { allocate(); return x }`。异常边活跃并集计算再精确，若 `roots_top = frame_root_base`，后续调用仍可复用 x 的槽。

**模型实测。** 根槽初值 [7,9]，帧基址 1，top 2。模拟处理器再压 11，将所有活根搬到旧 ID 加 100 的位置，退出子调用。保留本帧得到 109，按 §3.6.4 提前回退则槽内为 111 且已不在活跃区。Node 另测 `try { return {x:4} } finally { await 0; try { throw 9 } catch {} }` 返回对象的 x 为 4，`try { throw 1 } finally { await 0; return 2 }` 返回 2。递归溢出后最近的 catch 能取得本帧对象值 9 和 RangeError。

**修订。** 区分帧基址、本帧常驻槽末端和每一处理器的临时槽水位。先检查 Blood Trap，再区分正常与 JS 异常。把 `exc_val` 迁入受保护的处理器参数后清 pending，按最新基址重载活值，本地处理只释放已死临时区。只有离帧时恢复基址。finally 保存 `kind/value/target`，正常完成延续旧记录，突变完成替换它。挂起前发布堆帧、反应和根，恢复后再撤旧根。参考 [tsn 的两类异常边](../tsn/src/mir_exc.rs#L3-L17)。每次 MayGC 后重算派生地址，检查所有出口水位。

**栈边界实测。** clang 对含 2048 B 逃逸局部数组的入口在用户比较前先 `stp … [sp,#-32]!`、`sub sp,sp,#2064` 并写栈。检查 `__builtin_frame_address(0)` 已晚于序言。读取上下文内的异常位在样例中生成 `ldr/cmp/csinc`。单个条件分支可以是目标，不能承诺整个检查只有一条 cbnz。限制并校核优化后的最大帧和未检查调用链，含叶子、Blood 防火墙及库内嵌套。大帧外移，在调用前留下可证明的栈余量。根容量用 `K <= cap - top` 安全检查，预备无需分配的溢出路径与异常根。压测原生栈与根栈分别先满、catch 再分配和 finally 再抛。根栈扩容失败要与递归溢出区分。

### R02 · Blocker · ObjId、LOS 和扫描器缺一份共同布局

[§3.2](./proposal.md#L130-L134) 唯一的对象解码为 `base + (zext(id) << 3)`。[§3.6](./proposal.md#L175-L180) 将 ≥8 KiB 对象移到“外置区”。若只在移动空间之外、仍在笼内，公式可用。若是任意宿主地址，公式无法表示。只写“不移动”也没有处理对象指向年轻代的边。

**最小历史（推演）。** 建一个 9 KiB 引用数组，末槽写入唯一年轻对象，连续两次 minor。若 LOS 不参加记忆集，第一次即可漏边。若清卡后仍有幸存年轻对象，第二次漏边。再把数组缩到 6 KiB，它仍跨 12 张 512 B 卡，单凭脏卡地址不能找到混合槽对象的类型和起点。晋升产生的老到年轻边不一定经过用户写屏障。M0 复制堆也必须更新可达 LOS 内部指向被搬对象的槽。

**修订。** 最省事的做法是笼内独立非移动 LOS，只有无引用字节块在笼外。用同一布局生成大小、强弱槽遍历、重写、访问器与屏障，覆盖 Shape 原型、扩展向量、捕获 cell、模块和异步帧，明确 IC 与驻留表按转发更新或失效。先给 LOS 用脏对象集合，小对象卡用起点索引或按对象记脏。晋升、批量复制和连续 minor 保留仍含年轻边的记录。哈希身份不能依赖可变 ObjId。容量按实际笼、提交页、静态区与撤离后备核算，移动前保证目标空间，失败在改图前报告。验收 64/65 槽、8191/8192/8193 B（按对齐后的分配尺寸判断）、跨卡、双入边和局部撤离。

### R03 · Blocker · 字节块不移动仍须证明谁持有它

[§3.6.2](./proposal.md#L175-L177) 给出弱单链和计数，未写强边、重写阶段与取消完成条件。Node `--expose-gc` 实测仅持 `new Uint8Array(new ArrayBuffer(8),2,4).subarray(1)`，GC 后仍能写 42，byteOffset 为 3，buffer 长度 8。移交后视图长度为 0。另一可调整缓冲从 8 缩到 4 再长回 8，偏移 2、长度 4 的视图长度为 4→0→4。地址恒定也不能永久缓存区间。

**模型实测。** 弱链 1→2→3，1 只由子视图持有，2 仅在 minor 位于非收集区，3 有两个请求且第一个刚结束。模拟转发 i→i+4。完整收集只释放 2，minor 不释放任何头，两个根变为 5、7。分别移除视图强边、跳过重链、把第一次完成当最后一次，得到额外释放 1、弱链头仍是 1、额外释放 3。这里只观察标记与释放决策，不解引用旧地址。

**修订。**

1. 所有 TypedArray、DataView、子视图直接强持可重写的 buffer 头，记录偏移与长度模式。视图之间不必互保。每次跨可执行 JS 的边后重查 detached、大小与有效范围。
2. 先完成强可达闭包和必要的弱映射不动点，再处理弱析构链，最后复用旧空间。复制时按转发表重链，未转发的收集区头释放一次。minor 保留未收集老头，major 按标记存活并修正局部撤离。若转发覆写 next，改用不移动的外部记录保存弱头槽、链与字节所有权。移交后清除旧头所有权，避免双释放。外置字节计入 GC 压力。
3. 请求以稳定的请求 ID 和代次持有可重写根，先登记再提交，失败回滚。每个请求单独完成，取消请求不等于底层停止访问。收到最终完成或取消确认才释放一次，交给回调前先转交强根。检查并发子视图、部分写重试、重复或迟到事件、关闭和提交失败。活跃期间 transfer、detach 和使区间失效的 resize 统一受控。共享或并发写不能证明独占时复制。
4. [Poller](../blood/std/sys/poll.blood#L1-L15) 报告 fd 就绪，仅注册 token 不表示内核持有字节指针。按后端实际借用时长管理请求。异步字符串写同样需要稳定存储，移动的 JsString 仅有活根仍会换地址。

## 对象语义与静态快照

### R04 · Blocker · 类族、已初始化字段与方法目标是三件事

[§3.3](./proposal.md#L138-L144) 以一次 Cohen Display 校验承诺整函数永久定槽和内联。以下 JS 没有动态改写声明字段的描述符，也没有篡改原型。

```js
let escaped
function read(o) {
  return [o.m(), o.x, o.y, "y" in o, Object.hasOwn(o, "y"), Object.keys(o)]
}
class A {
  x = 1
  constructor() { escaped = this; this.extra = 7; console.log(read(this)) }
  m() { return "A" }
}
class D extends A { x = 2; y = 3; m() { return "D" } }
console.log(read(new D()))
class E extends A { y = (() => { throw 5 })() }
try { new E() } catch {}
console.log(read(escaped))
```

**Node 实测。** D 早期为 `["D",1,undefined,false,false,["x","extra"]]`，完成后为 `["D",2,3,true,true,["x","extra","y"]]`。E 失败后仍可读到 A 的 x 和 extra，y 永远缺席。另测 `class B { constructor(){return {b:1}} } class C extends B { c=2 }` 得到含 b、c 的对象，`instanceof C` 为假。重复求值 `v => class { m(){return v} }` 得到的两个类调用同一段代码却分别返回 1、2。

**修订。** 将不可变 Layout、构造期间的属性存在性与顺序、尾部 Shape 分离。保留固定前缀空间，初始化逐步 DefineOwn，缺席时照常查原型，枚举看实际创建顺序。只在完整布局已证实时进特化入口，构造中逃逸、异常残留和替代返回对象走通用路径，禁止事后给替代对象伪造品牌。派生类同名公有数据字段复用基槽，重定义不另排顺序。新增声明槽在完整继承前缀内，动态尾部独立扩展、删除、换描述符或退字典都不得移动前缀或清除封存策略。派生访问器、方法与字段同名冲突需按真实查找结果退通用。私有名按声明身份隔离。

Cohen Display 证明子类型。只有整个候选集的目标唯一且闭包环境正确才直调，否则按实际类分派，沿用 [tsn §11.2–11.3](../tsn/docs/design-v2-ir.md#L602-L610) 的初始化前缀和 vtable 思路。`@dynamic` 子类和 Proxy 不可凭原型进入封存路径。正常值写入跨回调仍会变，不能复用旧值或从擦除的 TS 注解永久推定槽类型。

### R05 · Blocker · 写权限取决于实际接收者，静态原型也有动态依赖

**Node 实测。** `o={}; o.toString=4; Object.defineProperty(o,"valueOf",{value:5})` 成功，内置原型不变。`Reflect.set(Object.prototype,"toString",6,q)` 返回 true 并在普通 q 上建属性。另取 `p={x:1}; a=Object.create(p)`，同一读点先得 1，在 p 上重定义 x 为返回 8 的 getter 后得 8，a 没有任何自有写入。`Array.prototype.myFn ??= ()=>7` 前后，hasOwn 和 ownKeys 从缺席转为存在。最后一例仅测试 [§3.3.3](./proposal.md#L145-L147) 明列的启动例外。

**推演。** 若按查找命中的 holder 拒写，普通对象会被误拒。若只拦三个慢写原语，快速已有槽写、写 IC、反射转发或批量定义可能绕过同一策略。只重验接收者 shape_id 无法说明原型上的旧命中或未命中仍成立。预装 EXT_ROOT_SLOT 且默认 undefined 会让未执行的模块提前贡献一个键。PROT_READ 触发的进程故障也不符合 TypeError/70。

**修订。** 统一实现查找起点、holder、Receiver 和最终 DefineOwn 目标。继承可写数据属性在实际接收者上创建，setter 用原 Receiver，defineProperty 只处理自身。封存权限在最终目标上判定，覆盖类原型与实例的受保护键、Symbol、删除、换原型、freeze/seal 和所有批量入口。快写仅接受已证明可写的自有数据槽，拒绝为受保护写填 IC。动态 IC 初期只缓存自有槽，原型和负查找留慢路径或验证整链版本。

只读镜像只能含镜像内不可变边或索引，禁止任一可搬移代的直接边。每个 realm 的补丁表显式区分 absent 与已安装的 descriptor，按模块执行顺序发布，在 GC 直接扫描并重写所有值和 getter/setter，更新原型依赖版本。直接根表若每次 minor 都扫描，无需给只读页打卡。动态载体若为老对象则按普通写屏障处理。启动例外限授权位置、实际内置身份、键与操作，不能因源码中某处出现字面量就放开全程序同名写入。验收跳过分支、初始化抛错、继承遮蔽、安装前负缓存、连续两次 minor。

## 文本与库适配

### R06 · Blocker · 显式 Unicode 下正则仍会静默错配

按 [§3.5](./proposal.md#L156-L167) 直接编译 Pike 与 PCRE，Node 全部显式加 u。Blood 以 UTF-8 字节返回范围，Node 用 d 取 UTF-16 范围。下表用命中与否或各自单位显示，避免把偏移换算误判成错配。所有调用的 trap 均为 0。

| 输入 | Blood 实测 | Node 24 实测 |
|---|---|---|
| Pike `a\|ab` 对 ab，x 对 😀x | [0,1]、[4,5] | [0,1]、[2,3]，换算一致 |
| Pike `a*` 对 a，批量查找 | 1 项 | matchAll 为 [0,1]、[1,1] |
| Pike `(?m)^x` 对 a + 换行 + x | LF 命中，CR、U+2028、U+2029 均失配 | 全命中 |
| Pike `.` 对 CR，`\s` 对 U+FEFF | 命中、失配 | 失配、命中 |
| Pike `(?i)\w` 对 é、汉，`\d` 对 ٣ | 均命中 | 均失配 |
| Pike i 下 k/K、s/ſ、σ/ς、ß/ẞ、i/İ、i/ı | 前四命中，后两失配 | 一致 |
| PCRE `(?=.).` 对 😀、`(.)\1` 对 😀😀、`(?i)(k)\1` 对 kK | [0,4]、[0,8]、[0,4] | [0,2]、[0,4]、[0,2]，换算一致 |
| PCRE `(a\|(b))\2c` 对 ac | 无匹配 | [0,2]，捕获 2 未参与，反向引用匹配空串 |

末例的分支符为正则 alternation。源码 [pcre_match_backref](../blood/pkg/regex/pcre/atoms.blood#L328-L341) 对缺失端点直接 Miss。[Pike 批量 API](../blood/pkg/regex/pike.blood#L396-L435) 主动压掉相邻空匹配。[PCRE 选项](../blood/pkg/regex/pcre.blood#L278-L306) 没有 JS 未参与组模式。实测也表明不能仅凭源码的 byte-oriented 描述推定所有 Emoji 匹配都错。

**修订。** JS 语法先解析，按引擎能力选择路径。明确 JS 的四种行终止符、dotAll、字符类与补集、词边界及 iu 折叠，不能将 Unicode 字符库的默认集合直接等同 JS。对可能未参与的反向引用在包内增 JS 模式或走已证等价路径，单靠结果后处理无法恢复未命中的分支。尚未支持的模式要在编译或动态构造时给明确诊断，并计为覆盖缺口。PCRE 只走 try_*，保留预算异常。

**游标实测。** `/(?:)/gdu` 对 😀x 从 lastIndex 0、1、3、4 执行一次，得到 (index,lastIndex) 分别为 (0,0)、(0,0)、(3,3)、(未命中,0)。matchAll 的位置是 0、2、3。用单次从指定位置查找，y 额外验证锚定。exec 成功写结束索引，零长不自增，g/y 失败清零。全局迭代算法在空匹配之后自行 AdvanceStringIndex，不剥离前文重搜。覆盖可覆盖的 exec、Symbol 协议及 lastIndex 转换时的 JS 效应。

### R07 · Major · UTF-16 游标有一类位置没有对应字节边界

**实测。** 😀x 长度 3，charCodeAt(0/1) 为 55357、56832，codePointAt(1) 为 56832。用 Node 的 `slice(...).toWellFormed()` 作为 T3 的输出参考，slice(1) 得到 �x，slice(0,1) 为 �，slice(1,1) 为空。`"😀" < "\uE000"` 为真，UTF-8 字节比较符号却为正。T3 没有放弃 UTF-16 字符串关系比较。

**修订。** 将位置表示为标量起始字节与是否处于代理对中间。先在码元域裁剪，再将非空结果两端的残半各替换一次。数值观察保留码元，迭代和正则另选标量规则，关系比较遵循码元顺序。每 64 B 记录前一合法标量起点及此前的码元数，二分后局部扫描。覆盖 61、62、63 个 ASCII 后接 Emoji 以及反向映射。只读字面量不可惰性写入索引指针，快照预建或使用按静态 ID 的旁表，动态串附表按 R02 管理。补充 `fromCharCode`、字面量和 JSON 都在完整结果边界合并成对转义后再做 USV 归一。

### R08 · Major · JSON 的原始 token、解码值及单文档完成是不同契约

**Blood 实测。** JSON 文本 `"\uD83D\uDE00"` 的 `as_str_raw()` 长 12，`as_str()` 长 4。`{"a":1,"\u0061":2}` 经 `field("a")` 得 1，Node 得 2。`"x"{}` 直接 as_str 成功读取 x，Node 抛 SyntaxError。`as_f64()` 对 -0、-0.0 保留符号，1e-400 得 0，9007199254740993 舍入到 9007199254740992，与 Node 相同。但 1e400 走 Blood 的失败分支，Node 得 Infinity。库对流式输入的行为符合其 [Cursor 说明](../blood/std/json/cursor.blood#L1-L15)。

**修订。** 用 [next_doc](../blood/std/json/cursor.blood#L1276-L1294) 取且只取一个值，外层再验 at_end。按源序遍历字段，解码并 USV 归一后，按 CreateDataProperty 写入，重复键保留首次位置和最后值，`__proto__` 是自有数据键。键用 [key_str](../blood/std/json/cursor.blood#L209-L225)，值用 [as_str](../blood/std/json/cursor.blood#L811-L838) 或等价直接解码，只在无转义且借用期成立时传原片。合法数字溢出与语法错误分开处理，另测负溢出和 [深度 128](../blood/std/json/dom.blood#L137) 边界。reviver 等整棵树建好并结束所有借用后再运行。

## 单文件前端与执行边界

### R09 · Blocker · 文件内擦除可以独立，链接诊断与模块求值不能省略

**tsrs 实测。** 相同消费者 `import { X } from "./m.js"; export const use=(x:X)=>x`，开启 T4 的四项开关、ES2022、esnext、bundler。仅将 m.ts 的 `export type X=number` 改成 `export class X {}`。前者 TS1484、退出 2，后者退出 0 且保留 import。使用位置全在类型域也无法决定是否允许这条普通导入。

**Node 实测。** 在临时 node_modules 下建严格 CJS 包，全部 require 的参数都是字面量。入口先有未执行分支 `if(false) require("./optional.cjs")`，然后两次载入同一个包，再两次捕获会抛错的模块。包内如下。

```js
// index.js
'use strict'
exports.phase = 'early'
const child = require('./child')
module.exports = { phase: 'late', seen: child.seen }
// child.js
'use strict'
exports.seen = require('./index').phase
// err.cjs
'use strict'
globalThis.count = (globalThis.count ?? 0) + 1
throw new Error('err' + globalThis.count)
```

未出现 optional 的输出。主包结果为 `{phase:'late',seen:'early'}`，两次返回同一对象，错误依次为 err1 和 err2。把字面量 require 全部提升为 ESM 静态导入将错误执行分支并改变循环、缓存及失败重试。此为合成包，未据此估计真实包覆盖率。

**修订。** 保持 [§3.4](./proposal.md#L149-L152) 单文件 HIR，额外输出值导出清单和运行边。链接器做值存在性、重导出、歧义和循环解析，定位到原始导入，无须全量 TS checker。区分 `import type` 与 `import { type X }`。解析 package type、扩展名以及 exports 的 import/require 条件。ESM 保留 live binding、TDZ、求值顺序、失败和顶层 await。CJS 预解析模块 ID，原调用点执行惰性 factory，先登记部分 exports，成功缓存最终 module.exports，失败移除。严格模式不改变普通 CJS 包装器的 this 和导出协议。动态代码禁令还应按实际能力在调用或构造处分派，覆盖别名、间接取值和其他构造入口，避免仅按标识符拼写拒绝同名局部函数。

### R10 · Major · 原子描述符可行，所有可执行协议都要留在 prelude

**实测。** Blood 的 `@repr(C) @derive(Copy)` 两个 u64 组成 Desc，以 `@export("rt_desc")` 按值返回，生成头的 sizeof 为 16、align 为 8，C 调用得到 kind 1、id 123、Trap 0。T1 本身可行。没有证据显示 Blood 被迫同步重入。

在同一 ESM 任务用 Node 依次运行以下片段。原始记录中的 toJSON 访问器返回依赖 this 的函数。为便于阅读，日志用字符串记录。

```js
const log = []
const t = { get then() { log.push("get"); return r => { log.push("call"); r(2) } } }
Promise.resolve(t).then(() => log.push("reaction"))
log.push("sync")
queueMicrotask(() => log.push("micro"))
const obj = { get toJSON() {
  log.push("toJSON?")
  return function() { log.push(this === obj ? "this" : "bad"); return 5 }
}}
JSON.stringify({obj}, (k,v) => (log.push("replace:" + k), v))
try {
  for (const v of { [Symbol.iterator]() { return {
    next() { return {value:1} }, return() { log.push("close"); throw 2 }
  } } }) { throw 1 }
} catch (e) { log.push(e) }
await new Promise(setImmediate)
```

实测顺序为 `get → sync → replace: → toJSON? → this → replace:obj → close → 1 → call → micro → reaction`。then 的取值同步，调用另排作业，reaction 在已有微任务之后。迭代关闭的第二次 throw 不覆盖原始 throw。没有 replacer 也必须先考虑 toJSON、继承 getter、Proxy 和循环。不能通过“参数没给回调”进入任意对象的纯 Blood 深遍历。

**修订。** 为原语声明独立的 MayGC、MayThrow 与禁止 MayCallJS，检查从导出可达的整个调用图。键转换、ToPrimitive、Get/Set、species、迭代关闭、thenable 及 Symbol 协议统一由 MIR/prelude 编排。Blood 原型查找到 Proxy 等需执行 JS 的对象时返回停点，保留原 receiver，外层继续，避免重放已有副作用。描述符带可根化的函数值与环境，单一代码 ID 无法表达同代码的不同捕获。作业队列强持函数、receiver、resolve/reject 和 async frame，显式规定入队、出队及单次决议。

另据 [Blood 生成头](../blood/compiler/emit/cdylib_header.blood#L469-L481) 和 [导出 scratch 回退](../blood/compiler/llvm/ffi/cdylib_embed.blood#L6-L14)，即便没有 JS 重入，传入可移动堆的切片后再经 ctx 发起 GC 仍可能破坏借用。将接口分为短时 NoGC 借用与可 GC 的根槽索引调用。禁止返回 arena 内部地址；跨导出保留的正则、数据库状态、JSON 切片须有独立所有者或可重取的偏移。[bsqlite 参数接口](../blood/pkg/bsqlite/database.blood#L330-L337) 接受 OwnedVal，不能从输入为 UTF-8 就推出端到端零拷贝。

## 验收与证据

### R11 · Major · 分代门禁、差分参考与缓存键需匹配真实执行范围

[§4.2–§5](./proposal.md#L202-L229) 要求 M0 三轨通过，但生产 minor 到 M2 才引入。M1 又要求压力矩阵和拒绝集全覆盖，封存到 M2、正则与事件循环到 M3。开全堆扫描会掩盖漏卡。批量 64 例若共享 realm、补丁例外或 CHA 候选，也会互相改变语义。

**最小反例。** 让老 A 成为年轻 B 的唯一持有者并删除屏障。全图追踪依然保活 B，真实 minor 才能否决。只改一个模块的类层次、原型补丁表或快照字符串 ID 而保持调用者源码不动，旧机器码若嵌入旧偏移或旧目标就会错用。原始 Node `"😀x".slice(1)` 与正确 T3 输出不同，未经适配的差分会误报。

**修订。** M0 使用实际复制堆与 LOS，加独立分代模型校准变异，不记作生产 minor 成绩。M1 每例独立 realm、模块缓存和队列，模拟宿主事件，明确本阶段已支持集。M2 上真实分代，事后影子审计不可补边。M3 接真实 I/O，用受控就绪顺序测试回调、取消、拒绝与退出，保留原生入口上下文。每阶段拒绝未实现项，单列覆盖缺口。失败拆成同一源码单例原生重放，绑定原失败身份。T3 在指定字符串产出边界做参考归一，正则用显式 u，不能对最后打印的 JSON 一次性替换。结构化观测另编码 ±0、NaN、无穷、空洞、别名、异常和任务顺序。

对象缓存键包含最终消费的布局、内联与去虚化依赖、工具链、目标、优化和压力配置。链接键另含运行库、模块图、静态 ID 和快照。若最终 IR 已包含某项常量可直接散列该 IR。用增量与冷建对照只改依赖文件、类覆盖及根表的三组样本。

### R12 · Minor · 把可复现实测、设计预算与未验证推断分列

- [tsn §11.4](../tsn/docs/design-v2-ir.md#L614-L633) 在字面量补丁、白名单、可变方法和 IC 填充上有独立策略。其 [§11.8–11.9](../tsn/docs/design-v2-ir.md#L665-L680) 分列兼容门槛与 28 库性能测量。该引用无法证明 Vein 方案对 pi 和 28 库已实测零误伤。补同一契约、版本和逐包拒绝记录前改为验收目标。
- [首轮 F18](./proposal.review.md#L187-L191) 用空 main 和可能被剥离的函数。59.11 与 66.80 ms 仅为小输入编译链接数据。改用实际可达分派、不同 case 输出校验和完整四路计时后再报加速倍数。
- [§3.6.4](./proposal.md#L181-L183) 的静态表只解决“给定调用点如何定位”。两个调用者在同一函数内 new Error 时，单靠表不能区分动态路径。采用帧指针和返回 PC 映射或显式影子帧，说明内联、尾调用与异步截断策略。把 8 KiB 写成指定语料预算，超出可分段，不能静默截断。1.5k 行 prelude、150 行正则适配器和吞吐目标同理。

## 附录 · 复测方法与准出条件

**数值与 Trap。** 将 §3.2 的两段 IR 分别包成 `i64 @box(double)`、`i1 @is_num(i64)`，clang -O2 分离编译。枚举 65,536 个高 16 位，每组低 48 位取 0、1、全 1、伪随机各一次。随机序列初始 11，每轮按 `r = r * 6364136223846793005 + 1` 做 u64 回绕。C 端 memcpy 重解释，用去符号位后大于正无穷位型作独立 NaN 判据。实得 262,144 项、0 差异，arm64 指令与 §3.2 一致。按[首轮附录](./proposal.review.md#L211-L252) 构建 release staticlib，另测导出对共享 top 加一后执行 `42u64 / n`，n 为零时立即读 TLS、输出后 _Exit(101)，实得 code=2、top=8、退出 101。

**库探针。** 临时 workspace 复制快照 pkg/regex，Path 依赖，C 传模式与输入的只读字节切片及长度。以下为实测核心，返回 `100*lo+hi` 只用于各端点小于 100 的表中短串。模式 0 为 Pike，1 为 PCRE，2 返回批量项数，9999 表示无匹配，8888 表示库报告错误。每次导出返回后先读 Trap。JSON 数值另用独立失败哨兵 777.0，样本中不含该值。

```blood
namespace probe;
@export("rt_rx")
pub fn rx(pat: [u8], hay: [u8], mode: u64) -> u64 {
    try {
        let s = std.text.from_utf8_slice(pat)?
        if mode == 1 {
            let p = regex.compile_pcre_with(s, regex.PcreOptions {})?
            match p.try_find(hay)? { .Some(t) => t.lo * 100 + t.hi, .None => 9999u64 }
        } else {
            let p = regex.pike_unicode(s)?
            let w = p.work()
            if mode == 2 { regex.find_all_first_bytes(p, mut w, hay).len() }
            else { match regex.find_first_bytes(p, mut w, hay, 0) { .Some(t) => t.lo * 100 + t.hi, .None => 9999u64 } }
        }
    } catch { _ => 8888u64 }
}
```

**建议的准出顺序。** M0 先用真实 clang 帧跑 R01–03 的正例、逐一变异与 Trap。M1 以 R07–10 的模块和回调样本定参考。M2 证明 R04–05 的构造失败、覆盖、尾部转移和原型写权限。M3 交付 R06 能力表与真实请求取消交错。阶段性通过只计已经接到真实实现的路径。无须重新讨论 T1–T6，也无须为 T1 恢复跨界续体。
