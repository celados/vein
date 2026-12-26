// Minimal strict-mode replacement for test262 harness/sta.js + harness/assert.js
// plus the host-defined `print` binding required by harness/doneprintHandle.js.
//
// WHY THIS FILE EXISTS (features currently blocking upstream harness files):
//   1. `function F() {}` has `F.prototype === undefined` (blocks sta.js line 18:
//      `Test262Error.prototype.toString = ...`, which fails every non-raw test).
//   2. Built-in error instances lack `.constructor` pointing to their constructor
//      (e.g. `err.constructor === TypeError` is false) and constructors lack `.name`
//      (blocks assert.js `assert.throws`).
//   3. `Function.prototype.call` is missing (blocks assert.js `formatSimpleValue`
//      and `compareArray.format`, and blocks propertyHelper.js at load time).
//
// NOTE: This file deliberately does NOT replace or fake `propertyHelper.js`,
// `testTypedArray.js`, `isConstructor.js`, `regExpUtils.js`, or any other
// `includes:` harness file — those load verbatim from test262/harness/ so missing
// features surface honestly in failure groups.
//
// WHEN TO DELETE THIS FILE:
//   Once (1) plain functions have `.prototype`, (2) Error instances expose
//   `.constructor` and Error constructors expose `.name`, and (3)
//   `Function.prototype.call` works, run `bun scripts/test262.ts --upstream-harness`
//   to verify upstream sta.js + assert.js pass identically, then delete this file
//   and switch scripts/test262.ts to load only upstream harness files + `print`.

function print(msg) {
  console.log(String(msg));
}

function Test262Error(message) {
  return new Error("Test262Error: " + (message === undefined ? "" : String(message)));
}

Test262Error.thrower = function (message) {
  throw new Test262Error(message);
};

function $DONOTEVALUATE() {
  throw "Test262: This statement should not be evaluated.";
}

function isNegativeZero(value) {
  return value === 0 && 1 / value === -Infinity;
}

function isPrimitive(value) {
  return !value || (typeof value !== "object" && typeof value !== "function");
}

function formatIdentityFreeValue(value) {
  switch (value === null ? "null" : typeof value) {
    case "string":
      return typeof JSON !== "undefined" ? JSON.stringify(value) : '"' + value + '"';
    case "bigint":
      return String(value) + "n";
    case "number":
      if (isNegativeZero(value)) return "-0";
    case "boolean":
    case "undefined":
    case "null":
      return String(value);
  }
}

function formatSimpleValue(value) {
  var basic = formatIdentityFreeValue(value);
  if (basic) return basic;
  try {
    return String(value);
  } catch (err) {
    return "[object]";
  }
}

function assert(mustBeTrue, message) {
  if (mustBeTrue === true) {
    return;
  }
  if (message === undefined) {
    message = "Expected true but got " + assert._toString(mustBeTrue);
  }
  throw new Test262Error(message);
}

assert._isSameValue = function (a, b) {
  if (a === b) {
    return a !== 0 || 1 / a === 1 / b;
  }
  return a !== a && b !== b;
};

assert.sameValue = function (actual, expected, message) {
  try {
    if (assert._isSameValue(actual, expected)) {
      return;
    }
  } catch (error) {
    throw new Test262Error(message + " (_isSameValue operation threw) " + error);
  }
  message = message === undefined ? "" : message + " ";
  throw new Test262Error(
    message + "Expected SameValue(«" + assert._toString(actual) + "», «" + assert._toString(expected) + "») to be true"
  );
};

assert.notSameValue = function (actual, unexpected, message) {
  if (!assert._isSameValue(actual, unexpected)) {
    return;
  }
  message = message === undefined ? "" : message + " ";
  throw new Test262Error(
    message + "Expected SameValue(«" + assert._toString(actual) + "», «" + assert._toString(unexpected) + "») to be false"
  );
};

function _errorCtorName(ctor) {
  if (ctor && ctor.name) return ctor.name;
  if (ctor === Test262Error) return "Test262Error";
  if (ctor === TypeError) return "TypeError";
  if (ctor === RangeError) return "RangeError";
  if (ctor === ReferenceError) return "ReferenceError";
  if (ctor === SyntaxError) return "SyntaxError";
  if (ctor === Error) return "Error";
  return "error";
}

assert.throws = function (expectedErrorConstructor, func, message) {
  if (typeof func !== "function") {
    throw new Test262Error("assert.throws requires two arguments: the error constructor and a function to run");
  }
  message = message === undefined ? "" : message + " ";
  try {
    func();
  } catch (thrown) {
    if (typeof thrown !== "object" || thrown === null) {
      throw new Test262Error(message + "Thrown value was not an object!");
    }
    var matched = thrown.constructor === expectedErrorConstructor;
    if (!matched && expectedErrorConstructor === Test262Error) {
      matched = typeof thrown.message === "string" && thrown.message.indexOf("Test262Error: ") === 0;
    }
    if (!matched && typeof expectedErrorConstructor === "function") {
      try {
        matched = thrown instanceof expectedErrorConstructor;
      } catch (_e) {
        matched = false;
      }
    }
    if (!matched) {
      var expectedName = _errorCtorName(expectedErrorConstructor);
      var actualName = thrown.name || (thrown.constructor && thrown.constructor.name) || typeof thrown;
      throw new Test262Error(message + "Expected a " + expectedName + " but got a " + actualName);
    }
    return;
  }
  throw new Test262Error(message + "Expected a " + _errorCtorName(expectedErrorConstructor) + " to be thrown but no exception was thrown at all");
};

function compareArray(a, b) {
  if (b.length !== a.length) {
    return false;
  }
  for (var i = 0; i < a.length; i++) {
    if (!assert._isSameValue(b[i], a[i])) {
      return false;
    }
  }
  return true;
}

compareArray.format = function (arrayLike) {
  var parts = [];
  for (var i = 0; i < arrayLike.length; i++) {
    parts.push(String(arrayLike[i]));
  }
  return "[" + parts.join(", ") + "]";
};

assert.compareArray = function (actual, expected, message) {
  message = message === undefined ? "" : message;
  if (typeof message === "symbol") {
    message = message.toString();
  }
  if (isPrimitive(actual)) {
    assert(false, "Actual argument [" + actual + "] shouldn't be primitive. " + String(message));
  } else if (isPrimitive(expected)) {
    assert(false, "Expected argument [" + expected + "] shouldn't be primitive. " + String(message));
  }
  if (compareArray(actual, expected)) return;
  assert(
    false,
    "Actual " + compareArray.format(actual) + " and expected " + compareArray.format(expected) + " should have the same contents. " + String(message)
  );
};

assert._formatIdentityFreeValue = formatIdentityFreeValue;
assert._toString = formatSimpleValue;
