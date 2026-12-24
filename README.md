# ChronoVDF — Native Protocol 25 BN254 Fr MinRoot Physical-Time Cryptography on Stellar Protocol 30

> **"Physical elapsed time on-chain — Zero Oracles, Zero MPC Committees."**
> Unbiasable Randomness Beacon & Zero-Committee Time-Lock Capsules powered by native Protocol 25 `BN254 Fr` MinRoot Verifiable Delay Functions on Stellar Soroban.

![ChronoVDF Keynote](web/public/poster.jpg)

---

## Live Links & Verified On-Chain Proofs

| Artifact | Live Link |
|---|---|
| **Live Web App (Browser MinRoot VDF Prover + Time Capsules)** | https://stellar-chronovdf.vercel.app |
| **1080p Demo Video (Unlisted YouTube)** | https://youtu.be/Hhd8WB08srY |
| **DoraHacks BUIDL (`Stellar Hacks: Full Orbit`)** | https://dorahacks.io/build/56323 |
| **ChronoVDF Contract (`14,018 B` · 7 fns · Protocol 25 BN254 Fr)** | [`CAWECZPCXFOWAMKRRAQOGC46OCU3LW75I5TIDNGUNHMWBZEHW5KT32ES`](https://stellar.expert/explorer/testnet/contract/CAWECZPCXFOWAMKRRAQOGC46OCU3LW75I5TIDNGUNHMWBZEHW5KT32ES) |
| **Genesis Proof A — 50-Step Unbiasable VDF Beacon Verified in 1 TX** | [`08dcdbedeff6...22515d`](https://stellar.expert/explorer/testnet/tx/08dcdbedeff6d1f37e6db8c94fde86f7278da6ef0978cf710fbad1f26422515d) |
| **Genesis Proof B — 60-Step Multi-Chunk Time-Lock Capsule Unlocked (+5 XLM + Sealed Bid Decrypted)** | [`d2ee2489acf0...b26fefe`](https://stellar.expert/explorer/testnet/tx/d2ee2489acf0970e43d78dd32a9bd8e7b8eb42777d8a34f75298ce511b26fefe) |

---

## First-Principles Cryptography: Why `BN254 Fr` MinRoot?

Public blockchains cannot measure wall-clock elapsed time or generate unbiasable randomness without trusting off-chain Oracles or MPC threshold committees.

**ChronoVDF** exploits a fundamental algebraic property of Stellar Protocol 25's native `BN254` scalar field `Fr` (order `r = 0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001`):

- Since `r ≡ 2 (mod 5)`, `gcd(5, r - 1) = 1`. Therefore `x → x^{1/5} mod r` is a **unique bijection** with inverse exponent `d = 5^{-1} mod (r - 1) = 0x26b6a528b427b35493736af8679aad17535cb9d394945a0dcfe7f7a98ccccccd` (254 bits).
- **Prover (Slow, Strictly Sequential, Unparallelizable):** Must compute `x_i = (x_{i-1} + i)^d mod r` step-by-step (approx. 380 field multiplications per step). Even a 10,000-core GPU cluster cannot compute step `i + 1` before finishing step `i`.
- **On-Chain Verifier (Instant Native Protocol 25 Host Call):** Executes `env.crypto().bn254().fr_pow(&y_i, 5) == bn254.fr_add(&x_{i-1}, &i)` (approx. 3 field multiplications per step — **`127×` prover-to-verifier cryptographic asymmetry**!).
- **Unbounded Checkpointed Proofs (`verify_vdf_chunk`):** Supports arbitrary delay `T` via incremental verified chunks.
- **Two Unlocked Primitives:**
  1. **Unbiasable Randomness Beacon:** Maps live Stellar Mainnet ledger hashes to canonical `Fr` seeds; computing `T` sequential 5th-roots strictly exceeds the ledger close window so validator cartels cannot bias outcomes.
  2. **Zero-Committee Time-Lock Capsules:** Locks ciphertext encrypted under `SHA-256(final_y)` alongside escrowed XLM; any permissionless solver collects the bounty and unlocks the capsule once physical time has elapsed.

---

## Cryptographic Design Notes (Beacons vs. Time-Lock Capsules)

- **Zero-Trapdoor Randomness Beacon (`kind = 1`) & Escrow Time-Locks:** Locking XLM or launching an unbiasable Beacon round requires **zero precomputation and zero trapdoor** — the creator only supplies a canonical `BN254 Fr` seed `x_0` (e.g. `SHA-256(mainnet_ledger_hash) mod r`). Funds and beacon finality remain mathematically locked until `T` unparallelizable sequential 5th-roots are proved and verified via native Protocol 25 `bn254.fr_pow(y, 5)`.
- **Sealed-Bid Ciphertext Capsule (`kind = 2`):** Because MinRoot has no RSA trapdoor, our interactive demo uses short verifiable delays (`20–80` steps) to demonstrate full end-to-end encryption/decryption keyed by `SHA-256(final_y)`; long-horizon production deployments compose this primitive with parallel Beacon rounds or witness encryption.

---

## Verification & Quick Reproduction

```bash
# 1. Run all 12 Rust unit & adversarial tests (0 warnings)
cargo test --workspace

# 2. Zero-key independent live audit (verifies solvency + decrypts Capsule #2 Sealed Bid)
cd scripts && node verify-live.mjs
```
