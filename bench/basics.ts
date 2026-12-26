// Basic operations, one per run: `basics <case>`. Every result is printed, so nothing is optimized away.
class P {
  x: number; y: number;
  constructor(x: number, y: number) { this.x = x; this.y = y; }
  sum() { return this.x + this.y; }
  get g() { return this.x; }
}
class I { a = 1; b = 2; }
class D extends P { z = 3; sum() { return super.sum() + this.z; } }
class H {
  #v = 1;
  inc() { this.#v = this.#v + 1; return this.#v; }
  #m(n: number) { return n + 1; }
  call(n: number) { return this.#m(n); }
}
const M = 1000003;
const seq = () => { const a: number[] = []; for (let i = 0; i < 1000; i++) a.push(i); return a; };
function field(n: number) { const p = new P(1, 2); for (let i = 0; i < n; i++) p.x = (p.x + p.y) % M; return p.x; }
function priv(n: number) { const h = new H(); let r = 0; for (let i = 0; i < n; i++) r = h.inc() % M; return r; }
function privMethod(n: number) { const h = new H(); let r = 0; for (let i = 0; i < n; i++) r = h.call(r) % M; return r; }
function method(n: number) { const p = new P(1, 2); let r = 0; for (let i = 0; i < n; i++) r = (r + p.sum()) % M; return r; }
function getter(n: number) { const p = new P(1, 2); let r = 0; for (let i = 0; i < n; i++) r = (r + p.g) % M; return r; }
function newBase(n: number) { let r = 0; for (let i = 0; i < n; i++) r = (r + new P(i, 1).x) % M; return r; }
function newInit(n: number) { let r = 0; for (let i = 0; i < n; i++) r = (r + new I().b) % M; return r; }
function newDerived(n: number) { let r = 0; for (let i = 0; i < n; i++) r = (r + new D(i, 1).z) % M; return r; }
function dyn(C: any, n: number) { let r = 0; for (let i = 0; i < n; i++) r = (r + new C(i, 1).x) % M; return r; }
function newDynamic(n: number) { return dyn(P, n); }
function superCall(n: number) { const d = new D(1, 2); let r = 0; for (let i = 0; i < n; i++) r = (r + d.sum()) % M; return r; }
function closure(n: number) { let c = 0; const f = (k: number) => { c = (c + k) % M; return c; }; let r = 0; for (let i = 0; i < n; i++) r = f(i); return r; }
function arrayIndex(n: number) { const a = seq(); let r = 0; for (let i = 0; i < n; i++) { const j = i % 1000; a[j] = (a[j] + 1) % M; r = (r + a[j]) % M; } return r; }
function forOf(n: number) { const a = seq(); let r = 0; for (let k = 0; k < n / 1000; k++) for (const v of a) r = (r + v) % M; return r; }
function destructArray(n: number) { let a = 0, b = 1; for (let i = 0; i < n; i++) [a, b] = [b, (a + b) % 1000]; return a; }
function destructObject(n: number) { const o = { x: 1, y: 2 }; let r = 0; for (let i = 0; i < n; i++) { const { x, y } = o; r = (r + x + y) % M; } return r; }
function literal(n: number) { let r = 0; for (let i = 0; i < n; i++) { const o = { x: i, y: 1 }; r = (r + o.x + o.y) % M; } return r; }
function dynKey(n: number) { const o: any = {}; const ks = ["a", "b", "c", "d"]; for (const k of ks) o[k] = 1; let r = 0; for (let i = 0; i < n; i++) { const k = ks[i & 3]; o[k] = (o[k] + 1) % M; r = (r + o[k]) % M; } return r; }
function strBuild(n: number) { let s = ""; for (let i = 0; i < n; i++) s += "ab"; return s.length; }
function strScan(n: number) { let s = ""; for (let i = 0; i < 40; i++) s += "hello world, this is text"; let r = 0; for (let i = 0; i < n; i++) r = (r + s.charCodeAt(i % 1000)) % M; return r; }
function stringInput() { let s = ""; for (let i = 0; i < 40; i++) s += "hello world, this is text"; return s; }
function strIndex(n: number) { const s = stringInput(); let r = 0; for (let i = 0; i < n; i++) if (s[i % 1000] === "l") r++; return r; }
function strSlice(n: number) { const s = stringInput(); let r = 0; for (let i = 0; i < n; i++) { const j = i % 990; if (s.slice(j, j + 5) === "world") r++; } return r; }
function strIndexOf(n: number) { const s = stringInput(); let r = 0; for (let i = 0; i < n; i++) r = (r + s.indexOf("this", i % 1000)) % M; return r; }
function strStartsWith(n: number) { const s = stringInput(); let r = 0; for (let i = 0; i < n; i++) if (s.startsWith("hello", i % 1000)) r++; return r; }
function strEqual(n: number) { const s = stringInput(); const a = [s.slice(0, 250), s.slice(1, 251), s.slice(25, 275), s.slice(4, 254)]; let r = 0; for (let i = 0; i < n; i++) if (a[i & 3] === a[0]) r++; return r; }
function strSplit(n: number) { const s = stringInput(); let r = 0; for (let i = 0; i < n; i++) { const a = s.split(","); r += a[i % a.length].length; } return r; }
function strJoin(n: number) { const a = stringInput().split(","); let r = 0; for (let i = 0; i < n; i++) { const s = a.join(i & 1 ? "," : "-"); r += s.length; } return r; }
function strTemplate(n: number) { const a = ["first", "second", "third", "fourth"]; let r = 0; for (let i = 0; i < n; i++) { const s = `id:${a[i & 3]}:${a[(i + 1) & 3]}`; r += s.length; } return r; }
function tryCatch(n: number) { let r = 0; for (let i = 0; i < n; i++) { try { r = (r + i) % M; if (i % 1000 === 999) throw i; } catch (e) { r = (r + 1) % M; } } return r; }
function spread(n: number) { const f = (...a: number[]) => a.length; let r = 0; for (let i = 0; i < n; i++) r = (r + f(...[i, 1, 2])) % M; return r; }
function mapFilter(n: number) { const a = seq(); let r = 0; for (let k = 0; k < n / 1000; k++) r = (r + a.map(x => x + 1).filter(x => x % 2 === 0).length) % M; return r; }

function frozenField(n: number) { const p = new P(1, 2); if (typeof Object.freeze === "function") Object.freeze(p); let r = 0; for (let i = 0; i < n; i++) r = (r + p.x + p.y) % M; return r; }
function frozenMethod(n: number) { const p = new P(1, 2); if (typeof Object.freeze === "function") Object.freeze(p); let r = 0; for (let i = 0; i < n; i++) r = (r + p.sum()) % M; return r; }
function frozenArray(n: number) { const a = seq(); if (typeof Object.freeze === "function") Object.freeze(a); let r = 0; for (let i = 0; i < n; i++) r += a[i % 1000]; return r; }
function symbolKey(n: number) { const key = Symbol("key"); const o: any = {}; o[key] = 3; let r = 0; for (let i = 0; i < n; i++) r = (r + o[key]) % M; return r; }
function factoryPrivate(n: number) { function make() { return class { #x = 0; inc() { return ++this.#x; } }; } const C = make(), c = new C(); let r = 0; for (let i = 0; i < n; i++) r = c.inc() % M; return r; }
function privateGetter(n: number) { class G { #v = 3; get #g() { return this.#v; } read() { return this.#g; } } const c = new G(); let r = 0; for (let i = 0; i < n; i++) r = (r + c.read()) % M; return r; }

const name = process.argv[2];
const run = (n: string, f: (n: number) => number, count: number) => { if (n === name) console.log(f(count)); };
run("field", field, 2e7);
run("priv", priv, 2e7);
run("privMethod", privMethod, 1e7);
run("method", method, 2e7);
run("getter", getter, 5e6);
run("newBase", newBase, 3e6);
run("newInit", newInit, 3e6);
run("newDerived", newDerived, 1e6);
run("newDynamic", newDynamic, 2e6);
run("superCall", superCall, 1e6);
run("closure", closure, 1e7);
run("arrayIndex", arrayIndex, 1e7);
run("forOf", forOf, 1e7);
run("destructArray", destructArray, 1e6);
run("destructObject", destructObject, 5e6);
run("literal", literal, 3e6);
run("dynKey", dynKey, 3e6);
run("strBuild", strBuild, 2e6);
run("strScan", strScan, 5e6);
run("strIndex", strIndex, 5e6);
run("strSlice", strSlice, 1e6);
run("strIndexOf", strIndexOf, 1e6);
run("strStartsWith", strStartsWith, 2e6);
run("strEqual", strEqual, 2e6);
run("strSplit", strSplit, 5e4);
run("strJoin", strJoin, 5e4);
run("strTemplate", strTemplate, 1e6);
run("tryCatch", tryCatch, 1e7);
run("spread", spread, 1e6);
run("mapFilter", mapFilter, 3e6);
run("frozenField", frozenField, 2e7);
run("frozenMethod", frozenMethod, 2e7);
run("frozenArray", frozenArray, 2e7);
run("symbolKey", symbolKey, 1e6);
run("factoryPrivate", factoryPrivate, 1e6);
run("privateGetter", privateGetter, 1e6);
export {};
