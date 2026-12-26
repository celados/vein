// Intrinsics available to the sources in this directory. Each maps to one MIR operation or one runtime
// primitive (`vein/src/ir_lower_intrinsics.blood`, `vein/src/ir_rt_ops.blood`). They are syntax, not
// values: they can only be called, and user code cannot reach them.

/** Adds non-enumerable members to a global (`"Object"`) or a prototype (`"Array.prototype"`). A member that
 *  the program never names is dropped before it is lowered. */
declare function $extend(target: string, members: object): void;
declare function $defineMethod(target: any, key: any, value: any): void;
/** Non-writable, non-enumerable. */
declare function $defineConstant(target: any, key: any, value: any): void;
/** An ordinary own property (`CreateDataProperty`). */
declare function $defineField(target: any, key: any, value: any): void;

// Conversions: spec abstract operations, including the calls into user code.
declare function $toString(value: any): string;
declare function $toNumber(value: any): number;
/** Text of any value for an error message. Runs no user code. */
declare function $describe(value: any): string;

// Errors: create, never throw.
declare function $error(message: string): Error;
declare function $typeError(message: string): Error;
declare function $rangeError(message: string): Error;
declare function $syntaxError(message: string): Error;

// Strings: the receiver must already be a string, positions integers. Indices count UTF-16 units.
declare function $strLength(s: string): number;
declare function $charCodeAt(s: string, i: number): number;
declare function $codePointAt(s: string, i: number): number;
declare function $charAt(s: string, i: number): string;
declare function $strSlice(s: string, start: number, end: number): string;
declare function $strIndexOf(s: string, needle: string, from: number): number;
declare function $strTrim(s: string): string;
declare function $strRepeat(s: string, count: number): string;
declare function $fromCharCode(unit: number): string;
declare function $fromCodePoint(cp: number): string;

// Numbers: the argument must already be a number.
declare function $floor(x: number): number;
declare function $trunc(x: number): number;
declare function $abs(x: number): number;
declare function $sqrt(x: number): number;
declare function $pow(x: number, y: number): number;
declare function $exp(x: number): number;
declare function $log(x: number): number;
declare function $min(x: number, y: number): number;
declare function $max(x: number, y: number): number;
declare function $fround(x: number): number;

// Objects and calls.
declare function $isObject(value: any): boolean;
declare function $isArray(value: any): boolean;
declare function $isCallable(value: any): boolean;
declare function $isConstructor(value: any): boolean;
declare function $hasOwn(target: any, key: any): boolean;
declare function $ownKeys(target: any): any[];
declare function $getPrototypeOf(target: any): any;
declare function $setPrototypeOf(target: any, proto: any): void;
declare function $createObject(proto: any): any;
/** The original prototype object of a global, whatever user code does to the global. */
declare function $protoOf(name: "Object" | "Array" | "String" | "Function" | "Promise" | "Error" | "RegExp"): any;
declare function $call(callee: any, thisArg: any, ...args: any[]): any;
declare function $apply(callee: any, thisArg: any, args: any[]): any;
/** Number of arguments the current function was called with. */
declare function $argCount(): number;
declare function $enqueueJob(callee: any, arg: any): void;

// Dense arrays: no prototype lookups, no species.
declare function $push(array: any[], value: any): void;
declare function $arrayLength(array: any[]): number;
declare function $setArrayLength(array: any[], length: number): void;
declare function $arrayGet(array: any[], index: number): any;
declare function $arraySet(array: any[], index: number, value: any): void;
/** The marker for a missing element; also what `$step` returns at the end. */
declare function $hole(): any;

// Iteration. An iterator class with a `$step(): any` method is stepped by `for...of`, spread and
// destructuring without a result object. `next()` is still needed for everyone else.
declare function $iteratorSymbol(): any;
declare function $step(iterator: any): any;
declare function $iterResult(value: any, done: boolean): any;

// Insertion-ordered hash table (`rt/src/hash_table.blood`). An entry number stays valid until the table is
// grown or cleared.
declare function $tableNew(): any;
/** Entry number of `key`, or -1. */
declare function $tableFind(table: any, key: any): number;
/** Entry number written, or -1 when the table is full: grow it and put again. */
declare function $tablePut(table: any, key: any, value: any): number;
declare function $tableGrow(table: any): any;
declare function $tableRemove(table: any, key: any): boolean;
declare function $tableClear(table: any): any;
declare function $tableSize(table: any): number;
/** First live entry at or after `pos`, -1 at the end, -2 when the table has a successor. */
declare function $tableSeek(table: any, pos: number): number;
declare function $tableKey(table: any, entry: number): any;
declare function $tableValue(table: any, entry: number): any;
declare function $tableNext(table: any): any;
/** Where a cursor at `pos` continues in the successor. */
declare function $tableShift(table: any, pos: number): number;
