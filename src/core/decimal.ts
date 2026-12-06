/** An exact decimal number: `m` * 10^-`s`, with `s` >= 0 and no trailing zero in `m` while `s` > 0. */
export interface Dec {
  m: bigint;
  s: number;
}

export const MAX_SAFE = 9007199254740991;

function normalize(m: bigint, s: number): Dec {
  if (s < 0) {
    return { m: m * 10n ** BigInt(-s), s: 0 };
  }
  while (s > 0 && m % 10n === 0n) {
    m /= 10n;
    s -= 1;
  }
  return { m, s };
}

export function decParse(text: string): Dec {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match) {
    throw new Error(`not a decimal literal: ${text}`);
  }
  const [, sign, int, frac = "", exp = "0"] = match;
  const m = BigInt(int + frac) * (sign === "-" ? -1n : 1n);
  return normalize(m, frac.length - Number(exp));
}

/** The shortest decimal that reads back as the double `x`, or the decimal of the integer `x`. */
export function decOf(x: number | bigint): Dec {
  return decParse(String(x));
}

export function decToNumber(d: Dec): number {
  return Number(`${d.m}e-${d.s}`);
}

function align(a: Dec, b: Dec): [bigint, bigint, number] {
  const s = Math.max(a.s, b.s);
  return [a.m * 10n ** BigInt(s - a.s), b.m * 10n ** BigInt(s - b.s), s];
}

export function decAdd(a: Dec, b: Dec): Dec {
  const [x, y, s] = align(a, b);
  return normalize(x + y, s);
}

export function decSub(a: Dec, b: Dec): Dec {
  const [x, y, s] = align(a, b);
  return normalize(x - y, s);
}

export function decCmp(a: Dec, b: Dec): number {
  const [x, y] = align(a, b);
  return x < y ? -1 : x > y ? 1 : 0;
}

export function decHalf(a: Dec): Dec {
  return normalize(a.m * 5n, a.s + 1);
}

/** Whether `a` divided by `b` leaves no remainder. `b` is non-zero. */
export function decIsMultiple(a: Dec, b: Dec): boolean {
  const [x, y] = align(a, b);
  return x % y === 0n;
}

/** `a` / `b` as an integer. The caller has checked that `a` is a multiple of `b`. */
export function decQuotient(a: Dec, b: Dec): bigint {
  const [x, y] = align(a, b);
  return x / y;
}

export function decSignificantDigits(d: Dec): number {
  if (d.m === 0n) {
    return 1;
  }
  let digits = (d.m < 0n ? -d.m : d.m).toString();
  digits = digits.replace(/0+$/, "");
  return digits.length;
}

const view = new DataView(new ArrayBuffer(8));

/** The neighbouring double above (`up`) or below `x`. `x` is finite. */
export function nextDouble(x: number, up: boolean): number {
  if (x === 0) {
    return up ? Number.MIN_VALUE : -Number.MIN_VALUE;
  }
  view.setFloat64(0, x);
  const bits = view.getBigUint64(0);
  view.setBigUint64(0, x > 0 === up ? bits + 1n : bits - 1n);
  // Adding 0 turns -0 into 0.
  return view.getFloat64(0) + 0;
}
