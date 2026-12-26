# The language Vein compiles

Vein compiles modern, strict TypeScript: the language people write today. It does not try to run every program written since 1995. Leaving out the legacy parts of JavaScript is a design decision. It keeps object layouts fixed, arrays simple and the runtime small.

[`T1`–`T6`](architecture.md#1-the-closed-world-semantic-contract-t1t6) say what the compiler may assume. This page says which features that leaves in and out.

## How to decide about a feature

1. Would a TypeScript developer use it in new code? Then it belongs to **supported**.
2. Do maintained npm packages need it? Then it belongs to **tolerated**.
3. Neither? Then it is **refused**, however prominent it is in the specification or test262.

A refused feature never changes a result silently. It is a compile error that names the feature and the replacement, or a `TypeError` when only the running program can tell. Refusing a feature should remove code. If it needs more code than supporting the feature, reconsider.

## Supported

Complete, correct and fast. Node is the reference for behavior, and basic operations should stay within twice the time Node needs.

- Modules: `import`, `export`, live bindings, top-level `await`, `import()` with a literal path, `import.meta`.
- Classes: fields, private members, accessors, static blocks, `super`, `new.target` in constructors, subclasses of your own classes and of `Error`, `Map`, `Set`, `Promise` and `EventEmitter`.
- Functions, closures, default and rest parameters, destructuring, spread, template literals, optional chaining, `switch`, labels, exceptions.
- Iterators, generators, `async` functions, async iteration, `using`.
- Objects as records and dictionaries, getters and setters, symbols, `Object.freeze`.
- Arrays, typed arrays, strings, regular expressions, `BigInt`, `Map`, `Set`, `WeakMap`, `WeakSet`, `Promise`, `JSON`, `Date`, `Math`.

## Tolerated

These run because published packages use them. They get no optimization work, and a defect is worth fixing when a real program hits it.

- `var`, `==`, `for...in`, `delete` on plain objects, the `arguments` object without aliasing.
- Constructor functions with assignments to `prototype`, and classes that extend them.
- `Object.defineProperty`, `Object.create` and `Object.setPrototypeOf` on plain objects, `{ __proto__: x }` in a literal.
- A constructor that returns another object.
- `valueOf`, `toString` and `Symbol.toPrimitive` in conversions.
- CommonJS packages with literal `require` paths.
- `substr`, `trimLeft`, `trimRight`.

## Refused

| Feature | Use instead |
|---|---|
| Sloppy mode, `with`, `eval`, `new Function` | Strict modules |
| `arguments.callee`, `function.caller`, parameters changed through `arguments` | Named functions, rest parameters |
| Reading or writing `obj.__proto__`, `__defineGetter__`, `__lookupGetter__` and relatives | `Object.getPrototypeOf`, `Object.create`, accessors in a class or literal |
| Octal literals and escapes such as `010` and `"\01"`, HTML-like comments | `0o10`, `"\x01"` |
| `escape`, `unescape`, `"".anchor()` and the other HTML methods, `getYear`, `setYear`, `toGMTString` | `encodeURIComponent`, templates, `getFullYear`, `toUTCString` |
| `RegExp.$1` and the other static match state, `RegExp.prototype.compile` | The match result |
| Wrapper objects: `new String()`, `new Number()`, `new Boolean()` | Primitives |
| Accessors or read-only attributes on single array elements, a read-only array `length` | `Object.freeze`, a class |
| Changing built-in prototypes, including replacing their iterators | Functions, subclasses |
| `Symbol.species`, `Symbol.isConcatSpreadable`, `Symbol.unscopables` | Explicit conversion |
| `new.target` in ordinary functions | A class |
| Changing the prototype or declared fields of a class or its instances | Composition |
| Source text from `Function.prototype.toString` | Nothing; it returns a `[native code]` form |
| Several realms, `ShadowRealm` | One program |

## Waiting for a program that needs it

`Proxy`, `WeakRef`, `FinalizationRegistry`, subclasses of `Array`, `Atomics`, `SharedArrayBuffer`, `Intl` beyond basic formatting, `Temporal`, decorators. These are not legacy. They have a cost, so work starts when a real program needs one.

## test262

test262 finds defects in supported features. Its score is not a goal. Tests for refused features are excluded in `test262/exclusions.json` with a rule that names the row above. A failing test for a tolerated feature can stay on the list of known failures.

## Status

This page describes the target. Some refused features still run or fail with an unclear message, and some supported ones are missing. The [production tracker](https://github.com/celados/vein/issues/25) has the current state.
