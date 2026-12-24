# ChronoVDF v2.0 — Optimistic O(log T) Bisection & Native BN254 Fr MinRoot VDF on Stellar Protocol 30

**Live Production App:** [https://stellar-chronovdf.vercel.app](https://stellar-chronovdf.vercel.app)  
**Keynote Demo Video:** [https://youtu.be/Hhd8WB08srY](https://youtu.be/Hhd8WB08srY)  
**Live Protocol 30 Contract:** [`CALLRLIIQHDQN26JKYKWFWI7NAQMHWVLDFHDDI6UH6SG5AV6H3KWNDN7`](https://stellar.expert/explorer/testnet/contract/CALLRLIIQHDQN26JKYKWFWI7NAQMHWVLDFHDDI6UH6SG5AV6H3KWNDN7) (`34,287 B` optimized WASM · `22` exported functions · `0` stroops solvency drift)

> **What is new in v2.0?** ChronoVDF v2.0 shatters the Soroban CPU step ceiling by combining **native Protocol 25 BN254 Fr MinRoot cryptography** with **Optimistic `O(log T)` Interactive Bisection Fraud Proofs** (scaling up to **1,000,000 sequential steps in `O(1)` gas**) and a live **`IChronoBeacon` MEV-Proof Fair Auction** consumer primitive.

---

## Three On-Chain Modes in One Audited Protocol 30 Contract

### Mode A — Direct Native BN254 `Fr` MinRoot Verification (Instant 1-TX & Multi-Chunk)
On Stellar's native BN254 scalar field (`r = 0x30644e72...0000001`), `r ≡ 2 (mod 5)`, so `gcd(5, r - 1) = 1`.
- **Prover (strictly sequential):** `x_i = (x_{i-1} + i)^d mod r` where `d = 5^{-1} mod (r - 1)` requires approx. `380` field multiplications per step and cannot be parallelized across GPUs.
- **Verifier (Protocol 25 host call):** `bn254.fr_pow(y_i, 5) == x_{i-1} + i` executes in approx. `3` multiplications (**127×** native verification asymmetry).
- Supports **Unbiasable Randomness Beacons** and **Zero-Committee Time-Lock Capsules** (`K = SHA-256(final_y)`).

### Mode B — Optimistic `O(log T)` Interactive Bisection VDF (Up to `1,000,000` Steps in `O(1)` Gas!)
- **Happy Path (`O(1)` gas):** A bonded solver computes `T = 25,000..1,000,000` real sequential BN254 Fr 5th-roots off-chain and submits a single 32-byte `claimed_final_y`. Once the dispute window closes unchallenged, `finalize_optimistic_vdf` settles all `T` steps in **one constant-gas transaction**.
- **Fraud Proof Path (`O(log T)` binary search + 1 native `fr_pow`):** If a cheater submits a forged output, any watchtower posts a counter-bond via `open_bisection_dispute`. Solver and watchtower narrow `[0, T]` in `ceil(log2 T)` lightweight turns until `hi - lo == 1`. Then `resolve_single_step_proof` executes **ONE single native `bn254.fr_pow(hi_x, 5) == lo_x + hi`** check on-chain — slashing **100%** of the cheater's bond to the watchtower (or slashing a false-dispute griefer to the honest solver) and re-opening the round for liveness.

### Mode C — `IChronoBeacon` Cross-Contract Oracle & MEV-Proof Fair Auction
- Any Soroban DeFi protocol can read `get_beacon_randomness(round_id, is_optimistic)` to consume unbiasable physical-time entropy with zero Chainlink VRF subscriptions and zero MPC committees.
- Built-in **MEV-Proof Commit-Reveal Fair Auction** (`create_fair_auction`, `commit_fair_bid`, `settle_fair_auction`) rejects late bids the instant VDF output exists and pays winners deterministically.

---

## Live Protocol 30 Testnet Proof Receipts (All Independently Verifiable)

| Proof | Ledger | Stellar Expert TX |
| --- | --- | --- |
| **Mode A:** Verify 50 MinRoot steps in 1 TX -> Genesis Beacon #1 finalized | `#6424101` | [`1c94e9c0...ab97ff`](https://stellar.expert/explorer/testnet/tx/1c94e9c08483058d4c7b039437392c9cb5acc8fa0fcb6a884dde715aeeab97ff) |
| **Mode A:** Verify 60 MinRoot steps -> Capsule #2 decrypted & 5 XLM released | `#6424104` | [`e3ddd676...f320f9`](https://stellar.expert/explorer/testnet/tx/e3ddd676ad1cc051a238309cc5414ed79e85191bcaecb40cc1729a2734f320f9) |
| **Mode B:** Submit `O(1)` claim for **25,000 REAL sequential BN254 Fr steps** | `#6424109` | [`be35f466...176ed1`](https://stellar.expert/explorer/testnet/tx/be35f466e0849283fa8507258af7d7610747e66d5a0bd5a0495bb38d35176ed1) |
| **Mode B:** Finalize **25,000-step Optimistic VDF #1** in **1 single `O(1)` TX** | `#6424113` | [`319f5d01...c78f51`](https://stellar.expert/explorer/testnet/tx/319f5d01a3706cb7e041f1b603784bd7dde8af8f7a3a588ade5a7e3bf3c78f51) |
| **Mode B:** Cheating solver submits forged output (corrupted at step `#11`) | `#6424115` | [`3587237c...88189`](https://stellar.expert/explorer/testnet/tx/3587237c15698fde5c05a4ddda6da94043704f01e1a4ab90cb35fe0f9e688189) |
| **Mode B:** 4-round interactive bisection narrows `[0, 16]` -> `[10, 11]` | `#6424124` | [`47bfccb2...e16d04`](https://stellar.expert/explorer/testnet/tx/47bfccb27ea160127d3a9c70033f80116324c7af92c14537d03f6d312de16d04) |
| **Mode B:** Single `bn254.fr_pow` slashes 100% of cheater bond (+8 XLM to Watchtower) | `#6424125` | [`911a8d00...8a4589`](https://stellar.expert/explorer/testnet/tx/911a8d00f7b2ad79ebfd1c07ad57c4fca946a608b3d7865e67197e86948a4589) |
| **Mode C:** Settle MEV-Proof Fair Auction #1 via `IChronoBeacon` (+10 XLM) | `#6424131` | [`c8caca15...682a63`](https://stellar.expert/explorer/testnet/tx/c8caca1597a6749a1d8cea61b76df6cec4d42e06b993185d554c8e6e81682a63) |

---

## Independent Clone & Verify (Zero Private Keys Required)

```bash
# 1. Run all 22 Rust contract & adversarial tests (0 warnings)
cargo test --workspace

# 2. Build optimized Protocol 30 Soroban WASM
stellar contract build

# 3. Audit live Testnet Mode A/B/C state & 0-stroop solvency drift
node scripts/verify-live.mjs

# 4. Run autonomous watchtower scan against live Optimistic VDF rounds
node scripts/chrono-solver.mjs --once

# 5. Launch the interactive Next.js dashboard
cd web && npm install && npm run build && npm run dev
```

See [`AGENTS.md`](./AGENTS.md) for machine-readable verification instructions.
