# ChronoVDF — DoraHacks Submission Pack (Stellar Hacks: Full Orbit)

## BUIDL Name
ChronoVDF

## Vision / Tagline (<= 256 chars)
Native Protocol 25 BN254 Fr MinRoot Verifiable Delay Function on Stellar Protocol 30: unparallelizable sequential 5th-root proving vs 127x faster native on-chain fr_pow(y, 5) verification — powering unbiasable randomness beacons & zero-committee Time-Lock Capsules.

## Live Demo URL
https://stellar-chronovdf.vercel.app

## GitHub Repository
https://github.com/PhucPM89/stellar-chronovdf

## Demo Video (Unlisted YouTube)
https://youtu.be/Hhd8WB08srY

## Project Description (Markdown)
### First-Principles Cryptography: Physical Time On-Chain Without Oracles or MPC
Public blockchains cannot measure wall-clock elapsed time or produce unbiasable randomness without trusting off-chain VRF oracles or threshold committees.

**ChronoVDF** exploits a fundamental algebraic property of Stellar Protocol 25's native `BN254` scalar field `Fr` (order `r = 0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001`):

- Since `r ≡ 2 (mod 5)`, `gcd(5, r - 1) = 1`. Therefore `x → x^{1/5} mod r` is a **unique sequential bijection** with 254-bit inverse exponent `d = 5^{-1} mod (r - 1)`.
- **Prover (Strictly Sequential, Unparallelizable):** Must compute `x_i = (x_{i-1} + i)^d mod r` step-by-step (approx. 380 field multiplications per step). Even a 10,000-core GPU cluster cannot compute step `i + 1` before finishing step `i`.
- **On-Chain Verifier (Instant Native Host Call):** Executes `env.crypto().bn254().fr_pow(&y_i, 5) == bn254.fr_add(&x_{i-1}, &i)` (approx. 3 field multiplications per step — **`127×` prover-to-verifier cryptographic asymmetry**!).
- **Unbounded Checkpointed Proofs (`verify_vdf_chunk`):** Enforces strict canonical `< r` bounds, binds round counters against cycle shortcuts, and supports arbitrary delay `T` via incremental verified chunks.
- **Two Unlocked Primitives:**
  1. **Zero-Trapdoor Randomness Beacon (`kind = 1`):** Bridges live Stellar Public Mainnet ledger hashes directly into canonical `BN254 Fr` seeds, eliminating validator last-revealer bias completely.
  2. **Zero-Committee Time-Lock Capsules (`kind = 2`):** Locks XLM escrow and sealed ciphertext encrypted under `SHA-256(final_y)`; any permissionless solver collects the bounty and unlocks the capsule once physical sequential time elapses.

### Live Verifiable Proofs on Stellar Protocol 30 Testnet & Public Mainnet
- **Live Web App (Browser MinRoot VDF Prover + Time Capsules + Mainnet Clock):** https://stellar-chronovdf.vercel.app
- **1080p Demo Video (Unlisted YouTube):** https://youtu.be/Hhd8WB08srY
- **Source Code (MIT · 12/12 Rust Tests):** https://github.com/PhucPM89/stellar-chronovdf
- **`ChronoVDF` Contract (`14,018 B` · 7 exported fns · Protocol 25 BN254 Fr):** `CAWECZPCXFOWAMKRRAQOGC46OCU3LW75I5TIDNGUNHMWBZEHW5KT32ES`
- **Genesis Beacon #1 (50 BN254 Fr MinRoot Steps Verified in 1 TX):** `08dcdbedeff6d1f37e6db8c94fde86f7278da6ef0978cf710fbad1f26422515d` (`+2.00 XLM` Solver Bounty)
- **Genesis Time-Capsule #2 (60 MinRoot Steps Across 2 Chunks):** `d2ee2489acf0970e43d78dd32a9bd8e7b8eb42777d8a34f75298ce511b26fefe` (`+5.00 XLM` Escrow Unlocked + Sealed Bid Decrypted via `SHA-256(final_y)`)
- **Live Solvency & Proofs:** `100% SOLVENT` · `150` MinRoot Steps Verified On-Chain · `11.00 XLM` Bounties & Escrow Released · `0` stroops drift.
- **12/12 Rust Unit & Adversarial Tests PASS · 7/7 Live On-Chain Attack Lab Guards · Live Browser CPU MinRoot Benchmark (`120 → 240` steps) · Live Horizon Mainnet Entropy Clock.**

### Independent Zero-Key Verification (30 Seconds)
```bash
git clone https://github.com/PhucPM89/stellar-chronovdf.git
cd stellar-chronovdf
cargo test --workspace              # 12/12 Rust unit & adversarial tests (0 warnings)
cd scripts && node verify-live.mjs  # Zero-key live audit + Capsule #2 decryption proof
```
