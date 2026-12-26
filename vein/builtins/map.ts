class MapIterator {
  #table: any;
  #pos = 0;
  #kind: number;
  constructor(table: any, kind: number) {
    this.#table = table;
    this.#kind = kind;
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
    const kind = this.#kind;
    if (kind === 0) return $tableKey(t, e);
    if (kind === 1) return $tableValue(t, e);
    return [$tableKey(t, e), $tableValue(t, e)];
  }
}
$defineMethod(MapIterator.prototype, $iteratorSymbol(), function (this: any) { return this; });

function mapReceiver(name: string): any {
  return $typeError("Method Map.prototype." + name + " called on incompatible receiver");
}

export class Map {
  #table: any = $tableNew();
  constructor(iterable: any = undefined) {
    if (iterable === undefined || iterable === null) return;
    const add = this.set;
    if (!$isCallable(add)) throw $typeError("'" + $toString(add) + "' returned for property 'set' of object '#<Map>' is not a function");
    for (const entry of iterable) {
      if (!$isObject(entry)) throw $typeError("Iterator value " + $toString(entry) + " is not an entry object");
      $call(add, this, entry[0], entry[1]);
    }
  }
  get size(): number {
    const t = this.#table;
    if (t === undefined) throw mapReceiver("size");
    return $tableSize(t);
  }
  get(key: any): any {
    const t = this.#table;
    if (t === undefined) throw mapReceiver("get");
    const e = $tableFind(t, key);
    return e < 0 ? undefined : $tableValue(t, e);
  }
  has(key: any): boolean {
    const t = this.#table;
    if (t === undefined) throw mapReceiver("has");
    return $tableFind(t, key) >= 0;
  }
  set(key: any, value: any): any {
    const t = this.#table;
    if (t === undefined) throw mapReceiver("set");
    if ($tablePut(t, key, value) < 0) {
      const next = $tableGrow(t);
      this.#table = next;
      $tablePut(next, key, value);
    }
    return this;
  }
  getOrInsert(key: any, value: any): any {
    const t = this.#table;
    if (t === undefined) throw mapReceiver("getOrInsert");
    const e = $tableFind(t, key);
    if (e >= 0) return $tableValue(t, e);
    $call(Map.prototype.set, this, key, value);
    return value;
  }
  getOrInsertComputed(key: any, callback: any): any {
    const t = this.#table;
    if (t === undefined) throw mapReceiver("getOrInsertComputed");
    if (!$isCallable(callback)) throw $typeError($toString(callback) + " is not a function");
    const e = $tableFind(t, key);
    if (e >= 0) return $tableValue(t, e);
    const value = $call(callback, undefined, key === 0 ? 0 : key);
    $call(Map.prototype.set, this, key, value);
    return value;
  }
  delete(key: any): boolean {
    const t = this.#table;
    if (t === undefined) throw mapReceiver("delete");
    return $tableRemove(t, key);
  }
  clear(): void {
    const t = this.#table;
    if (t === undefined) throw mapReceiver("clear");
    this.#table = $tableClear(t);
  }
  forEach(callback: any, thisArg: any = undefined): void {
    let t = this.#table;
    if (t === undefined) throw mapReceiver("forEach");
    if (!$isCallable(callback)) throw $typeError($toString(callback) + " is not a function");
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
      $call(callback, thisArg, $tableValue(t, e), $tableKey(t, e), this);
    }
  }
  keys(): any {
    const t = this.#table;
    if (t === undefined) throw mapReceiver("keys");
    return new MapIterator(t, 0);
  }
  values(): any {
    const t = this.#table;
    if (t === undefined) throw mapReceiver("values");
    return new MapIterator(t, 1);
  }
  entries(): any {
    const t = this.#table;
    if (t === undefined) throw mapReceiver("entries");
    return new MapIterator(t, 2);
  }
  static groupBy(items: any, callback: any): any {
    if (items === undefined || items === null) throw $typeError($toString(items) + " is not iterable");
    if (!$isCallable(callback)) throw $typeError($toString(callback) + " is not a function");
    const groups = new Map();
    let i = 0;
    for (const item of items) {
      const key = $call(callback, undefined, item, i);
      const group = groups.get(key);
      if (group === undefined) groups.set(key, [item]);
      else $push(group, item);
      i++;
    }
    return groups;
  }
}
$defineMethod(Map.prototype, $iteratorSymbol(), Map.prototype.entries);
