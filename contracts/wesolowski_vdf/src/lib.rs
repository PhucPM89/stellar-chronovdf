#![no_std]

//! ChronoVDF v5.0 — Non-Interactive O(1) Wesolowski RSA-2048 VDF + Free-Option-Proof Bonded Batch DEX
//!
//! Breakthrough #1: First Non-Interactive Wesolowski RSA-2048 VDF Verifier on Stellar Soroban.
//!   - Uses the official 1991 RSA-2048 Factoring Challenge modulus (zero trusted setup!).
//!   - Verifies T = 10,000 to 100,000,000 sequential squarings in ONE SINGLE Soroban TX:
//!     ZERO challenge window, ZERO watchtower, ZERO solver bond, O(1) 256-byte proof!
//!   - ABI-compatible `get_beacon_randomness` plugs directly into `VdfTimeLockAccount::__check_auth`.
//!
//! Breakthrough #2: Free-Option-Proof Bonded Batch DEX.
//!   - Defeats the fatal commit-reveal "free option" griefing attack (where losing traders refuse
//!     to reveal after the VDF unlocks) by requiring a `reveal_bond` slashed 100% on non-reveal
//!     and redistributed pro-rata to honest revealing traders!

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Bytes,
    BytesN, Env, String, Vec,
};

pub mod wesolowski;

const INSTANCE_TTL_THRESHOLD: u32 = 50_000;
const INSTANCE_TTL_EXTEND_TO: u32 = 500_000;
const ENTRY_TTL_THRESHOLD: u32 = 50_000;
const ENTRY_TTL_EXTEND_TO: u32 = 500_000;
const MAX_BATCH_ORDERS: u32 = 32;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum WesoError {
    RoundNotFound = 1,
    InvalidParams = 2,
    RoundAlreadySolved = 3,
    InvalidWesolowskiProof = 4,
    BeaconNotReady = 5,
    DexNotFound = 6,
    DexAlreadyCleared = 7,
    CommitPhaseClosed = 8,
    RevealPhaseNotOpen = 9,
    RevealWindowStillOpen = 10,
    OrderNotFound = 11,
    AlreadyRevealed = 12,
    CommitmentMismatch = 13,
    DuplicateTrader = 14,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WesolowskiRound {
    pub id: u64,
    pub label: String,
    pub creator: Address,
    pub token: Address,
    pub x_base: BytesN<256>,
    pub t_steps: u64,
    pub solver_bounty: i128,
    pub solved: bool,
    pub solver: Address,
    pub y_output: BytesN<256>,
    pub pi_proof: BytesN<256>,
    pub prime_nonce: u32,
    pub beacon_randomness: BytesN<32>,
    pub created_ledger: u32,
    pub solved_ledger: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BondedDexOrder {
    pub trader: Address,
    pub commit_hash: BytesN<32>,
    pub reveal_bond: i128,
    pub revealed: bool,
    pub is_buy: bool,
    pub limit_price: i128,
    pub amount: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BondedBatchDex {
    pub id: u64,
    pub label: String,
    pub token: Address,
    pub vdf_round_id: u64,
    pub reveal_bond_stroops: i128,
    pub reveal_window_ledgers: u32,
    pub orders: Vec<BondedDexOrder>,
    pub cleared: bool,
    pub clearing_price: i128,
    pub matched_volume: i128,
    pub honest_reveals: u32,
    pub slashed_non_revealers: u32,
    pub total_slashed_bonds: i128,
    pub tie_break_randomness: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WesoStats {
    pub round_count: u64,
    pub solved_count: u64,
    pub total_rsa2048_squarings: u64,
    pub total_bounties_paid: i128,
    pub bonded_dex_count: u64,
    pub total_non_revealers_slashed: u64,
    pub total_bonds_slashed_stroops: i128,
    pub ledger_sequence: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SolvencyAudit {
    pub live_balance: i128,
    pub total_accounted: i128,
    pub is_solvent: bool,
    pub ledger_sequence: u32,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    RoundCount,
    SolvedCount,
    TotalSquarings,
    TotalBountiesPaid,
    DexCount,
    TotalNonRevealersSlashed,
    TotalBondsSlashed,
    Accounted(Address),
    Round(u64),
    BondedDex(u64),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WesolowskiSolvedEvent {
    #[topic]
    pub round_id: u64,
    pub solver: Address,
    pub t_steps: u64,
    pub beacon_randomness: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BondedDexClearedEvent {
    #[topic]
    pub dex_id: u64,
    pub clearing_price: i128,
    pub matched_volume: i128,
    pub slashed_non_revealers: u32,
    pub total_slashed_bonds: i128,
}

fn bump_inst(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
}

fn add_accounted(env: &Env, token: &Address, delta: i128) {
    let cur: i128 = env
        .storage()
        .instance()
        .get(&DataKey::Accounted(token.clone()))
        .unwrap_or(0);
    env.storage()
        .instance()
        .set(&DataKey::Accounted(token.clone()), &(cur + delta));
}

fn sub_accounted(env: &Env, token: &Address, delta: i128) {
    let cur: i128 = env
        .storage()
        .instance()
        .get(&DataKey::Accounted(token.clone()))
        .unwrap_or(0);
    env.storage()
        .instance()
        .set(&DataKey::Accounted(token.clone()), &(cur - delta));
}

fn load_round(env: &Env, id: u64) -> Result<WesolowskiRound, WesoError> {
    let key = DataKey::Round(id);
    let r: WesolowskiRound = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(WesoError::RoundNotFound)?;
    env.storage()
        .persistent()
        .extend_ttl(&key, ENTRY_TTL_THRESHOLD, ENTRY_TTL_EXTEND_TO);
    Ok(r)
}

fn save_round(env: &Env, r: &WesolowskiRound) {
    let key = DataKey::Round(r.id);
    env.storage().persistent().set(&key, r);
    env.storage()
        .persistent()
        .extend_ttl(&key, ENTRY_TTL_THRESHOLD, ENTRY_TTL_EXTEND_TO);
}

fn load_dex(env: &Env, id: u64) -> Result<BondedBatchDex, WesoError> {
    let key = DataKey::BondedDex(id);
    let d: BondedBatchDex = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(WesoError::DexNotFound)?;
    env.storage()
        .persistent()
        .extend_ttl(&key, ENTRY_TTL_THRESHOLD, ENTRY_TTL_EXTEND_TO);
    Ok(d)
}

fn save_dex(env: &Env, d: &BondedBatchDex) {
    let key = DataKey::BondedDex(d.id);
    env.storage().persistent().set(&key, d);
    env.storage()
        .persistent()
        .extend_ttl(&key, ENTRY_TTL_THRESHOLD, ENTRY_TTL_EXTEND_TO);
}

#[contract]
pub struct WesolowskiVdfContract;

#[contractimpl]
impl WesolowskiVdfContract {
    /// Stateless public verifier: verifies a Non-Interactive O(1) Wesolowski RSA-2048 VDF proof
    /// against the 1991 RSA-2048 Challenge Modulus (zero trusted setup!).
    pub fn verify_wesolowski_rsa2048(
        env: Env,
        x_base: BytesN<256>,
        y_output: BytesN<256>,
        pi_proof: BytesN<256>,
        t_steps: u64,
        prime_nonce: u32,
    ) -> bool {
        wesolowski::verify_wesolowski_rsa2048(&env, &x_base, &y_output, &pi_proof, t_steps, prime_nonce)
    }

    pub fn derive_rsa2048_base(env: Env, seed: Bytes) -> BytesN<256> {
        wesolowski::derive_rsa2048_base(&env, &seed)
    }

    /// Open a Non-Interactive Wesolowski RSA-2048 VDF round (zero challenge window, zero solver bond!).
    pub fn open_wesolowski_round(
        env: Env,
        creator: Address,
        token: Address,
        label: String,
        seed: Bytes,
        t_steps: u64,
        solver_bounty: i128,
    ) -> Result<u64, WesoError> {
        creator.require_auth();
        bump_inst(&env);
        if t_steps == 0 || t_steps > 100_000_000 || solver_bounty <= 0 || label.len() > 64 {
            return Err(WesoError::InvalidParams);
        }
        let self_addr = env.current_contract_address();
        token::Client::new(&env, &token).transfer(&creator, &self_addr, &solver_bounty);
        add_accounted(&env, &token, solver_bounty);

        let id: u64 = env.storage().instance().get(&DataKey::RoundCount).unwrap_or(0) + 1;
        env.storage().instance().set(&DataKey::RoundCount, &id);

        let x_base = wesolowski::derive_rsa2048_base(&env, &seed);
        let round = WesolowskiRound {
            id,
            label,
            creator: creator.clone(),
            token,
            x_base,
            t_steps,
            solver_bounty,
            solved: false,
            solver: creator,
            y_output: BytesN::from_array(&env, &[0u8; 256]),
            pi_proof: BytesN::from_array(&env, &[0u8; 256]),
            prime_nonce: 0,
            beacon_randomness: BytesN::from_array(&env, &[0u8; 32]),
            created_ledger: env.ledger().sequence(),
            solved_ledger: 0,
        };
        save_round(&env, &round);
        Ok(id)
    }

    /// Submit a Non-Interactive Wesolowski RSA-2048 proof (y, pi, prime_nonce).
    /// Instant finality in ONE TX — ZERO dispute window, ZERO watchtower, ZERO solver bond!
    pub fn submit_wesolowski_proof(
        env: Env,
        round_id: u64,
        solver: Address,
        y_output: BytesN<256>,
        pi_proof: BytesN<256>,
        prime_nonce: u32,
    ) -> Result<BytesN<32>, WesoError> {
        bump_inst(&env);
        let mut round = load_round(&env, round_id)?;
        if round.solved {
            return Err(WesoError::RoundAlreadySolved);
        }
        if !wesolowski::verify_wesolowski_rsa2048(
            &env,
            &round.x_base,
            &y_output,
            &pi_proof,
            round.t_steps,
            prime_nonce,
        ) {
            return Err(WesoError::InvalidWesolowskiProof);
        }

        // Derive unbiasable 32-byte beacon randomness = SHA-256("CHRONOVDF:WESO:BEACON:" || round_id || y_output)
        let mut bpre = Bytes::from_slice(&env, b"CHRONOVDF:WESO:BEACON:");
        bpre.append(&Bytes::from_slice(&env, &round_id.to_be_bytes()));
        bpre.append(&Bytes::from_slice(&env, &y_output.to_array()));
        let beacon: BytesN<32> = env.crypto().sha256(&bpre).into();

        round.solved = true;
        round.solver = solver.clone();
        round.y_output = y_output;
        round.pi_proof = pi_proof;
        round.prime_nonce = prime_nonce;
        round.beacon_randomness = beacon.clone();
        round.solved_ledger = env.ledger().sequence();
        save_round(&env, &round);

        let solved_cnt: u64 = env.storage().instance().get(&DataKey::SolvedCount).unwrap_or(0) + 1;
        let tot_sq: u64 = env.storage().instance().get(&DataKey::TotalSquarings).unwrap_or(0) + round.t_steps;
        let tot_paid: i128 = env.storage().instance().get(&DataKey::TotalBountiesPaid).unwrap_or(0) + round.solver_bounty;
        env.storage().instance().set(&DataKey::SolvedCount, &solved_cnt);
        env.storage().instance().set(&DataKey::TotalSquarings, &tot_sq);
        env.storage().instance().set(&DataKey::TotalBountiesPaid, &tot_paid);

        let self_addr = env.current_contract_address();
        sub_accounted(&env, &round.token, round.solver_bounty);
        token::Client::new(&env, &round.token).transfer(&self_addr, &solver, &round.solver_bounty);

        WesolowskiSolvedEvent {
            round_id,
            solver,
            t_steps: round.t_steps,
            beacon_randomness: beacon.clone(),
        }
        .publish(&env);

        Ok(beacon)
    }

    /// Standard `IChronoBeacon` cross-contract oracle — 100% compatible with `VdfTimeLockAccount::__check_auth`!
    pub fn get_beacon_randomness(
        env: Env,
        round_id: u64,
        _is_optimistic: bool,
    ) -> Result<BytesN<32>, WesoError> {
        let round = load_round(&env, round_id)?;
        if !round.solved {
            return Err(WesoError::BeaconNotReady);
        }
        Ok(round.beacon_randomness)
    }

    // =========================================================================
    // v5.0 Free-Option-Proof Bonded Batch Clearing DEX (Slashes Non-Revealers!)
    // =========================================================================

    pub fn preview_bonded_commit(
        env: Env,
        dex_id: u64,
        trader: Address,
        is_buy: bool,
        limit_price: i128,
        amount: i128,
        salt: BytesN<32>,
    ) -> BytesN<32> {
        let mut pre = Bytes::from_slice(&env, b"CHRONOVDF:V5:BONDED_DEX:");
        pre.append(&Bytes::from_slice(&env, &env.ledger().network_id().to_array()));
        pre.append(&env.current_contract_address().to_string().to_bytes());
        pre.append(&Bytes::from_slice(&env, &dex_id.to_be_bytes()));
        pre.append(&trader.to_string().to_bytes());
        pre.push_back(if is_buy { 1 } else { 0 });
        pre.append(&Bytes::from_slice(&env, &limit_price.to_be_bytes()));
        pre.append(&Bytes::from_slice(&env, &amount.to_be_bytes()));
        pre.append(&Bytes::from_slice(&env, &salt.to_array()));
        env.crypto().sha256(&pre).into()
    }

    pub fn open_bonded_batch_dex(
        env: Env,
        creator: Address,
        token: Address,
        label: String,
        vdf_round_id: u64,
        reveal_bond_stroops: i128,
        reveal_window_ledgers: u32,
    ) -> Result<u64, WesoError> {
        creator.require_auth();
        bump_inst(&env);
        let r = load_round(&env, vdf_round_id)?;
        if r.solved || reveal_bond_stroops <= 0 || reveal_window_ledgers == 0 || label.len() > 64 {
            return Err(WesoError::InvalidParams);
        }
        let id: u64 = env.storage().instance().get(&DataKey::DexCount).unwrap_or(0) + 1;
        env.storage().instance().set(&DataKey::DexCount, &id);
        let dex = BondedBatchDex {
            id,
            label,
            token,
            vdf_round_id,
            reveal_bond_stroops,
            reveal_window_ledgers,
            orders: Vec::new(&env),
            cleared: false,
            clearing_price: 0,
            matched_volume: 0,
            honest_reveals: 0,
            slashed_non_revealers: 0,
            total_slashed_bonds: 0,
            tie_break_randomness: BytesN::from_array(&env, &[0u8; 32]),
        };
        save_dex(&env, &dex);
        Ok(id)
    }

    /// Commit a sealed order + lock `reveal_bond_stroops` collateral (slashed 100% if trader aborts reveal!).
    pub fn commit_bonded_order(
        env: Env,
        dex_id: u64,
        trader: Address,
        commit_hash: BytesN<32>,
    ) -> Result<u32, WesoError> {
        trader.require_auth();
        bump_inst(&env);
        let mut dex = load_dex(&env, dex_id)?;
        if dex.cleared {
            return Err(WesoError::DexAlreadyCleared);
        }
        let round = load_round(&env, dex.vdf_round_id)?;
        if round.solved {
            return Err(WesoError::CommitPhaseClosed);
        }
        if dex.orders.len() >= MAX_BATCH_ORDERS {
            return Err(WesoError::InvalidParams);
        }
        for o in dex.orders.iter() {
            if o.trader == trader {
                return Err(WesoError::DuplicateTrader);
            }
        }
        let self_addr = env.current_contract_address();
        token::Client::new(&env, &dex.token).transfer(&trader, &self_addr, &dex.reveal_bond_stroops);
        add_accounted(&env, &dex.token, dex.reveal_bond_stroops);

        dex.orders.push_back(BondedDexOrder {
            trader,
            commit_hash,
            reveal_bond: dex.reveal_bond_stroops,
            revealed: false,
            is_buy: false,
            limit_price: 0,
            amount: 0,
        });
        let count = dex.orders.len();
        save_dex(&env, &dex);
        Ok(count)
    }

    /// Reveal a committed order AFTER the Wesolowski VDF solves (preserves trader's reveal bond!).
    pub fn reveal_bonded_order(
        env: Env,
        dex_id: u64,
        trader: Address,
        is_buy: bool,
        limit_price: i128,
        amount: i128,
        salt: BytesN<32>,
    ) -> Result<(), WesoError> {
        bump_inst(&env);
        if limit_price <= 0 || amount <= 0 {
            return Err(WesoError::InvalidParams);
        }
        let mut dex = load_dex(&env, dex_id)?;
        if dex.cleared {
            return Err(WesoError::DexAlreadyCleared);
        }
        let round = load_round(&env, dex.vdf_round_id)?;
        if !round.solved {
            return Err(WesoError::RevealPhaseNotOpen);
        }
        let expected = Self::preview_bonded_commit(env.clone(), dex_id, trader.clone(), is_buy, limit_price, amount, salt);
        let mut found = false;
        let mut new_orders = Vec::new(&env);
        for mut o in dex.orders.iter() {
            if o.trader == trader {
                if o.revealed {
                    return Err(WesoError::AlreadyRevealed);
                }
                if o.commit_hash != expected {
                    return Err(WesoError::CommitmentMismatch);
                }
                o.revealed = true;
                o.is_buy = is_buy;
                o.limit_price = limit_price;
                o.amount = amount;
                found = true;
            }
            new_orders.push_back(o);
        }
        if !found {
            return Err(WesoError::OrderNotFound);
        }
        dex.orders = new_orders;
        save_dex(&env, &dex);
        Ok(())
    }

    /// Clear uniform-price batch auction AND slash 100% of non-revealers' bonds to honest revealers!
    /// Can be called immediately once all orders reveal, OR after `solved_ledger + reveal_window_ledgers`
    /// to execute free-option slashing against aborting traders!
    pub fn clear_and_slash_bonded_dex(env: Env, dex_id: u64) -> Result<BondedBatchDex, WesoError> {
        bump_inst(&env);
        let mut dex = load_dex(&env, dex_id)?;
        if dex.cleared {
            return Err(WesoError::DexAlreadyCleared);
        }
        let round = load_round(&env, dex.vdf_round_id)?;
        if !round.solved {
            return Err(WesoError::RevealPhaseNotOpen);
        }

        let mut honest_count: u32 = 0;
        let mut unrevealed_count: u32 = 0;
        let mut total_slashed: i128 = 0;
        for o in dex.orders.iter() {
            if o.revealed {
                honest_count += 1;
            } else {
                unrevealed_count += 1;
                total_slashed += o.reveal_bond;
            }
        }
        if unrevealed_count > 0 && env.ledger().sequence() < round.solved_ledger + dex.reveal_window_ledgers {
            return Err(WesoError::RevealWindowStillOpen);
        }

        // Compute volume-maximizing uniform clearing price across all revealed orders
        let mut best_price: i128 = 0;
        let mut best_vol: i128 = 0;
        for cand in dex.orders.iter() {
            if !cand.revealed {
                continue;
            }
            let p = cand.limit_price;
            let mut buy_vol: i128 = 0;
            let mut sell_vol: i128 = 0;
            for o in dex.orders.iter() {
                if !o.revealed {
                    continue;
                }
                if o.is_buy && o.limit_price >= p {
                    buy_vol += o.amount;
                } else if !o.is_buy && o.limit_price <= p {
                    sell_vol += o.amount;
                }
            }
            let matched = if buy_vol < sell_vol { buy_vol } else { sell_vol };
            if matched > best_vol || (matched == best_vol && p > best_price) {
                best_vol = matched;
                best_price = p;
            }
        }

        // Refund honest reveal bonds + distribute 100% of slashed non-revealer bonds to honest traders!
        let self_addr = env.current_contract_address();
        let tok = token::Client::new(&env, &dex.token);
        let mut total_payout: i128 = 0;
        if honest_count > 0 {
            let bonus_each = total_slashed / (honest_count as i128);
            let remainder = total_slashed % (honest_count as i128);
            let mut idx: u32 = 0;
            for o in dex.orders.iter() {
                if o.revealed {
                    let extra = if idx == 0 { bonus_each + remainder } else { bonus_each };
                    let pay = o.reveal_bond + extra;
                    tok.transfer(&self_addr, &o.trader, &pay);
                    total_payout += pay;
                    idx += 1;
                }
            }
        } else if total_slashed > 0 {
            // If zero traders revealed, return slashed bonds to VDF solver as protocol incentive
            tok.transfer(&self_addr, &round.solver, &total_slashed);
            total_payout += total_slashed;
        }
        sub_accounted(&env, &dex.token, total_payout);

        dex.cleared = true;
        dex.clearing_price = best_price;
        dex.matched_volume = best_vol;
        dex.honest_reveals = honest_count;
        dex.slashed_non_revealers = unrevealed_count;
        dex.total_slashed_bonds = total_slashed;
        dex.tie_break_randomness = round.beacon_randomness;
        save_dex(&env, &dex);

        if unrevealed_count > 0 {
            let prev_u: u64 = env.storage().instance().get(&DataKey::TotalNonRevealersSlashed).unwrap_or(0);
            let prev_b: i128 = env.storage().instance().get(&DataKey::TotalBondsSlashed).unwrap_or(0);
            env.storage().instance().set(&DataKey::TotalNonRevealersSlashed, &(prev_u + unrevealed_count as u64));
            env.storage().instance().set(&DataKey::TotalBondsSlashed, &(prev_b + total_slashed));
        }

        BondedDexClearedEvent {
            dex_id,
            clearing_price: best_price,
            matched_volume: best_vol,
            slashed_non_revealers: unrevealed_count,
            total_slashed_bonds: total_slashed,
        }
        .publish(&env);

        Ok(dex)
    }

    pub fn get_round(env: Env, round_id: u64) -> Result<WesolowskiRound, WesoError> {
        load_round(&env, round_id)
    }

    pub fn get_bonded_dex(env: Env, dex_id: u64) -> Result<BondedBatchDex, WesoError> {
        load_dex(&env, dex_id)
    }

    pub fn get_stats(env: Env) -> WesoStats {
        WesoStats {
            round_count: env.storage().instance().get(&DataKey::RoundCount).unwrap_or(0),
            solved_count: env.storage().instance().get(&DataKey::SolvedCount).unwrap_or(0),
            total_rsa2048_squarings: env.storage().instance().get(&DataKey::TotalSquarings).unwrap_or(0),
            total_bounties_paid: env.storage().instance().get(&DataKey::TotalBountiesPaid).unwrap_or(0),
            bonded_dex_count: env.storage().instance().get(&DataKey::DexCount).unwrap_or(0),
            total_non_revealers_slashed: env.storage().instance().get(&DataKey::TotalNonRevealersSlashed).unwrap_or(0),
            total_bonds_slashed_stroops: env.storage().instance().get(&DataKey::TotalBondsSlashed).unwrap_or(0),
            ledger_sequence: env.ledger().sequence(),
        }
    }

    pub fn audit_solvency(env: Env, token: Address) -> SolvencyAudit {
        let live = token::Client::new(&env, &token).balance(&env.current_contract_address());
        let accounted: i128 = env
            .storage()
            .instance()
            .get(&DataKey::Accounted(token))
            .unwrap_or(0);
        SolvencyAudit {
            live_balance: live,
            total_accounted: accounted,
            is_solvent: live >= accounted,
            ledger_sequence: env.ledger().sequence(),
        }
    }
}

#[cfg(test)]
mod test;
