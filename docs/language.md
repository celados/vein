# The language Vein compiles

Vein is a small and fast ahead-of-time compiler for modern, strict TypeScript. It does not try to run every program written since 1995.

This is an agreement between two sides. The compiler gives a program a small executable, an instant start and direct machine code. In return, the program and its dependencies leave the legacy parts of JavaScript behind. When a package relies on them, the package has to change or be replaced. Vein does not grow to fit it.

[`T1`–`T6`](architecture.md#1-the-closed-world-semantic-contract-t1t6) say what the compiler may assume. This page says which features that leaves in and out.

## How to decide about a feature

1. Would a TypeScript developer use it in new code? If not, it is **refused**, however prominent it is in the specification, in test262 or in old packages.
2. Does it make programs that do not use it larger or slower, or the compiler much more complex? Then it needs a strong reason, even if it is modern.
3. Otherwise it is **supported**: complete, correct and fast.

A refused feature never changes a result silently. It is a compile error that names the feature and the replacement, or a `TypeError` when only the running program can tell. `vein check` should list every refused use in a program at once, so that adapting it is a short task. Refusing a feature should remove code.

## Supported

Node is the reference for behavior. Basic operations should stay within twice the time Node needs.

- Modules: `import`, `export`, live bindings, top-level `await`, `import()` with a literal path, `import.meta`.
- Classes: fields, private members, accessors, static blocks, `super`, `new.target` in constructors, subclasses of your own classes and of `Error`, `Map`, `Set` and `Promise`.
- Functions, closures, default and rest parameters, destructuring, spread, template literals, optional chaining, `switch`, labels, exceptions.
- Iterators, generators, `async` functions, async iteration, `using`.
- Objects as records and dictionaries, `Object.create(null)`, `delete` on plain objects, getters and setters, symbols, `Object.freeze`.
- Arrays, typed arrays, strings, regular expressions, `BigInt`, `Map`, `Set`, `WeakMap`, `WeakSet`, `Promise`, `JSON`, `Date`, `Math`.
- `x == null` and `x != null` as the test for both `null` and `undefined`.
- `var`, `for...in` and `Object.defineProperty` for named properties. They are not good style, but current build tools emit them and they cost other programs nothing.

## Refused

| Feature | Use instead |
|---|---|
| Sloppy mode, `with`, `eval`, `new Function` | Strict modules |
| CommonJS: `require`, `module.exports` | `import`, `export` |
| Constructor functions, assignments to `prototype`, `new` on anything but a class | `class` |
| A constructor that returns another object | A static or plain factory function |
| `arguments`, `function.caller` | Rest parameters |
| `Object.setPrototypeOf`, `Object.create(proto)`, `{ __proto__: x }`, reading or writing `obj.__proto__` | `class`, composition |
| `__defineGetter__`, `__lookupGetter__` and relatives | Accessors in a class or literal |
| `==` and `!=` with anything but `null` or `undefined` | `===`, `!==` |
| `new.target` in ordinary functions | A class |
| Changing built-in prototypes or iterators, replacing a built-in global (`globalThis.Map = x`), changing a class or the declared fields of its instances | Functions, subclasses, composition |
| Accessors or read-only attributes on single array elements, a read-only array `length` | `Object.freeze`, a class |
| Wrapper objects: `new String()`, `new Number()`, `new Boolean()` | Primitives |
| `Symbol.species`, `Symbol.isConcatSpreadable`, `Symbol.unscopables` | Explicit conversion |
| Octal literals and escapes such as `010` and `"\01"`, HTML-like comments | `0o10`, `"\x01"` |
| `escape`, `unescape`, `substr`, `trimLeft`, `trimRight`, `"".anchor()` and the other HTML methods, `getYear`, `setYear`, `toGMTString` | `encodeURIComponent`, `slice`, `trimStart`, `trimEnd`, templates, `getFullYear`, `toUTCString` |
| `RegExp.$1` and the other static match state, `RegExp.prototype.compile` | The match result |
| Source text from `Function.prototype.toString` | Nothing; it returns a `[native code]` form |
| Several realms, `ShadowRealm` | One program |

## Waiting for a program that needs it

`Proxy`, `WeakRef`, `FinalizationRegistry`, subclasses of `Array`, `Atomics`, `SharedArrayBuffer`, `Intl` beyond basic formatting, `Temporal`, decorators. These are not legacy. They have a cost, so work starts when a real program needs one.

## test262

test262 finds defects in supported features. Its score is not a goal. Tests for refused features are excluded in `test262/exclusions.json` with a rule that names the row above.

## Status

This page describes the target. Some refused features, CommonJS among them, still run or fail with an unclear message, and some supported ones are missing. The [production tracker](https://github.com/celados/vein/issues/25) has the current state.
