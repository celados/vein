const HEX = "0123456789ABCDEF";

function isUnreserved(c: number): boolean {
  return (
    (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 45 || c === 95 ||
    c === 46 || c === 33 || c === 126 || c === 42 || (c >= 39 && c <= 41)
  );
}

function isReserved(c: number): boolean {
  return (
    c === 59 || c === 47 || c === 63 || c === 58 || c === 64 || c === 38 || c === 61 || c === 43 || c === 36 ||
    c === 44 || c === 35
  );
}

function percent(byte: number): string {
  return "%" + $charAt(HEX, byte >> 4) + $charAt(HEX, byte & 15);
}

function encode(text: string, keepReserved: boolean): string {
  let out = "";
  let from = 0;
  const n = $strLength(text);
  for (let i = 0; i < n; i++) {
    const c = $charCodeAt(text, i);
    if (isUnreserved(c) || (keepReserved && isReserved(c))) continue;
    out += $strSlice(text, from, i);
    const cp = $codePointAt(text, i);
    if (cp > 0xffff) i++;
    from = i + 1;
    if (cp < 0x80) out += percent(cp);
    else if (cp < 0x800) out += percent(0xc0 | (cp >> 6)) + percent(0x80 | (cp & 63));
    else if (cp < 0x10000) {
      out += percent(0xe0 | (cp >> 12)) + percent(0x80 | ((cp >> 6) & 63)) + percent(0x80 | (cp & 63));
    } else {
      out += percent(0xf0 | (cp >> 18)) + percent(0x80 | ((cp >> 12) & 63));
      out += percent(0x80 | ((cp >> 6) & 63)) + percent(0x80 | (cp & 63));
    }
  }
  return from === 0 ? text : out + $strSlice(text, from, n);
}

function hexDigit(text: string, i: number): number {
  const c = $charCodeAt(text, i);
  if (c >= 48 && c <= 57) return c - 48;
  if (c >= 65 && c <= 70) return c - 55;
  if (c >= 97 && c <= 102) return c - 87;
  throw new URIError("URI malformed");
}

function escapedByte(text: string, i: number): number {
  if ($charCodeAt(text, i) !== 37) throw new URIError("URI malformed");
  return hexDigit(text, i + 1) * 16 + hexDigit(text, i + 2);
}

function decode(text: string, keepReserved: boolean): string {
  let out = "";
  let from = 0;
  const n = $strLength(text);
  let i = 0;
  while (i < n) {
    if ($charCodeAt(text, i) !== 37) {
      i++;
      continue;
    }
    const start = i;
    const lead = escapedByte(text, i);
    i += 3;
    let cp = lead;
    if (lead >= 0x80) {
      const more = lead >= 0xc2 && lead <= 0xdf ? 1 : lead >= 0xe0 && lead <= 0xef ? 2 : lead >= 0xf0 && lead <= 0xf4 ? 3 : 0;
      if (more === 0) throw new URIError("URI malformed");
      cp = lead & (0x3f >> more);
      for (let k = 0; k < more; k++) {
        const b = escapedByte(text, i);
        if (b < 0x80 || b > 0xbf) throw new URIError("URI malformed");
        cp = cp * 64 + (b & 63);
        i += 3;
      }
      const tooShort = (more === 2 && cp < 0x800) || (more === 3 && cp < 0x10000);
      if (tooShort || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) throw new URIError("URI malformed");
    } else if (keepReserved && isReserved(cp)) {
      continue;
    }
    out += $strSlice(text, from, start) + $fromCodePoint(cp);
    from = i;
  }
  return from === 0 ? text : out + $strSlice(text, from, n);
}

export function encodeURIComponent(uriComponent: unknown): string {
  return encode($toString(uriComponent), false);
}

export function encodeURI(uri: unknown): string {
  return encode($toString(uri), true);
}

export function decodeURIComponent(encodedURIComponent: unknown): string {
  return decode($toString(encodedURIComponent), false);
}

export function decodeURI(encodedURI: unknown): string {
  return decode($toString(encodedURI), true);
}
