$extend("Object", {
  fromEntries(entries: any): any {
    if (entries === undefined || entries === null) throw $typeError($describe(entries) + " is not iterable");
    const out: any = {};
    for (const entry of entries) {
      if (!$isObject(entry)) throw $typeError("Iterator value " + $describe(entry) + " is not an entry object");
      const key = entry[0];
      $defineField(out, key, entry[1]);
    }
    return out;
  },
  is(a: any, b: any): boolean {
    return a === b ? a !== 0 || 1 / a === 1 / b : a !== a && b !== b;
  },
});

$extend("Object.prototype", {
  isPrototypeOf(value: any): boolean {
    if (!$isObject(value)) return false;
    if (this === undefined || this === null) throw $typeError("Object.prototype.isPrototypeOf called on null or undefined");
    let p = $getPrototypeOf(value);
    while (p !== null) {
      if (p === this) return true;
      p = $getPrototypeOf(p);
    }
    return false;
  },
});
