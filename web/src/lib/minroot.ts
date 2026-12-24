// Native BN254 Scalar Field Fr MinRoot VDF Math (runs live in Browser & Node.js!)
// Field order r = 0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001
// Unique 5th-root exponent d = 5^{-1} mod (r - 1) since gcd(5, r - 1) == 1.

export const BN254_R =
  0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001n;
export const BN254_D =
  0x26b6a528b427b35493736af8679aad17535cb9d394945a0dcfe7f7a98ccccccdn;

export function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0n) {
    if ((e & 1n) === 1n) result = (result * b) % mod;
    b = (b * b) % mod;
    e >>= 1n;
  }
  return result;
}

export function hexToBigInt(hex: string): bigint {
  return BigInt("0x" + hex.replace(/^0x/, ""));
}

export function bigIntToHex32(n: bigint): string {
  return n.toString(16).padStart(64, "0");
}

export function computeMinRootStep(prevHex: string, stepIndex: number): string {
  const cur = hexToBigInt(prevHex);
  const base = (cur + BigInt(stepIndex)) % BN254_R;
  const next = modPow(base, BN254_D, BN254_R);
  return bigIntToHex32(next);
}

export function verifyMinRootStepLocal(
  prevHex: string,
  nextHex: string,
  stepIndex: number
): boolean {
  const prev = hexToBigInt(prevHex);
  const next = hexToBigInt(nextHex);
  if (prev >= BN254_R || next >= BN254_R) return false;
  const y5 = modPow(next, 5n, BN254_R);
  const expected = (prev + BigInt(stepIndex)) % BN254_R;
  return y5 === expected;
}

export function computeMinRootRange(
  startHex: string,
  startStep: number,
  steps: number
): { stepHexes: string[]; finalHex: string; proveMs: number; verifyMs: number } {
  const t0 = performance.now();
  let cur = hexToBigInt(startHex);
  const stepHexes: string[] = [];
  for (let k = 1; k <= steps; k++) {
    const base = (cur + BigInt(startStep + k)) % BN254_R;
    cur = modPow(base, BN254_D, BN254_R);
    stepHexes.push(bigIntToHex32(cur));
  }
  const proveMs = performance.now() - t0;

  // Benchmark verification asymmetry (y^5 == prev + i mod r)
  const v0 = performance.now();
  let prev = hexToBigInt(startHex);
  for (let k = 1; k <= steps; k++) {
    const y = hexToBigInt(stepHexes[k - 1]);
    const y5 = modPow(y, 5n, BN254_R);
    const exp = (prev + BigInt(startStep + k)) % BN254_R;
    if (y5 !== exp) throw new Error(`MinRoot mismatch at step ${startStep + k}`);
    prev = y;
  }
  const verifyMs = Math.max(0.01, performance.now() - v0);

  return {
    stepHexes,
    finalHex: stepHexes[stepHexes.length - 1] || startHex,
    proveMs,
    verifyMs,
  };
}
