# ChronoVDF v3.0 — 16-ary Anti-Griefing Optimistic Bisection, 100,000-Step Real MinRoot VDF & MEV-Shielded Uniform-Price Batch Clearing DEX on Stellar Protocol 30

**Live Production App:** https://stellar-chronovdf.vercel.app  
**Demo Video:** https://youtu.be/LAh4xrzMF2g  
**GitHub Repository:** https://github.com/PhucPM89/stellar-chronovdf  
**Live Protocol 30 Contract:** `CDSUF66EAYRPGH4N674HMEZTUMFWD2HP2WVOCERPEG6KTJXV7SQXMWHH` (`46,686 B` optimized WASM · `31` entrypoints · `0` stroops solvency drift)

## Problem Statement
Public blockchains cannot prove physical wall-clock elapsed time or generate unbiasable randomness without trusting VRF oracles or MPC committees. Naive optimistic VDFs also suffer from two fatal game-theoretic attacks: Sybil self-challenges stealing premature finality AND infinite serial delay-griefing stalling finality forever — while slow binary bisection needs 20 rounds for 1,000,000 steps.

## Architecture & First-Principles Breakthroughs (ChronoVDF v3.0)
1. **`16-ary` (`k = 16`) Multi-Branch Interactive Bisection (`bisect_propose_k16`, `bisect_pick_k16_slot`):** Exploits Stellar's native **Protocol 25 BN254 `Fr` (`r ≡ 2 mod 5`, 127× asymmetry)** to post 15 interior checkpoints per TX, collapsing a **1,000,000-step dispute from 20 binary rounds down to ONLY 5 rounds (~25 seconds)** — ending in ONE native `bn254.fr_pow` check!
2. **Dual Mathematical Defense Against BOTH Sybil Early-Finality & Infinite Serial Delay-Griefing:**
   - Self-challenges (`challenger == solver`) are blocked and winning a dispute never shortens `challenge_deadline`.
   - **Exponential Bond Escalation (`required_bond * 2^disputes_survived`)** + **Hard Finality Cap (`max_finality_ledger = claim_ledger + 3 × window`)** make repeated delay-griefing exponentially unprofitable and mathematically impossible past the finality bound!
3. **Mode D — VDF-Shielded Uniform-Price Batch Clearing DEX (`create_batch_dex`, `commit_dex_order`, `reveal_dex_order`, `clear_batch_dex`):** Traders commit hidden Buy/Sell limit orders BEFORE VDF solves (zero front-running/sandwiching), reveal AFTER VDF finalizes, and clear at ONE deterministic Uniform Clearing Price with unbiasable VDF tie-breaking and zero centralized sequencer!

## Verified Live Protocol 30 Testnet Proofs
- **v3.0 100,000-Step Real Sequential VDF (18.21s Wall-Clock) Finalized in 1 `O(1)` TX (Ledger `#6433447`):** `https://stellar.expert/explorer/testnet/tx/a91fcd59e792d72ad22b86f3833e8171c17bbdbf3553345a84a7fe54251c0744`
- **v3.0 LIVE `16-ary` (`k = 16`) 2-Round Fraud-Proof 100% Bond Slash (Step `#173/256`, Ledger `#6433455`):** `https://stellar.expert/explorer/testnet/tx/30d30c5ed42d368865a9759e17aeb10d5e01f82bca8c5e3170535c7ef9dd80aa`
- **v3.0 LIVE Uniform-Price Batch Clearing DEX Settled (100 Matched Vol, 0 MEV, Ledger `#6433471`):** `https://stellar.expert/explorer/testnet/tx/a841d161d48167fad5003dd3b74654e31b061033147edc455795d3dc884dd5ac`
- **Live MEV-Proof Fair Auction Settled via `IChronoBeacon` (Ledger `#6433461`):** `https://stellar.expert/explorer/testnet/tx/b33c3ae37147098fa9067d43397ec70c718ad0bcfad540d3652771bc941b646e`
- **Genesis Beacon #1 (50 Steps in 1 TX, Ledger `#6433433`):** `https://stellar.expert/explorer/testnet/tx/75576ca17aeaf40ac81c2675f41b9b5ba5ce3206a0eace165265eb516cedb458`

## Verification Suite
- `cargo test --workspace` -> **30/30 PASS** (`0` warnings, including 2-round `16-ary` slash, `2^k` bond escalation & hard finality cap, and VDF-shielded Uniform-Price Batch DEX)
- `cd scripts && npm install && cd .. && node scripts/verify-live.mjs` -> **100% PASS** (`100,146` real steps settled, `0` stroops solvency drift)
- `node scripts/chrono-solver.mjs --once` -> Autonomous zero-key watchtower recomputation verified
- Live Web App (`https://stellar-chronovdf.vercel.app`) -> Browser MinRoot Prover, `16-ary` Bisection Arena, Live Mainnet Entropy Clock, **Live On-Chain Attack Lab**, and Solvency Auditor


## v4.0 Physical-Time Smart Account (`VdfTimeLockAccount` ? `CustomAccountInterface::__check_auth`)
- **Unlocked Round #1 (100,000-Step Finalized MinRoot VDF)**: `CBCFASMVXG73YEYNIZVNPR2DS5E54CUQU3BQSAI4YNQ4SLQVQJZEJ53T` (TX `fc894ed9133f1d8b9380bb1ca7e5211f40c1e44472f0620f670e9c867f95a676`, Ledger `#6436089`) ? `check_vdf_unlock_status() == true`
- **Locked Capsule #3 (Pending Unfinalized VDF)**: `CCIVIW4DYROV3NPUZWR3B6NKNMOQOUUIKAZQUS6RXOSHMEJGWYYWONXM` (TX `796a29a230b78185f51cbffec7aae9d4d7b56e55ba7f826f5c4609c5adcb895f`, Ledger `#6436105`) ? `check_vdf_unlock_status() == false` (`VdfNotYetFinalized`)
- **Workspace Tests**: 32/32 PASS (`30` `chrono_vdf` + `2` `vdf_timelock_account`) | Live Attack Lab: 12/12 PASS


## v5.0 Non-Interactive Wesolowski RSA-2048 VDF & Free-Option-Proof Bonded Batch DEX (`contracts/wesolowski_vdf`)
- **Contract ID**: `CBDBK7I7TRDCNUXAGRQAFG36NZM5SCKXQTGRQWGURZDNP3WXMIXADY4Y` (50,100 B optimized WASM)
- **First Non-Interactive Wesolowski RSA-2048 VDF on Stellar**: 1991 RSA-2048 Challenge Modulus (zero trusted setup!), 64-limb native WASM CIOS Montgomery arithmetic + 128-bit canonical-first zero-grinding Miller-Rabin Fiat-Shamir prime. Verified **200,000 real sequential 2048-bit squarings in 1 SINGLE TX (0 dispute window, 0 bond!)**: TX `36409d1def4c72cd01a41788a186cd50ab5106cca3f1c4d612d6216acea8b028` (Ledger `#6436560`, `0.0111 XLM` fee).
- **Free-Option-Proof Bonded Batch DEX**: Slashed 100% (5.00 XLM) of aborting non-revealer's bond and redistributed pro-rata to honest traders: TX `708284ba27e7c64c4b0f3a62fa0945d9ee5b08577b73e64e292ac019bb96fcaa` (Ledger `#6436566`).
- **Totals**: 35/35 Rust tests PASS | 13/13 Live Attack Lab PASS | 4 Live Contracts | 0 stroops drift.
