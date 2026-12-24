#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype,
    crypto::bn254::Bn254Fr,
    token, Address, Bytes, BytesN, Env, String, Vec, U256,
};

#[cfg(test)]
mod test;

const INSTANCE_TTL_THRESHOLD: u32 = 50_000;
const INSTANCE_TTL_EXTEND_TO: u32 = 500_000;
const CHALLENGE_TTL_THRESHOLD: u32 = 50_000;
const CHALLENGE_TTL_EXTEND_TO: u32 = 500_000;
const MAX_LABEL_LEN: u32 = 64;
const MAX_CIPHERTEXT_LEN: u32 = 256;
const MAX_CHUNK_STEPS: u32 = 250;
const MAX_TARGET_STEPS: u32 = 100_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VdfError {
    ChallengeNotFound = 1,
    InvalidTargetSteps = 2,
    InvalidBountyOrEscrow = 3,
    LabelTooLong = 4,
    CiphertextTooLong = 5,
    ChallengeAlreadySolved = 6,
    EmptyChunk = 7,
    ChunkTooLarge = 8,
    ChunkExceedsTarget = 9,
    InvalidMinRootStep = 10,
    InvalidFieldElement = 11,
    Overflow = 12,
    SolvencyViolation = 13,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ChallengeStatus {
    /// Actively accepting sequential MinRoot BN254 Fr proof chunks toward `target_steps`.
    Open = 0,
    /// Full physical-time VDF chain verified on-chain! Randomness finalized & Time-Lock unlocked.
    Solved = 1,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ChallengeKind {
    /// Unbiasable Protocol 30 VDF Randomness Beacon round.
    RandomnessBeacon = 1,
    /// Zero-Committee Time-Lock Capsule (decryptable using SHA-256(final_y) + escrowed XLM release).
    TimeLockCapsule = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VdfChallenge {
    pub id: u64,
    pub kind: ChallengeKind,
    pub label: String,
    pub token: Address,
    pub creator: Address,
    pub beneficiary: Address,
    /// Initial BN254 scalar field element x_0 (32-byte big-endian, strictly < r).
    pub seed_x0: BytesN<32>,
    /// Current verified BN254 scalar field state x_k after `verified_steps` sequential MinRoot steps.
    pub current_x: BytesN<32>,
    pub verified_steps: u32,
    pub target_steps: u32,
    /// Optional encrypted payload locked until `final_y` is proved on-chain (XOR/AES stream keyed by SHA-256(final_y)).
    pub ciphertext: Bytes,
    pub solver_bounty: i128,
    pub locked_escrow: i128,
    pub status: ChallengeStatus,
    pub created_ledger: u32,
    pub solved_ledger: u32,
    pub beacon_randomness: BytesN<32>,
    pub solver: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StepVerifyReceipt {
    pub challenge_id: u64,
    pub verified_steps: u32,
    pub target_steps: u32,
    pub solved: bool,
    pub current_x: BytesN<32>,
    pub beacon_randomness: BytesN<32>,
    pub bounty_paid: i128,
    pub escrow_released: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GlobalStats {
    pub challenge_count: u64,
    pub solved_count: u64,
    pub total_verified_minroot_steps: u64,
    pub total_bounties_paid_stroops: i128,
    pub total_escrow_unlocked_stroops: i128,
    pub ledger_sequence: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SolvencyAudit {
    pub token: Address,
    pub live_balance: i128,
    pub total_accounted: i128,
    pub unattributed_surplus: i128,
    pub is_solvent: bool,
    pub ledger_sequence: u32,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    NextChallengeId,
    Challenge(u64),
    TotalAccounted(Address),
    SolvedCount,
    TotalStepsVerified,
    TotalBountiesPaid,
    TotalEscrowUnlocked,
}

#[contractevent(topics = ["chronovdf", "solved"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VdfSolvedEvent {
    #[topic]
    pub challenge_id: u64,
    pub solver: Address,
    pub target_steps: u32,
    pub final_y: BytesN<32>,
    pub beacon_randomness: BytesN<32>,
    pub bounty_paid: i128,
}

/// BN254 scalar field order r in big-endian bytes:
/// r = 0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001
const BN254_FR_MODULUS_BE: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
    0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00, 0x00, 0x01,
];

#[contract]
pub struct ChronoVdfContract;

#[contractimpl]
impl ChronoVdfContract {
    /// Pure helper: verify a single native Protocol 25 BN254 Fr MinRoot step:
    /// checks `y^5 == x + step_index (mod r)` using ONE native host call `bn254().fr_pow(&y, 5)`!
    pub fn verify_single_step(
        env: Env,
        prev_x: BytesN<32>,
        next_y: BytesN<32>,
        step_index: u32,
    ) -> Result<bool, VdfError> {
        Self::assert_canonical_fr(&prev_x)?;
        Self::assert_canonical_fr(&next_y)?;
        Ok(Self::check_minroot_step(&env, &prev_x, &next_y, step_index))
    }

    /// Derive deterministic canonical BN254 Fr seed x_0 from arbitrary entropy bytes (`SHA-256(entropy) mod r`).
    pub fn derive_seed_fr(env: Env, entropy: Bytes) -> BytesN<32> {
        let digest = env.crypto().sha256(&entropy).to_bytes();
        // Bn254Fr::from_bytes automatically reduces modulo r to a canonical field element!
        Bn254Fr::from_bytes(digest).to_bytes()
    }

    /// Open a new Unbiasable VDF Randomness Beacon round OR Zero-Committee Time-Lock Capsule.
    /// Locks `solver_bounty + locked_escrow` XLM inside the contract with exact solvency accounting.
    pub fn create_challenge(
        env: Env,
        creator: Address,
        token: Address,
        kind: ChallengeKind,
        label: String,
        beneficiary: Address,
        seed_x0: BytesN<32>,
        target_steps: u32,
        ciphertext: Bytes,
        solver_bounty: i128,
        locked_escrow: i128,
    ) -> Result<u64, VdfError> {
        creator.require_auth();
        Self::bump_instance(&env);

        Self::assert_canonical_fr(&seed_x0)?;
        if target_steps == 0 || target_steps > MAX_TARGET_STEPS {
            return Err(VdfError::InvalidTargetSteps);
        }
        if solver_bounty <= 0 || locked_escrow < 0 {
            return Err(VdfError::InvalidBountyOrEscrow);
        }
        if label.len() > MAX_LABEL_LEN {
            return Err(VdfError::LabelTooLong);
        }
        if ciphertext.len() > MAX_CIPHERTEXT_LEN {
            return Err(VdfError::CiphertextTooLong);
        }

        let total_deposit = solver_bounty
            .checked_add(locked_escrow)
            .ok_or(VdfError::Overflow)?;
        token::Client::new(&env, &token).transfer(
            &creator,
            &env.current_contract_address(),
            &total_deposit,
        );
        Self::add_accounted(&env, &token, total_deposit)?;

        let id = env
            .storage()
            .instance()
            .get(&DataKey::NextChallengeId)
            .unwrap_or(0u64)
            .checked_add(1)
            .ok_or(VdfError::Overflow)?;
        env.storage().instance().set(&DataKey::NextChallengeId, &id);

        let challenge = VdfChallenge {
            id,
            kind,
            label,
            token,
            creator: creator.clone(),
            beneficiary,
            seed_x0: seed_x0.clone(),
            current_x: seed_x0,
            verified_steps: 0,
            target_steps,
            ciphertext,
            solver_bounty,
            locked_escrow,
            status: ChallengeStatus::Open,
            created_ledger: env.ledger().sequence(),
            solved_ledger: 0,
            beacon_randomness: BytesN::from_array(&env, &[0u8; 32]),
            solver: creator,
        };
        Self::save_challenge(&env, &challenge);
        Ok(id)
    }

    /// Permissionless MinRoot VDF Proof Verifier (supports single-TX OR multi-TX checkpointed chunks!):
    /// For every sequential output `y_k` in `step_outputs`, verifies natively on-chain:
    ///   `y_k^5 == x_{k-1} + step_idx (mod r)` (strictly canonical BN254 Fr `< r`).
    ///
    /// Prover must compute sequential `x_k = (x_{k-1} + k)^{5^{-1} mod (r-1)} mod r` (~380 mults/step, unparallelizable).
    /// Verifier executes ONE native Protocol 25 `bn254.fr_pow(y_k, 5)` (~3 mults/step, ~127x asymmetry!).
    ///
    /// When `verified_steps == target_steps`, atomically finalizes unbiasable beacon randomness,
    /// pays `solver_bounty` to `solver`, and releases `locked_escrow` to `beneficiary`!
    pub fn verify_vdf_chunk(
        env: Env,
        challenge_id: u64,
        solver: Address,
        step_outputs: Vec<BytesN<32>>,
    ) -> Result<StepVerifyReceipt, VdfError> {
        Self::bump_instance(&env);
        let mut ch = Self::load_challenge(&env, challenge_id)?;
        if ch.status != ChallengeStatus::Open {
            return Err(VdfError::ChallengeAlreadySolved);
        }

        let chunk_len = step_outputs.len();
        if chunk_len == 0 {
            return Err(VdfError::EmptyChunk);
        }
        if chunk_len > MAX_CHUNK_STEPS {
            return Err(VdfError::ChunkTooLarge);
        }
        let new_total = ch
            .verified_steps
            .checked_add(chunk_len)
            .ok_or(VdfError::Overflow)?;
        if new_total > ch.target_steps {
            return Err(VdfError::ChunkExceedsTarget);
        }

        let bn = env.crypto().bn254();
        let mut prev_fr = Bn254Fr::from_bytes(ch.current_x.clone());
        let mut cur_step = ch.verified_steps;

        for i in 0..chunk_len {
            let y_bytes = step_outputs.get(i).ok_or(VdfError::EmptyChunk)?;
            Self::assert_canonical_fr(&y_bytes)?;
            cur_step += 1;

            let y_fr = Bn254Fr::from_bytes(y_bytes);
            let y5 = bn.fr_pow(&y_fr, 5);
            let step_fr = Bn254Fr::from_u256(U256::from_u32(&env, cur_step));
            let expected = bn.fr_add(&prev_fr, &step_fr);

            if y5 != expected {
                return Err(VdfError::InvalidMinRootStep);
            }
            prev_fr = y_fr;
        }

        let final_chunk_bytes = prev_fr.to_bytes();
        ch.current_x = final_chunk_bytes.clone();
        ch.verified_steps = cur_step;

        let prev_steps_global: u64 = env
            .storage()
            .instance()
            .get(&DataKey::TotalStepsVerified)
            .unwrap_or(0);
        env.storage().instance().set(
            &DataKey::TotalStepsVerified,
            &(prev_steps_global
                .checked_add(chunk_len as u64)
                .ok_or(VdfError::Overflow)?),
        );

        let mut bounty_paid: i128 = 0;
        let mut escrow_released: i128 = 0;

        if ch.verified_steps == ch.target_steps {
            ch.status = ChallengeStatus::Solved;
            ch.solved_ledger = env.ledger().sequence();
            ch.solver = solver.clone();

            // Unbiasable Randomness Beacon output = SHA-256("CHRONOVDF:BEACON:v1:" || id || final_y)
            let mut pre = Bytes::from_slice(&env, b"CHRONOVDF:BEACON:v1:");
            pre.append(&Bytes::from_slice(&env, &ch.id.to_be_bytes()));
            pre.append(&Bytes::from_slice(&env, &final_chunk_bytes.to_array()));
            let beacon_rand = env.crypto().sha256(&pre).to_bytes();
            ch.beacon_randomness = beacon_rand.clone();

            let tok = token::Client::new(&env, &ch.token);
            let total_out = ch
                .solver_bounty
                .checked_add(ch.locked_escrow)
                .ok_or(VdfError::Overflow)?;
            Self::sub_accounted(&env, &ch.token, total_out)?;

            if ch.solver_bounty > 0 {
                tok.transfer(&env.current_contract_address(), &solver, &ch.solver_bounty);
                bounty_paid = ch.solver_bounty;
            }
            if ch.locked_escrow > 0 {
                tok.transfer(
                    &env.current_contract_address(),
                    &ch.beneficiary,
                    &ch.locked_escrow,
                );
                escrow_released = ch.locked_escrow;
            }

            let solved_n: u64 = env
                .storage()
                .instance()
                .get(&DataKey::SolvedCount)
                .unwrap_or(0)
                + 1;
            env.storage().instance().set(&DataKey::SolvedCount, &solved_n);

            let prev_b: i128 = env
                .storage()
                .instance()
                .get(&DataKey::TotalBountiesPaid)
                .unwrap_or(0);
            env.storage()
                .instance()
                .set(&DataKey::TotalBountiesPaid, &(prev_b + bounty_paid));

            let prev_e: i128 = env
                .storage()
                .instance()
                .get(&DataKey::TotalEscrowUnlocked)
                .unwrap_or(0);
            env.storage()
                .instance()
                .set(&DataKey::TotalEscrowUnlocked, &(prev_e + escrow_released));

            VdfSolvedEvent {
                challenge_id,
                solver,
                target_steps: ch.target_steps,
                final_y: final_chunk_bytes.clone(),
                beacon_randomness: beacon_rand,
                bounty_paid,
            }
            .publish(&env);
        }

        Self::save_challenge(&env, &ch);

        Ok(StepVerifyReceipt {
            challenge_id,
            verified_steps: ch.verified_steps,
            target_steps: ch.target_steps,
            solved: ch.status == ChallengeStatus::Solved,
            current_x: final_chunk_bytes,
            beacon_randomness: ch.beacon_randomness,
            bounty_paid,
            escrow_released,
        })
    }

    pub fn get_challenge(env: Env, challenge_id: u64) -> Result<VdfChallenge, VdfError> {
        Self::load_challenge(&env, challenge_id)
    }

    pub fn get_stats(env: Env) -> GlobalStats {
        GlobalStats {
            challenge_count: env
                .storage()
                .instance()
                .get(&DataKey::NextChallengeId)
                .unwrap_or(0),
            solved_count: env
                .storage()
                .instance()
                .get(&DataKey::SolvedCount)
                .unwrap_or(0),
            total_verified_minroot_steps: env
                .storage()
                .instance()
                .get(&DataKey::TotalStepsVerified)
                .unwrap_or(0),
            total_bounties_paid_stroops: env
                .storage()
                .instance()
                .get(&DataKey::TotalBountiesPaid)
                .unwrap_or(0),
            total_escrow_unlocked_stroops: env
                .storage()
                .instance()
                .get(&DataKey::TotalEscrowUnlocked)
                .unwrap_or(0),
            ledger_sequence: env.ledger().sequence(),
        }
    }

    pub fn audit_solvency(env: Env, token: Address) -> SolvencyAudit {
        let live_balance =
            token::Client::new(&env, &token).balance(&env.current_contract_address());
        let total_accounted: i128 = env
            .storage()
            .instance()
            .get(&DataKey::TotalAccounted(token.clone()))
            .unwrap_or(0);
        let unattributed_surplus = live_balance.saturating_sub(total_accounted);
        SolvencyAudit {
            token,
            live_balance,
            total_accounted,
            unattributed_surplus,
            is_solvent: live_balance >= total_accounted,
            ledger_sequence: env.ledger().sequence(),
        }
    }

    // ---- Internal Helpers ----

    fn assert_canonical_fr(bytes: &BytesN<32>) -> Result<(), VdfError> {
        if bytes.to_array() >= BN254_FR_MODULUS_BE {
            return Err(VdfError::InvalidFieldElement);
        }
        Ok(())
    }

    fn check_minroot_step(
        env: &Env,
        prev_x: &BytesN<32>,
        next_y: &BytesN<32>,
        step_index: u32,
    ) -> bool {
        let bn = env.crypto().bn254();
        let x_fr = Bn254Fr::from_bytes(prev_x.clone());
        let y_fr = Bn254Fr::from_bytes(next_y.clone());
        let y5 = bn.fr_pow(&y_fr, 5);
        let step_fr = Bn254Fr::from_u256(U256::from_u32(env, step_index));
        let expected = bn.fr_add(&x_fr, &step_fr);
        y5 == expected
    }

    fn bump_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
    }

    fn load_challenge(env: &Env, id: u64) -> Result<VdfChallenge, VdfError> {
        let key = DataKey::Challenge(id);
        let c: VdfChallenge = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(VdfError::ChallengeNotFound)?;
        env.storage()
            .persistent()
            .extend_ttl(&key, CHALLENGE_TTL_THRESHOLD, CHALLENGE_TTL_EXTEND_TO);
        Ok(c)
    }

    fn save_challenge(env: &Env, c: &VdfChallenge) {
        let key = DataKey::Challenge(c.id);
        env.storage().persistent().set(&key, c);
        env.storage()
            .persistent()
            .extend_ttl(&key, CHALLENGE_TTL_THRESHOLD, CHALLENGE_TTL_EXTEND_TO);
    }

    fn add_accounted(env: &Env, token: &Address, delta: i128) -> Result<(), VdfError> {
        let key = DataKey::TotalAccounted(token.clone());
        let cur: i128 = env.storage().instance().get(&key).unwrap_or(0);
        let next = cur.checked_add(delta).ok_or(VdfError::Overflow)?;
        env.storage().instance().set(&key, &next);
        Ok(())
    }

    fn sub_accounted(env: &Env, token: &Address, delta: i128) -> Result<(), VdfError> {
        let key = DataKey::TotalAccounted(token.clone());
        let cur: i128 = env.storage().instance().get(&key).unwrap_or(0);
        let next = cur
            .checked_sub(delta)
            .ok_or(VdfError::SolvencyViolation)?;
        env.storage().instance().set(&key, &next);
        Ok(())
    }
}
