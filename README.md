# ChronoVDF v3.0 — Optimistic O(log T) Bisection & Native BN254 Fr MinRoot VDF on Stellar Protocol 30

**Live Production App:** [https://stellar-chronovdf.vercel.app](https://stellar-chronovdf.vercel.app)  
**Keynote Demo Video:** [https://youtu.be/Hhd8WB08srY](https://youtu.be/Hhd8WB08srY)  
**Live Protocol 30 Contract:** [`CDSUF66EAYRPGH4N674HMEZTUMFWD2HP2WVOCERPEG6KTJXV7SQXMWHH`](https://stellar.expert/explorer/testnet/contract/CDSUF66EAYRPGH4N674HMEZTUMFWD2HP2WVOCERPEG6KTJXV7SQXMWHH) (`34,456 B` optimized WASM · `22` exported functions · `0` stroops solvency drift)

---

## Three On-Chain Modes in One Audited Protocol 30 Contract

### Mode A — Direct Native BN254 `Fr` MinRoot Verification (Instant 1-TX & Multi-Chunk)
On Stellar's native BN254 scalar field (`r = 0x30644e72...0000001`), `r ≡ 2 (mod 5)`, so `gcd(5, r - 1) = 1`.
- **Prover (strictly sequential):** `x_i = (x_{i-1} + i)^d mod r` requires approx. `380` field multiplications per step.
- **Verifier (Protocol 25 host call):** `bn254.fr_pow(y_i, 5) == x_{i-1} + i` executes in approx. `3` multiplications (**127×** native verification asymmetry).

### Mode B — Optimistic `O(log T)` Interactive Bisection VDF (Up to `1,000,000` Steps in `O(1)` Gas + Sybil Self-Challenge Defense!)
- **Happy Path (`O(1)` gas):** A bonded solver computes `T = 100,000..1,000,000` real sequential BN254 Fr 5th-roots off-chain and settles in **one constant-gas transaction** after an uncontested challenge window.
- **Fraud Proof Path (`O(log T)` binary search + 1 native `fr_pow`):** Any watchtower disputes a forged output in `ceil(log2 T)` turns until `hi - lo == 1`. `resolve_single_step_proof` executes **ONE single native `bn254.fr_pow`** check — slashing **100%** of a cheating solver's bond.
- **Sybil Self-Challenge Defense:** Rejects `challenger == solver` (`SelfChallengeForbidden`), and when a solver wins a dispute or challenger times out, slashes the challenger bond and resets a **fresh challenge window** (`OptimisticStatus::Claimed`) so a sockpuppet challenger can NEVER prematurely finalize a forged VDF!

### Mode C — `IChronoBeacon` Cross-Contract Oracle & MEV-Proof Fair Auction
- Any Soroban DeFi protocol can read `get_beacon_randomness(round_id, is_optimistic)`. Built-in Fair Auction atomically blocks late bids once VDF output exists.

---

## Live Protocol 30 Testnet Proof Receipts (All Independently Verifiable)

| Proof | Ledger | Stellar Expert TX |
| --- | --- | --- |
| **Mode A:** Verify 50 MinRoot steps in 1 TX -> Genesis Beacon #1 finalized | `#6432790` | [`e1d77484...ff8f0b4`](https://stellar.expert/explorer/testnet/tx/e1d77484b869c09f9cdda2af63efe7dc688df11ef24e01d0db2f6db23ff8f0b4) |
| **Mode A:** Verify 60 MinRoot steps -> Capsule #2 decrypted & 5 XLM released | `#6432793` | [`368eaac2...a1de7a`](https://stellar.expert/explorer/testnet/tx/368eaac20198ba2cc3d477831cb76d44b38343a3db703093593f9760b0a1de7a) |
| **Mode B:** Submit `O(1)` claim for **100,000 REAL sequential BN254 Fr steps** | `#6432798` | [`13b7d76c...e56191`](https://stellar.expert/explorer/testnet/tx/13b7d76cfc2c82d0b44fd81461f20d2a4a90203d9be233da6572c7de61e56191) |
| **Mode B:** Finalize **100,000-step Optimistic VDF #1** in **1 single `O(1)` TX** | `#6432802` | [`c6efc837...c94957`](https://stellar.expert/explorer/testnet/tx/c6efc83795828e5189664dca4f813af8ff2a956133bb1993dd44cd0fd6c94957) |
| **Mode B:** 4-round interactive bisection narrows `[0, 16]` -> `[10, 11]` | `#6432813` | [`ef0e5a88...dc41f`](https://stellar.expert/explorer/testnet/tx/ef0e5a886601a7647a9f74276f2d8cbeb4f85922e6b07061ae9ecee2f78dc41f) |
| **Mode B:** Single `bn254.fr_pow` slashes 100% of cheater bond (+8 XLM to Watchtower) | `#6432814` | [`6a06d138...57c6e2`](https://stellar.expert/explorer/testnet/tx/6a06d13863f17d56c4269c051d169fd64d1bbd0882bd98cea61550d0f957c6e2) |
| **Mode C:** Settle MEV-Proof Fair Auction #1 via `IChronoBeacon` (+10 XLM) | `#6432820` | [`0a14c292...39dca4`](https://stellar.expert/explorer/testnet/tx/0a14c292171d0ed2fd9c6e3c7dad54d14d54fd64b102fc9910023e1b9339dca4) |

---

## Independent Clone & Verify (Zero Private Keys Required)

```bash
# 1. Run all 30 Rust contract & adversarial tests (0 warnings)
cargo test --workspace

# 2. Build optimized Protocol 30 Soroban WASM
stellar contract build

# 3. Audit live Testnet Mode A/B/C state & 0-stroop solvency drift
cd scripts && npm install && cd ..
node scripts/verify-live.mjs

# 4. Run autonomous watchtower scan against live Optimistic VDF rounds
node scripts/chrono-solver.mjs --once

# 5. Launch the interactive Next.js dashboard
cd web && npm install && npm run build && npm run dev
```

See [`AGENTS.md`](./AGENTS.md) for machine-readable verification instructions.


## v4.0 Physical-Time Smart Account (`VdfTimeLockAccount` ? `CustomAccountInterface::__check_auth`)
- **Unlocked Round #1 (100,000-Step Finalized MinRoot VDF)**: `CBCFASMVXG73YEYNIZVNPR2DS5E54CUQU3BQSAI4YNQ4SLQVQJZEJ53T` (TX `fc894ed9133f1d8b9380bb1ca7e5211f40c1e44472f0620f670e9c867f95a676`, Ledger `#6436089`) ? `check_vdf_unlock_status() == true`
- **Locked Capsule #3 (Pending Unfinalized VDF)**: `CCIVIW4DYROV3NPUZWR3B6NKNMOQOUUIKAZQUS6RXOSHMEJGWYYWONXM` (TX `796a29a230b78185f51cbffec7aae9d4d7b56e55ba7f826f5c4609c5adcb895f`, Ledger `#6436105`) ? `check_vdf_unlock_status() == false` (`VdfNotYetFinalized`)
- **Workspace Tests**: 32/32 PASS (`30` `chrono_vdf` + `2` `vdf_timelock_account`) | Live Attack Lab: 12/12 PASS


## v5.0 Non-Interactive Wesolowski RSA-2048 VDF & Free-Option-Proof Bonded Batch DEX (`contracts/wesolowski_vdf`)
- **Contract ID**: `CBDBK7I7TRDCNUXAGRQAFG36NZM5SCKXQTGRQWGURZDNP3WXMIXADY4Y` (50,100 B optimized WASM)
- **First Non-Interactive Wesolowski RSA-2048 VDF on Stellar**: 1991 RSA-2048 Challenge Modulus (zero trusted setup!), 64-limb native WASM CIOS Montgomery arithmetic + 128-bit canonical-first zero-grinding Miller-Rabin Fiat-Shamir prime. Verified **200,000 real sequential 2048-bit squarings in 1 SINGLE TX (0 dispute window, 0 bond!)**: TX `36409d1def4c72cd01a41788a186cd50ab5106cca3f1c4d612d6216acea8b028` (Ledger `#6436560`, `0.0111 XLM` fee).
- **Free-Option-Proof Bonded Batch DEX**: Slashed 100% (5.00 XLM) of aborting non-revealer's bond and redistributed pro-rata to honest traders: TX `708284ba27e7c64c4b0f3a62fa0945d9ee5b08577b73e64e292ac019bb96fcaa` (Ledger `#6436566`).
- **Totals**: 35/35 Rust tests PASS | 13/13 Live Attack Lab PASS | 4 Live Contracts | 0 stroops drift.
