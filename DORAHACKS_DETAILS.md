# ChronoVDF v2.0 — Optimistic O(log T) Bisection & Native BN254 Fr MinRoot VDF on Stellar Protocol 30

**Live Production App:** https://stellar-chronovdf.vercel.app  
**Demo Video:** https://youtu.be/Hhd8WB08srY  
**GitHub Repository:** https://github.com/PhucPM89/stellar-chronovdf  
**Live Protocol 30 Contract:** `CB53PQLVCM7SNBRUC4WPWEBW4NGFPFE26XIVTMY7F7D5ESL6K6NWRNY3` (`34,456 B` optimized WASM · `22` entrypoints · `0` stroops solvency drift)

## Problem Statement
Public smart-contract blockchains cannot measure wall-clock elapsed time or generate unbiasable randomness without trusting off-chain VRF oracles or threshold MPC committees. Naive on-chain VDF verifiers also hit Soroban CPU budgets beyond a few hundred steps.

## Architecture & First-Principles Breakthrough (ChronoVDF v2.0)
ChronoVDF v2.0 exploits Stellar's native **Protocol 25 BN254 scalar field (`Fr`)** host functions (`r ≡ 2 (mod 5)`, **127×** native verification asymmetry via `bn254.fr_pow(y, 5)`), unified across three production modes:

1. **Mode A — Direct MinRoot VDF:** Instant 1-TX unbiasable randomness beacons and Zero-Committee Time-Lock Capsules (`K = SHA-256(final_y)`).
2. **Mode B — Optimistic `O(log T)` Interactive Bisection VDF (Up to `1,000,000` Steps in `O(1)` Gas + Sybil Self-Challenge Defense):** Bonded solvers finalize deep real wall-clock VDF chains (`25,000..1,000,000` sequential steps) in a single `O(1)` Soroban TX. Any watchtower can dispute a forged output via `ceil(log2 T)` binary-search turns ending in **one single native `bn254.fr_pow`** slash. Self-challenges (`challenger == solver`) are blocked, and surviving a dispute resets a fresh challenge window so a Sybil sockpuppet can NEVER steal premature finality from honest watchtowers.
3. **Mode C — `IChronoBeacon` Cross-Contract Oracle & MEV-Proof Fair Auction:** Any Soroban DeFi protocol reads `get_beacon_randomness(round_id, is_optimistic)`. Includes a live commit-reveal Fair Auction rejecting late bids once VDF output exists.

## Verified Live Protocol 30 Testnet Proofs
- **25,000-Step Real Sequential VDF Finalized in 1 `O(1)` TX (Ledger `#6432802`):** `https://stellar.expert/explorer/testnet/tx/c6efc83795828e5189664dca4f813af8ff2a956133bb1993dd44cd0fd6c94957`
- **Live 4-Round `O(log T)` Bisection Fraud-Proof 100% Bond Slash (Ledger `#6432814`):** `https://stellar.expert/explorer/testnet/tx/6a06d13863f17d56c4269c051d169fd64d1bbd0882bd98cea61550d0f957c6e2`
- **Live MEV-Proof Fair Auction Settled via `IChronoBeacon` (Ledger `#6432820`):** `https://stellar.expert/explorer/testnet/tx/0a14c292171d0ed2fd9c6e3c7dad54d14d54fd64b102fc9910023e1b9339dca4`
- **Genesis Beacon #1 (50 Steps in 1 TX, Ledger `#6432790`):** `https://stellar.expert/explorer/testnet/tx/e1d77484b869c09f9cdda2af63efe7dc688df11ef24e01d0db2f6db23ff8f0b4`
- **Time-Lock Capsule #2 Decrypted On-Chain (60 Steps, Ledger `#6432793`):** `https://stellar.expert/explorer/testnet/tx/368eaac20198ba2cc3d477831cb76d44b38343a3db703093593f9760b0a1de7a`

## Verification Suite
- `cargo test --workspace` -> **23/23 PASS** (`0` warnings, including 1,024-step bisection slash, Sybil self-challenge premature-finality defense, timeouts, and MEV auction guards)
- `cd scripts && npm install && cd .. && node scripts/verify-live.mjs` -> **100% PASS** (`25,130` steps settled, `0` stroops solvency drift)
- `node scripts/chrono-solver.mjs --once` -> Autonomous zero-key watchtower recomputation verified
- Live Web App (`https://stellar-chronovdf.vercel.app`) -> Browser MinRoot Prover, `O(log T)` Bisection Arena, Live Mainnet Entropy Clock, **9/9 Live On-Chain Attack Lab**, and Solvency Auditor
