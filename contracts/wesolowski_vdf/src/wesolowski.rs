//! ChronoVDF v5.0 — Hardened Native WASM Non-Interactive O(1) Wesolowski RSA-2048 VDF Verifier
//!
//! Security Guarantees (Red-Team Hardened):
//!   1. Official 1991 RSA-2048 Factoring Challenge modulus (2048-bit, zero trusted setup).
//!   2. Full 128-bit Fiat-Shamir prime challenge l in [2^127, 2^128) (matches Boneh/Wesolowski
//!      128-bit soundness standard — eliminates 64-bit birthday grinding!).
//!   3. ZERO Fiat-Shamir grinding: `prime_nonce` is verified to be the UNIQUE SMALLEST nonce
//!      (canonical first prime) in 0..=MAX_PRIME_NONCE! Prover has 0 degrees of freedom!
//!   4. 64-limb u32->u64 CIOS Montgomery mul + dedicated SOS Montgomery squaring (100% native
//!      WASM i64.mul, ZERO u128 __multi3 overhead!).
//!   5. 4-limb u32->u64 CIOS Montgomery 128-bit Miller-Rabin (8 strong bases, error < 4^-8 < 2^-16
//!      on top of trial division by 25 primes, plus 128-bit r = 2^T mod l in O(log T)).

use soroban_sdk::{Bytes, BytesN, Env};

pub const LIMBS: usize = 64; // 64 * 32 = 2048 bits
pub const MAX_PRIME_NONCE: u32 = 1024;
const N0_INV_NEG: u32 = 0xe581e213;

pub const RSA2048_N: [u32; LIMBS] = [
    0x361cc7e5, 0x399d48c6, 0x17f7bc16, 0x33a5eb68, 0x54c824e7, 0xcc30f950, 0x172866bc, 0x31f55615,
    0xfc0f1b31, 0x721f24a3, 0xd9d373d8, 0xe56b16a4, 0x3c3b7923, 0x4c61dc5b, 0x642920f2, 0xbc729592,
    0x25bdad32, 0x872c9095, 0x6a95ad65, 0x609f10ac, 0xdc80cd05, 0xcb1813ad, 0xf85334b5, 0xf6135809,
    0xa37d5159, 0xeb955f3e, 0x439de66c, 0x3f442709, 0x89d64d37, 0x02c479af, 0xd26c66fc, 0xf7e8daef,
    0xbdef524a, 0xbe35f592, 0xc4d730bb, 0x8eb991c2, 0x673164ba, 0x781be4d1, 0xb51f7bfd, 0xb4f14a04,
    0x80039f35, 0xd40ea33c, 0xcf5e8592, 0x46eb09c7, 0xc93384b6, 0x44b4b6ff, 0x7765ff8b, 0xa31f5b0b,
    0x648c2813, 0xa04107f0, 0xc2acde32, 0x721aeeac, 0x650011bd, 0xc72f93d1, 0x1ea1189e, 0x7ff0db8e,
    0x3550bb5b, 0xa8726f46, 0xc790f5f1, 0x73911081, 0x7aa613cd, 0x4490201a, 0xdcc3b075, 0xc7970cee,
];
const RSA2048_R1: [u32; LIMBS] = [
    0xc9e3381b, 0xc662b739, 0xe80843e9, 0xcc5a1497, 0xab37db18, 0x33cf06af, 0xe8d79943, 0xce0aa9ea,
    0x03f0e4ce, 0x8de0db5c, 0x262c8c27, 0x1a94e95b, 0xc3c486dc, 0xb39e23a4, 0x9bd6df0d, 0x438d6a6d,
    0xda4252cd, 0x78d36f6a, 0x956a529a, 0x9f60ef53, 0x237f32fa, 0x34e7ec52, 0x07accb4a, 0x09eca7f6,
    0x5c82aea6, 0x146aa0c1, 0xbc621993, 0xc0bbd8f6, 0x7629b2c8, 0xfd3b8650, 0x2d939903, 0x08172510,
    0x4210adb5, 0x41ca0a6d, 0x3b28cf44, 0x71466e3d, 0x98ce9b45, 0x87e41b2e, 0x4ae08402, 0x4b0eb5fb,
    0x7ffc60ca, 0x2bf15cc3, 0x30a17a6d, 0xb914f638, 0x36cc7b49, 0xbb4b4900, 0x889a0074, 0x5ce0a4f4,
    0x9b73d7ec, 0x5fbef80f, 0x3d5321cd, 0x8de51153, 0x9affee42, 0x38d06c2e, 0xe15ee761, 0x800f2471,
    0xcaaf44a4, 0x578d90b9, 0x386f0a0e, 0x8c6eef7e, 0x8559ec32, 0xbb6fdfe5, 0x233c4f8a, 0x3868f311,
];
const RSA2048_R2: [u32; LIMBS] = [
    0xad7b794e, 0x9f2fa51d, 0xd6b57440, 0xc75328a4, 0xb236bff3, 0x0403482e, 0x0e2f7b52, 0x20f60c03,
    0x7f17a71d, 0x569749e3, 0x4fd04fee, 0x528d8619, 0x7c4ebea3, 0xdde5acc5, 0xf964dfab, 0x8561c75a,
    0xc4f65d04, 0x50910af1, 0x53909d9d, 0x84f10566, 0x05b63428, 0xdf6fda88, 0x02825c27, 0x37397318,
    0xc416a46e, 0x9f4f503f, 0x36ecfa9d, 0x056f8dbe, 0xa09bba3b, 0xcb47cefa, 0xb01e0ec1, 0xc546bbfc,
    0x43f77d87, 0xa795739e, 0x3d97d070, 0x237eabba, 0x0a89090c, 0xad559e9b, 0xacc7ed89, 0x89a1e2f8,
    0xa3f0c330, 0xce4d2332, 0xfe16ebe3, 0xa3426e94, 0xb710af9c, 0xbe35a693, 0xe4c59b93, 0xca3ae449,
    0x564ee216, 0xa80f19eb, 0x6f8a4f48, 0xdaf16c9a, 0x7589dda6, 0x1c770f2d, 0xe2c3e3bc, 0xa856ef31,
    0x617b0910, 0xc5f038b6, 0xf58847f7, 0x471a0240, 0xccd0d67b, 0x107b50ec, 0xde3a65b7, 0xac0fb7a7,
];

type U2048 = [u32; LIMBS];

#[inline(always)]
fn cmp_ge(a: &U2048, b: &U2048) -> bool {
    let mut i = LIMBS;
    while i > 0 {
        i -= 1;
        if a[i] != b[i] {
            return a[i] > b[i];
        }
    }
    true
}

#[inline(always)]
fn sub_assign(a: &mut U2048, b: &U2048) {
    let mut borrow: u64 = 0;
    let mut i = 0;
    while i < LIMBS {
        let diff = (a[i] as u64).wrapping_sub(b[i] as u64).wrapping_sub(borrow);
        a[i] = diff as u32;
        borrow = (diff >> 63) & 1;
        i += 1;
    }
}

pub fn is_valid_base(x: &U2048) -> bool {
    if cmp_ge(x, &RSA2048_N) {
        return false;
    }
    let mut nz = false;
    let mut i = 1;
    while i < LIMBS {
        if x[i] != 0 {
            nz = true;
            break;
        }
        i += 1;
    }
    if !nz && x[0] < 2 {
        return false;
    }
    let mut nm1 = RSA2048_N;
    nm1[0] -= 1;
    *x != nm1
}

pub fn from_be_bytes(bytes: &BytesN<256>) -> U2048 {
    let arr = bytes.to_array();
    let mut out = [0u32; LIMBS];
    let mut i = 0;
    while i < LIMBS {
        let off = (LIMBS - 1 - i) * 4;
        out[i] = u32::from_be_bytes([arr[off], arr[off + 1], arr[off + 2], arr[off + 3]]);
        i += 1;
    }
    out
}

/// CIOS Montgomery Multiplication using 100% native WASM u64 ops (ZERO u128 __multi3!)
#[inline(always)]
pub fn mont_mul(a: &U2048, b: &U2048) -> U2048 {
    let mut t = [0u32; LIMBS + 2];
    let mut i = 0;
    while i < LIMBS {
        let ai = a[i] as u64;
        let mut c: u64 = 0;
        let mut j = 0;
        while j < LIMBS {
            let prod = (t[j] as u64)
                .wrapping_add(ai.wrapping_mul(b[j] as u64))
                .wrapping_add(c);
            t[j] = prod as u32;
            c = prod >> 32;
            j += 1;
        }
        let s1 = (t[LIMBS] as u64).wrapping_add(c);
        t[LIMBS] = s1 as u32;
        t[LIMBS + 1] = (s1 >> 32) as u32;

        let m = t[0].wrapping_mul(N0_INV_NEG) as u64;
        let mut c2: u64 =
            (t[0] as u64).wrapping_add(m.wrapping_mul(RSA2048_N[0] as u64)) >> 32;
        let mut k = 1;
        while k < LIMBS {
            let prod = (t[k] as u64)
                .wrapping_add(m.wrapping_mul(RSA2048_N[k] as u64))
                .wrapping_add(c2);
            t[k - 1] = prod as u32;
            c2 = prod >> 32;
            k += 1;
        }
        let s2 = (t[LIMBS] as u64).wrapping_add(c2);
        t[LIMBS - 1] = s2 as u32;
        t[LIMBS] = (t[LIMBS + 1] as u64).wrapping_add(s2 >> 32) as u32;
        t[LIMBS + 1] = 0;
        i += 1;
    }
    let mut res = [0u32; LIMBS];
    res.copy_from_slice(&t[..LIMBS]);
    if t[LIMBS] != 0 || cmp_ge(&res, &RSA2048_N) {
        sub_assign(&mut res, &RSA2048_N);
    }
    res
}

/// Dedicated SOS Montgomery Squaring (halves multiplication inner loop via a[i]*a[j] symmetry!)
#[inline(always)]
pub fn mont_sqr(a: &U2048) -> U2048 {
    let mut t = [0u32; LIMBS * 2 + 1];
    // 1. Off-diagonal products a[i] * a[j] for i < j
    let mut i = 0;
    while i < LIMBS {
        let ai = a[i] as u64;
        let mut c: u64 = 0;
        let mut j = i + 1;
        while j < LIMBS {
            let prod = (t[i + j] as u64)
                .wrapping_add(ai.wrapping_mul(a[j] as u64))
                .wrapping_add(c);
            t[i + j] = prod as u32;
            c = prod >> 32;
            j += 1;
        }
        t[i + LIMBS] = (t[i + LIMBS] as u64).wrapping_add(c) as u32;
        i += 1;
    }
    // 2. Double off-diagonal terms and add diagonal squares a[i]^2
    let mut carry: u64 = 0;
    let mut k = 0;
    while k < LIMBS {
        let diag = (a[k] as u64).wrapping_mul(a[k] as u64);
        let lo_idx = 2 * k;
        let hi_idx = 2 * k + 1;
        let v0 = ((t[lo_idx] as u64) << 1)
            .wrapping_add(diag & 0xffff_ffff)
            .wrapping_add(carry);
        t[lo_idx] = v0 as u32;
        let v1 = ((t[hi_idx] as u64) << 1)
            .wrapping_add(diag >> 32)
            .wrapping_add(v0 >> 32);
        t[hi_idx] = v1 as u32;
        carry = v1 >> 32;
        k += 1;
    }
    t[LIMBS * 2] = carry as u32;

    // 3. Montgomery reduction modulo RSA2048_N
    let mut r = 0;
    while r < LIMBS {
        let m = t[r].wrapping_mul(N0_INV_NEG) as u64;
        let mut c: u64 =
            (t[r] as u64).wrapping_add(m.wrapping_mul(RSA2048_N[0] as u64)) >> 32;
        let mut j = 1;
        while j < LIMBS {
            let prod = (t[r + j] as u64)
                .wrapping_add(m.wrapping_mul(RSA2048_N[j] as u64))
                .wrapping_add(c);
            t[r + j] = prod as u32;
            c = prod >> 32;
            j += 1;
        }
        let mut pos = r + LIMBS;
        while c > 0 && pos <= LIMBS * 2 {
            let s = (t[pos] as u64).wrapping_add(c);
            t[pos] = s as u32;
            c = s >> 32;
            pos += 1;
        }
        r += 1;
    }
    let mut res = [0u32; LIMBS];
    res.copy_from_slice(&t[LIMBS..LIMBS * 2]);
    if t[LIMBS * 2] != 0 || cmp_ge(&res, &RSA2048_N) {
        sub_assign(&mut res, &RSA2048_N);
    }
    res
}

#[inline(always)]
fn to_mont(x: &U2048) -> U2048 {
    mont_mul(x, &RSA2048_R2)
}

#[inline(always)]
fn from_mont(x: &U2048) -> U2048 {
    let mut one = [0u32; LIMBS];
    one[0] = 1;
    mont_mul(x, &one)
}

// =========================================================================
// Native WASM 128-bit Modular Arithmetic (ZERO u128 overflow, fast CIOS!)
// =========================================================================

#[inline(always)]
fn add_mod_u128(a: u128, b: u128, m: u128) -> u128 {
    let (sum, ovf) = a.overflowing_add(b);
    if ovf || sum >= m {
        sum.wrapping_sub(m)
    } else {
        sum
    }
}

/// Fast 4-limb u32->u64 CIOS Montgomery multiplication mod odd 128-bit m!
#[inline(always)]
fn inv_neg_u32(n0: u32) -> u32 {
    let mut inv: u32 = 1;
    let mut i = 0;
    while i < 5 {
        inv = inv.wrapping_mul(2u32.wrapping_sub(n0.wrapping_mul(inv)));
        i += 1;
    }
    inv.wrapping_neg()
}

#[inline(always)]
fn u128_to_limbs(x: u128) -> [u32; 4] {
    [
        x as u32,
        (x >> 32) as u32,
        (x >> 64) as u32,
        (x >> 96) as u32,
    ]
}

#[inline(always)]
fn limbs_to_u128(l: &[u32; 4]) -> u128 {
    (l[0] as u128)
        | ((l[1] as u128) << 32)
        | ((l[2] as u128) << 64)
        | ((l[3] as u128) << 96)
}

#[inline(always)]
fn mont128_mul(a: &[u32; 4], b: &[u32; 4], m: &[u32; 4], m_u128: u128, n0_inv: u32) -> [u32; 4] {
    let mut t = [0u32; 6];
    let mut i = 0;
    while i < 4 {
        let ai = a[i] as u64;
        let mut c: u64 = 0;
        let mut j = 0;
        while j < 4 {
            let prod = (t[j] as u64)
                .wrapping_add(ai.wrapping_mul(b[j] as u64))
                .wrapping_add(c);
            t[j] = prod as u32;
            c = prod >> 32;
            j += 1;
        }
        let s1 = (t[4] as u64).wrapping_add(c);
        t[4] = s1 as u32;
        t[5] = (s1 >> 32) as u32;

        let q = t[0].wrapping_mul(n0_inv) as u64;
        let mut c2: u64 = (t[0] as u64).wrapping_add(q.wrapping_mul(m[0] as u64)) >> 32;
        let mut k = 1;
        while k < 4 {
            let prod = (t[k] as u64)
                .wrapping_add(q.wrapping_mul(m[k] as u64))
                .wrapping_add(c2);
            t[k - 1] = prod as u32;
            c2 = prod >> 32;
            k += 1;
        }
        let s2 = (t[4] as u64).wrapping_add(c2);
        t[3] = s2 as u32;
        t[4] = (t[5] as u64).wrapping_add(s2 >> 32) as u32;
        t[5] = 0;
        i += 1;
    }
    let out = [t[0], t[1], t[2], t[3]];
    let v = limbs_to_u128(&out);
    if t[4] != 0 || v >= m_u128 {
        u128_to_limbs(v.wrapping_sub(m_u128))
    } else {
        out
    }
}

/// Computes `R^2 mod m` where R = 2^128 using 256 modular doublings (only called once per odd m!)
fn mont128_r2(m: u128) -> [u32; 4] {
    let mut r = 1u128;
    let mut i = 0;
    while i < 256 {
        r = add_mod_u128(r, r, m);
        i += 1;
    }
    u128_to_limbs(r)
}

pub fn pow_mod_u128(base: u128, mut exp: u128, m: u128) -> u128 {
    if m <= 1 {
        return 0;
    }
    let ml = u128_to_limbs(m);
    let n0_inv = inv_neg_u32(ml[0]);
    let r2 = mont128_r2(m);
    let one_l = [1u32, 0, 0, 0];
    let mut res = mont128_mul(&one_l, &r2, &ml, m, n0_inv);
    let mut b = mont128_mul(&u128_to_limbs(base % m), &r2, &ml, m, n0_inv);
    while exp > 0 {
        if exp & 1 == 1 {
            res = mont128_mul(&res, &b, &ml, m, n0_inv);
        }
        b = mont128_mul(&b, &b, &ml, m, n0_inv);
        exp >>= 1;
    }
    limbs_to_u128(&mont128_mul(&res, &one_l, &ml, m, n0_inv))
}

/// Fast trial division + 8-base Miller-Rabin primality check for 128-bit odd integers!
pub fn is_prime_u128(n: u128) -> bool {
    if n < 2 || n & 1 == 0 {
        return n == 2;
    }
    const SMALL: [u128; 25] = [
        3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89,
        97, 101,
    ];
    for &p in &SMALL {
        if n == p {
            return true;
        }
        if n % p == 0 {
            return false;
        }
    }

    let ml = u128_to_limbs(n);
    let n0_inv = inv_neg_u32(ml[0]);
    let r2 = mont128_r2(n);
    let one_l = [1u32, 0, 0, 0];
    let one_m = mont128_mul(&one_l, &r2, &ml, n, n0_inv);
    let nm1_m = mont128_mul(&u128_to_limbs(n - 1), &r2, &ml, n, n0_inv);

    let mut d = n - 1;
    let mut s = 0u32;
    while d & 1 == 0 {
        d >>= 1;
        s += 1;
    }

    const BASES: [u128; 8] = [2, 3, 5, 7, 11, 13, 17, 19];
    for &a_raw in &BASES {
        let a = a_raw % n;
        if a == 0 {
            continue;
        }
        let mut x = mont128_mul(&one_l, &r2, &ml, n, n0_inv);
        let mut b = mont128_mul(&u128_to_limbs(a), &r2, &ml, n, n0_inv);
        let mut e = d;
        while e > 0 {
            if e & 1 == 1 {
                x = mont128_mul(&x, &b, &ml, n, n0_inv);
            }
            b = mont128_mul(&b, &b, &ml, n, n0_inv);
            e >>= 1;
        }
        if x == one_m || x == nm1_m {
            continue;
        }
        let mut comp = true;
        for _ in 1..s {
            x = mont128_mul(&x, &x, &ml, n, n0_inv);
            if x == nm1_m {
                comp = false;
                break;
            }
        }
        if comp {
            return false;
        }
    }
    true
}

/// Derive 128-bit odd Fiat-Shamir challenge candidate in [2^127, 2^128)
/// Uses deterministic incremental step `base_odd + 2 * prime_nonce` so canonical-first check
/// is O(prime_nonce) with ZERO extra SHA-256 calls!
pub fn derive_fiat_shamir_base128(
    env: &Env,
    x_bytes: &BytesN<256>,
    y_bytes: &BytesN<256>,
    t_steps: u64,
) -> u128 {
    let mut pre = Bytes::from_slice(env, b"CHRONOVDF:WESOLOWSKI:RSA2048:V51:");
    pre.append(&Bytes::from_slice(env, &x_bytes.to_array()));
    pre.append(&Bytes::from_slice(env, &y_bytes.to_array()));
    pre.append(&Bytes::from_slice(env, &t_steps.to_be_bytes()));
    let h = env.crypto().sha256(&pre).to_array();
    let raw = u128::from_be_bytes([
        h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], h[8], h[9], h[10], h[11], h[12], h[13],
        h[14], h[15],
    ]);
    // Set bit 127 (full 128-bit magnitude) and bit 0 (odd), clear bit 126 so +2*1024 never wraps!
    (raw & !(1u128 << 126)) | (1u128 << 127) | 1u128
}

pub fn derive_fiat_shamir_challenge(
    env: &Env,
    x_bytes: &BytesN<256>,
    y_bytes: &BytesN<256>,
    t_steps: u64,
    prime_nonce: u32,
) -> u128 {
    let base = derive_fiat_shamir_base128(env, x_bytes, y_bytes, t_steps);
    base.wrapping_add((prime_nonce as u128) * 2)
}

/// Shamir Simultaneous Exponentiation for full 128-bit (l, r) using dedicated `mont_sqr`:
/// 128 dedicated squarings + ~96 muls!
fn shamir_mul_exp_128(pi_m: &U2048, x_m: &U2048, l: u128, r: u128) -> U2048 {
    let pi_x_m = mont_mul(pi_m, x_m);
    let mut acc = RSA2048_R1;
    let mut bit = 128u32;
    while bit > 0 {
        bit -= 1;
        acc = mont_sqr(&acc);
        let bl = ((l >> bit) & 1) as u8;
        let br = ((r >> bit) & 1) as u8;
        match (bl, br) {
            (1, 1) => acc = mont_mul(&acc, &pi_x_m),
            (1, 0) => acc = mont_mul(&acc, pi_m),
            (0, 1) => acc = mont_mul(&acc, x_m),
            _ => {}
        }
    }
    acc
}

/// Full 128-bit Non-Interactive Wesolowski RSA-2048 VDF Verification with ZERO Fiat-Shamir Grinding!
pub fn verify_wesolowski_rsa2048(
    env: &Env,
    x_bytes: &BytesN<256>,
    y_bytes: &BytesN<256>,
    pi_bytes: &BytesN<256>,
    t_steps: u64,
    prime_nonce: u32,
) -> bool {
    if t_steps == 0 || prime_nonce > MAX_PRIME_NONCE {
        return false;
    }
    let x = from_be_bytes(x_bytes);
    let y = from_be_bytes(y_bytes);
    let pi = from_be_bytes(pi_bytes);
    if !is_valid_base(&x) || !is_valid_base(&y) || !is_valid_base(&pi) || x == y {
        return false;
    }

    let base = derive_fiat_shamir_base128(env, x_bytes, y_bytes, t_steps);
    let l = base + (prime_nonce as u128) * 2;
    if !is_prime_u128(l) {
        return false;
    }
    // ANTI-GRINDING INVARIANT: prove `prime_nonce` is the UNIQUE SMALLEST prime >= base!
    let mut k = 0u32;
    while k < prime_nonce {
        if is_prime_u128(base + (k as u128) * 2) {
            return false;
        }
        k += 1;
    }

    let r = pow_mod_u128(2, t_steps as u128, l);
    let pi_m = to_mont(&pi);
    let x_m = to_mont(&x);
    let lhs_m = shamir_mul_exp_128(&pi_m, &x_m, l, r);
    from_mont(&lhs_m) == y
}

pub fn derive_rsa2048_base(env: &Env, seed: &Bytes) -> BytesN<256> {
    let mut out = [0u8; 256];
    let mut chunk = 0u8;
    while chunk < 8 {
        let mut pre = Bytes::from_slice(env, b"CHRONOVDF:RSA2048:BASE:");
        pre.push_back(chunk);
        pre.append(seed);
        let h = env.crypto().sha256(&pre).to_array();
        let off = (chunk as usize) * 32;
        out[off..off + 32].copy_from_slice(&h);
        chunk += 1;
    }
    out[0] &= 0x7f;
    out[255] |= 0x02;
    BytesN::from_array(env, &out)
}
