# ChronoVDF v3.0 — Engineering & Verification Guide

This repository contains **ChronoVDF v3.0**, a Stellar Protocol 30 (Soroban SDK `30.1.0`) native BN254 `Fr` MinRoot Verifiable Delay Function protocol with three on-chain verification modes:
- **Mode A (Direct MinRoot VDF):** 1–100,000 sequential 5th-root steps verified directly via Protocol 25 `env.crypto().bn254().fr_pow(y, 5) == x + i`.
- **Mode B (Optimistic `O(log T)` Bisection VDF):** Up to `1,000,000` sequential steps settled in `O(1)` gas when unchallenged, or resolved via an interactive binary-search fraud proof reducing any dispute to a **single** on-chain `bn254.fr_pow` check that slashes 100% of the cheater's bond.
- **Mode C (MEV-Proof Fair Auction & `IChronoBeacon`):** Cross-contract randomness consumer interface (`get_beacon_randomness`) and commit-reveal fair auction that rejects late commitments once VDF output exists.

## Repository Layout
- `contracts/chrono_vdf/src/lib.rs` — Soroban smart contract (`22` exported entrypoints)
- `contracts/chrono_vdf/src/test.rs` — `23` Rust unit & adversarial tests (Mode A, Mode B bisection, Sybil self-challenge defense & timeouts, Mode C auction)
- `scripts/deploy-live.mjs` — Protocol 30 Testnet deployment & end-to-end live proof script
- `scripts/verify-live.mjs` — Zero-key independent read-only Testnet auditor (verifies Mode A, Mode B, Mode C, and `0`-stroop solvency drift)
- `scripts/chrono-solver.mjs` — Autonomous solver & bisection watchtower CLI (`--once` for single zero-key scan)
- `deployments/testnet.json` — Live Protocol 30 Testnet contract ID, WASM metadata, and verifiable TX hashes
- `web/` — Next.js 15 interactive dashboard (Browser BN254 Fr Prover, Optimistic Bisection Arena, Mainnet Entropy Clock, 9/9 Attack Lab, Solvency)

## Quick Verification Commands

### 1. Run all 30 Rust contract & adversarial tests
```bash
cargo test --workspace
```

### 2. Build optimized Soroban release WASM
Requires `stellar-cli >= 30.0.0` and `wasm32v1-none` Rust target:
```bash
stellar contract build
```

### 3. Run zero-key live Testnet state & solvency audit
No private keys or environment secrets required:
```bash
cd scripts && npm install && cd ..
node scripts/verify-live.mjs
```

### 4. Run zero-key autonomous watchtower scan
Recomputes live Optimistic VDF rounds off-chain and compares against on-chain claims:
```bash
node scripts/chrono-solver.mjs --once
```

### 5. Build and run the Next.js web application
```bash
cd web
npm install
npm run build
npm run dev
```

## Notes
- `.secrets.local.json` is gitignored; `scripts/deploy-live.mjs` auto-generates and Friendbot-funds fresh Testnet keypairs if absent.
- All live proof transactions and the deployed contract ID are pinned in `deployments/testnet.json` and `web/src/lib/deployment.ts`.

- v4.0 `VdfTimeLockAccount` (`contracts/vdf_timelock_account`, `CustomAccountInterface::__check_auth`): Unlocked Round #1 `CBCFASMVXG73YEYNIZVNPR2DS5E54CUQU3BQSAI4YNQ4SLQVQJZEJ53T`, Locked Capsule #3 `CCIVIW4DYROV3NPUZWR3B6NKNMOQOUUIKAZQUS6RXOSHMEJGWYYWONXM`.

- v5.0 `WesolowskiVdfContract` (`contracts/wesolowski_vdf`): `CBDBK7I7TRDCNUXAGRQAFG36NZM5SCKXQTGRQWGURZDNP3WXMIXADY4Y` (200k-step RSA-2048 VDF 1-TX verify `e1daabea...` + Free-Option Bonded DEX slash `788caff4...`).
- **Verified v5.0 Totals**: 35/35 Rust tests PASS (`30` `chrono_vdf` + `2` `vdf_timelock_account` + `3` `wesolowski_vdf`) | 13/13 Live Attack Lab PASS | 0 stroops solvency drift | Demo Video: https://youtu.be/LAh4xrzMF2g
