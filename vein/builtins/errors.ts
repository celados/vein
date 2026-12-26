export class URIError extends Error {}
$defineMethod(URIError.prototype, "name", "URIError");
$defineMethod(URIError.prototype, "message", "");

export class EvalError extends Error {}
$defineMethod(EvalError.prototype, "name", "EvalError");
$defineMethod(EvalError.prototype, "message", "");
