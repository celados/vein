class SetIterator {
  #table: any;
  #pos = 0;
  #pairs: boolean;
  constructor(table: any, pairs: boolean) {
    this.#table = table;
    this.#pairs = pairs;
  }
  next(): any {
    const v = $step(this);
    return v === $hole() ? $iterResult(undefined, true) : $iterResult(v, false);
  }
  $step(): any {
    let t = this.#table;
    if (t === null) return $hole();
    if (t === undefined) throw $typeError("next method called on incompatible receiver " + $toString(this));
    let e = $tableSeek(t, this.#pos);
    while (e === -2) {
      this.#pos = $tableShift(t, this.#pos);
      t = this.#table = $tableNext(t);
      e = $tableSeek(t, this.#pos);
    }
    if (e < 0) {
      this.#table = null;
      return $hole();
    }
    this.#pos = e + 1;
    const v = $tableKey(t, e);
    return this.#pairs ? [v, v] : v;
  }
}
$defineMethod(SetIterator.prototype, $iteratorSymbol(), function (this: any) { return this; });

function setReceiver(name: string): any {
  return $typeError("Method Set.prototype." + name + " called on incompatible receiver");
}

/** GetSetRecord: reads `size`, `has` and `keys` once, in this order. */
class SetRecord {
  target: any;
  size: number;
  has: any;
  keys: any;
  constructor(other: any) {
    if (!$isObject(other)) throw $typeError($toString(other) + " is not an object");
    const size = $toNumber(other.size);
    if (size !== size) throw $typeError("The 'size' property must be a number");
    const n = $trunc(size);
    if (n < 0) throw $rangeError("'" + $toString(size) + "' is an invalid size");
    const has = other.has;
    if (!$isCallable(has)) throw $typeError("The 'has' property must be a function");
    const keys = other.keys;
    if (!$isCallable(keys)) throw $typeError("The 'keys' property must be a function");
    this.target = other;
    this.size = n;
    this.has = has;
    this.keys = keys;
  }
  includes(value: any): boolean {
    return !!$call(this.has, this.target, value);
  }
}

/** The iterator over the keys of `other`, with its `next` read once. */
class KeysIterator {
  iter: any;
  next: any;
  constructor(other: any) {
    const iter = $call(other.keys, other.target);
    if (!$isObject(iter)) throw $typeError($toString(iter) + " is not an object");
    this.iter = iter;
    this.next = iter.next;
  }
}

/** Calls `visit` with each key until it returns `false`, which also closes the iterator. */
function eachKey(keys: any, visit: any): void {
  const iter = keys.iter;
  const next = keys.next;
  for (;;) {
    const step = $call(next, iter);
    if (!$isObject(step)) throw $typeError("Iterator result " + $toString(step) + " is not an object");
    if (step.done) return;
    if (visit(step.value) === false) {
      const close = iter.return;
      if (close !== undefined && close !== null) {
        if (!$isObject($call(close, iter))) throw $typeError("Iterator result is not an object");
      }
      return;
    }
  }
}

/** Calls `visit` with each value of a table until it returns `false`, following changes made meanwhile. */
function eachValue(table: any, visit: any): void {
  let t = table;
  let pos = 0;
  for (;;) {
    const e = $tableSeek(t, pos);
    if (e === -2) {
      pos = $tableShift(t, pos);
      t = $tableNext(t);
      continue;
    }
    if (e < 0) return;
    pos = e + 1;
    if (visit($tableKey(t, e)) === false) return;
  }
}

/** Whether the set that owned `table` holds `value` now, even if it has moved to a newer table since. */
function holds(table: any, value: any): boolean {
  let t = table;
  for (let next = $tableNext(t); next !== undefined; next = $tableNext(t)) t = next;
  return $tableFind(t, value) >= 0;
}

function copySet(table: any): any {
  const out = new Set();
  eachValue(table, (v: any) => { out.add(v); });
  return out;
}

export class Set {
  #table: any = $tableNew();
  constructor(iterable: any = undefined) {
    if (iterable === undefined || iterable === null) return;
    const add = this.add;
    if (!$isCallable(add)) throw $typeError("'" + $toString(add) + "' returned for property 'add' of object '#<Set>' is not a function");
    for (const value of iterable) $call(add, this, value);
  }
  get size(): number {
    const t = this.#table;
    if (t === undefined) throw setReceiver("size");
    return $tableSize(t);
  }
  has(value: any): boolean {
    const t = this.#table;
    if (t === undefined) throw setReceiver("has");
    return $tableFind(t, value) >= 0;
  }
  add(value: any): any {
    const t = this.#table;
    if (t === undefined) throw setReceiver("add");
    if ($tablePut(t, value, undefined) < 0) {
      const next = $tableGrow(t);
      this.#table = next;
      $tablePut(next, value, undefined);
    }
    return this;
  }
  delete(value: any): boolean {
    const t = this.#table;
    if (t === undefined) throw setReceiver("delete");
    return $tableRemove(t, value);
  }
  clear(): void {
    const t = this.#table;
    if (t === undefined) throw setReceiver("clear");
    this.#table = $tableClear(t);
  }
  forEach(callback: any, thisArg: any = undefined): void {
    const t = this.#table;
    if (t === undefined) throw setReceiver("forEach");
    if (!$isCallable(callback)) throw $typeError($toString(callback) + " is not a function");
    eachValue(t, (v: any) => { $call(callback, thisArg, v, v, this); });
  }
  values(): any {
    const t = this.#table;
    if (t === undefined) throw setReceiver("values");
    return new SetIterator(t, false);
  }
  entries(): any {
    const t = this.#table;
    if (t === undefined) throw setReceiver("entries");
    return new SetIterator(t, true);
  }
  union(other: any): any {
    if (this.#table === undefined) throw setReceiver("union");
    const rec = new SetRecord(other);
    const keys = new KeysIterator(rec);
    const out = copySet(this.#table);
    eachKey(keys, (v: any) => { out.add(v); });
    return out;
  }
  intersection(other: any): any {
    if (this.#table === undefined) throw setReceiver("intersection");
    const rec = new SetRecord(other);
    const t = this.#table;
    const out = new Set();
    if ($tableSize(t) <= rec.size) {
      eachValue(t, (v: any) => { if (rec.includes(v)) out.add(v); });
    } else {
      eachKey(new KeysIterator(rec), (v: any) => { if (holds(t, v)) out.add(v); });
    }
    return out;
  }
  difference(other: any): any {
    if (this.#table === undefined) throw setReceiver("difference");
    const rec = new SetRecord(other);
    const t = this.#table;
    // The result starts as a snapshot: what `other` does to this set meanwhile has no effect.
    const out = copySet(t);
    if ($tableSize(t) <= rec.size) {
      eachValue(out.#table, (v: any) => { if (rec.includes(v)) out.delete(v); });
    } else {
      eachKey(new KeysIterator(rec), (v: any) => { out.delete(v); });
    }
    return out;
  }
  symmetricDifference(other: any): any {
    if (this.#table === undefined) throw setReceiver("symmetricDifference");
    const keys = new KeysIterator(new SetRecord(other));
    const t = this.#table;
    const out = copySet(t);
    eachKey(keys, (v: any) => {
      if (holds(t, v)) out.delete(v);
      else out.add(v);
    });
    return out;
  }
  isSubsetOf(other: any): boolean {
    if (this.#table === undefined) throw setReceiver("isSubsetOf");
    const rec = new SetRecord(other);
    const t = this.#table;
    if ($tableSize(t) > rec.size) return false;
    let all = true;
    eachValue(t, (v: any) => (all = rec.includes(v)));
    return all;
  }
  isSupersetOf(other: any): boolean {
    if (this.#table === undefined) throw setReceiver("isSupersetOf");
    const rec = new SetRecord(other);
    const t = this.#table;
    if ($tableSize(t) < rec.size) return false;
    let all = true;
    eachKey(new KeysIterator(rec), (v: any) => (all = holds(t, v)));
    return all;
  }
  isDisjointFrom(other: any): boolean {
    if (this.#table === undefined) throw setReceiver("isDisjointFrom");
    const rec = new SetRecord(other);
    const t = this.#table;
    let none = true;
    if ($tableSize(t) <= rec.size) {
      eachValue(t, (v: any) => (none = !rec.includes(v)));
    } else {
      eachKey(new KeysIterator(rec), (v: any) => (none = !holds(t, v)));
    }
    return none;
  }
}
$defineMethod(Set.prototype, "keys", Set.prototype.values);
$defineMethod(Set.prototype, $iteratorSymbol(), Set.prototype.values);
