# ChronoVDF v2.0 — Optimistic O(log T) Bisection & Native BN254 Fr MinRoot VDF on Stellar Protocol 30

**Live Production App:** https://stellar-chronovdf.vercel.app  
**Demo Video:** https://youtu.be/Hhd8WB08srY  
**GitHub Repository:** https://github.com/PhucPM89/stellar-chronovdf  
**Live Protocol 30 Contract:** `CALLRLIIQHDQN26JKYKWFWI7NAQMHWVLDFHDDI6UH6SG5AV6H3KWNDN7` (`34,287 B` optimized WASM · `22` entrypoints · `0` stroops solvency drift)

## Problem Statement
Public smart-contract blockchains cannot measure wall-clock elapsed time or generate unbiasable randomness without trusting off-chain VRF oracles or threshold MPC committees. Naive on-chain VDF verifiers also hit Soroban CPU budgets beyond a few hundred steps.

## Architecture & First-Principles Breakthrough (ChronoVDF v2.0)
ChronoVDF v2.0 exploits Stellar's native **Protocol 25 BN254 scalar field (`Fr`)** host functions (`r ≡ 2 (mod 5)`, so `x -> x^{1/5} mod r` is a unique unparallelizable sequential bijection with **127×** native verification asymmetry: approx. 380 field multiplications to prove vs. approx. 3 via `bn254.fr_pow(y, 5)`), unified across three production modes:

1. **Mode A — Direct MinRoot VDF:** Instant 1-TX unbiasable randomness beacons and Zero-Committee Time-Lock Capsules (`K = SHA-256(final_y)`).
2. **Mode B — Optimistic `O(log T)` Interactive Bisection VDF (Up to `1,000,000` Steps in `O(1)` Gas):** Bonded solvers finalize deep real wall-clock VDF chains (`25,000..1,000,000` sequential steps) in a single `O(1)` Soroban TX. Any watchtower can dispute a forged output via `ceil(log2 T)` binary-search turns, ending in **one single native `bn254.fr_pow(hi_x, 5) == lo_x + hi`** check that slashes **100%** of the cheater's bond (and anti-griefing slashes false challengers).
3. **Mode C — `IChronoBeacon` Cross-Contract Oracle & MEV-Proof Fair Auction:** Any Soroban DeFi protocol can read `get_beacon_randomness(round_id, is_optimistic)`. Includes a live commit-reveal Fair Auction that atomically rejects late bids once VDF output exists.

## Verified Live Protocol 30 Testnet Proofs
- **25,000-Step Real Sequential VDF Finalized in 1 `O(1)` TX (Ledger `#6424113`):** `https://stellar.expert/explorer/testnet/tx/319f5d01a3706cb7e041f1b603784bd7dde8af8f7a3a588ade5a7e3bf3c78f51`
- **Live 4-Round `O(log T)` Bisection Fraud-Proof 100% Bond Slash (Ledger `#6424125`):** `https://stellar.expert/explorer/testnet/tx/911a8d00f7b2ad79ebfd1c07ad57c4fca946a608b3d7865e67197e86948a4589`
- **Live MEV-Proof Fair Auction Settled via `IChronoBeacon` (Ledger `#6424131`):** `https://stellar.expert/explorer/testnet/tx/c8caca1597a6749a1d8cea61b76df6cec4d42e06b993185d554c8e6e81682a63`
- **Genesis Beacon #1 (50 Steps in 1 TX, Ledger `#6424101`):** `https://stellar.expert/explorer/testnet/tx/1c94e9c08483058d4c7b039437392c9cb5acc8fa0fcb6a884dde715aeeab97ff`
- **Time-Lock Capsule #2 Decrypted On-Chain (60 Steps, Ledger `#6424104`):** `https://stellar.expert/explorer/testnet/tx/e3ddd676ad1cc051a238309cc5414ed79e85191bcaecb40cc1729a2734f320f9`

## Verification Suite
- `cargo test --workspace` -> **22/22 PASS** (0 warnings, including full 1,024-step bisection fraud proof, anti-griefing challenger slash, solver/challenger timeouts, and MEV auction guards)
- `node scripts/verify-live.mjs` -> **100% PASS** (`25,130` steps settled, `0` stroops solvency drift)
- `node scripts/chrono-solver.mjs --once` -> Autonomous zero-key watchtower recomputation verified
- Live Web App (`https://stellar-chronovdf.vercel.app`) -> Browser MinRoot Prover, `O(log T)` Bisection Arena, Live Mainnet Entropy Clock, **9/9 Live On-Chain Attack Lab**, and Solvency Auditor
