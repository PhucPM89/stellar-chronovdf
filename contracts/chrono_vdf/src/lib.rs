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
const ENTRY_TTL_THRESHOLD: u32 = 50_000;
const ENTRY_TTL_EXTEND_TO: u32 = 500_000;
const MAX_LABEL_LEN: u32 = 64;
const MAX_CIPHERTEXT_LEN: u32 = 256;
const MAX_CHUNK_STEPS: u32 = 250;
const MAX_TARGET_STEPS: u32 = 100_000;
/// Optimistic O(log T) Bisection VDF supports up to 1,000,000 sequential BN254 Fr MinRoot steps
/// (multi-minute real physical wall-clock delay!) verified on-chain in O(1) gas!
const MAX_OPTIMISTIC_STEPS: u32 = 1_000_000;
const MIN_CHALLENGE_WINDOW_LEDGERS: u32 = 2;
const MAX_CHALLENGE_WINDOW_LEDGERS: u32 = 100_000;
const BISECTION_TURN_LEDGERS: u32 = 30;
const MAX_AUCTION_BIDDERS: u32 = 64;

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
    // ---- ChronoVDF v2.0 Optimistic O(log T) Bisection & Fair Auction Errors ----
    OptimisticRoundNotFound = 14,
    InvalidChallengeWindow = 15,
    InvalidBondAmount = 16,
    InvalidRoundState = 17,
    ChallengeWindowActive = 18,
    ChallengeWindowExpired = 19,
    DisputeNotFound = 20,
    NotDisputeParty = 21,
    NotYourTurn = 22,
    BisectionNotSingleStep = 23,
    BisectionAlreadySingleStep = 24,
    TurnNotExpired = 25,
    AuctionNotFound = 26,
    AuctionAlreadySettled = 27,
    AuctionCommitsClosed = 28,
    AuctionVdfNotReady = 29,
    AuctionNoBidders = 30,
    AuctionFull = 31,
    DuplicateBidder = 32,
    BeaconNotReady = 33,
    SelfChallengeForbidden = 34,
    InvalidKaryCheckpoints = 35,
    InvalidKarySlot = 36,
    BatchDexNotFound = 37,
    BatchDexAlreadyCleared = 38,
    BatchDexCommitsClosed = 39,
    BatchDexVdfNotReady = 40,
    BatchDexOrderNotFound = 41,
    BatchDexInvalidReveal = 42,
    BatchDexInvalidOrder = 43,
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
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum OptimisticStatus {
    /// Open for any permissionless solver to post `claimed_final_y` + solver bond.
    Open = 0,
    /// Solver posted `claimed_final_y` + bond; inside challenge window awaiting disputes.
    Claimed = 1,
    /// Active interactive O(log T) binary bisection dispute underway!
    Disputed = 2,
    /// Finalized (uncontested OR solver survived dispute): randomness live & payout released.
    Finalized = 3,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum BisectionTurn {
    SolverTurn = 0,
    ChallengerTurn = 1,
    ReadyForSingleStepProof = 2,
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
    pub seed_x0: BytesN<32>,
    pub current_x: BytesN<32>,
    pub verified_steps: u32,
    pub target_steps: u32,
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

/// ChronoVDF v2.0: Optimistic O(log T) Bisection MinRoot VDF Round.
/// Enables 10,000–1,000,000+ REAL sequential BN254 Fr 5th-roots (multi-second to multi-minute
/// physical wall-clock delay) with O(1) optimistic settlement and O(1) single-step `bn254.fr_pow`
/// cryptographic fraud-proof slashing!
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OptimisticVdfRound {
    pub id: u64,
    pub label: String,
    pub token: Address,
    pub creator: Address,
    pub seed_x0: BytesN<32>,
    pub target_steps: u32,
    pub challenge_window_ledgers: u32,
    pub solver_bounty: i128,
    pub required_bond: i128,
    pub status: OptimisticStatus,
    pub solver: Address,
    pub claimed_final_y: BytesN<32>,
    pub claim_ledger: u32,
    pub challenge_deadline: u32,
    pub max_finality_ledger: u32,
    pub disputes_survived: u32,
    pub finalized_ledger: u32,
    pub beacon_randomness: BytesN<32>,
    pub slash_count: u32,
}

/// Interactive binary OR 16-ary (`k = 16`) bisection state narrowing `[lo, hi]` from `T` steps down
/// to `hi - lo == 1` in `ceil(log16(T))` turns (5 rounds for 1,000,000 steps!), ending in ONE native `bn254.fr_pow`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BisectionDispute {
    pub round_id: u64,
    pub solver: Address,
    pub challenger: Address,
    pub challenger_bond: i128,
    pub lo: u32,
    pub hi: u32,
    pub lo_x: BytesN<32>,
    pub hi_x: BytesN<32>,
    pub pending_mid: u32,
    pub pending_mid_x: BytesN<32>,
    pub k_ary_indices: Vec<u32>,
    pub k_ary_points: Vec<BytesN<32>>,
    pub turn: BisectionTurn,
    pub turn_deadline: u32,
    pub bisection_steps_taken: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BisectionResolution {
    pub round_id: u64,
    pub solver_slashed: bool,
    pub single_step_index: u32,
    pub single_step_valid: bool,
    pub winner: Address,
    pub payout_stroops: i128,
    pub bisection_rounds: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FairAuction {
    pub id: u64,
    pub label: String,
    pub token: Address,
    pub creator: Address,
    pub vdf_round_id: u64,
    pub is_optimistic_vdf: bool,
    pub entry_stake: i128,
    pub bidders: Vec<Address>,
    pub commitments: Vec<BytesN<32>>,
    pub settled: bool,
    pub winner: Address,
    pub winning_randomness: BytesN<32>,
    pub total_pool_stroops: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BatchDexOrder {
    pub trader: Address,
    pub commitment: BytesN<32>,
    pub revealed: bool,
    pub is_buy: bool,
    pub limit_price: i128,
    pub amount: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BatchDex {
    pub id: u64,
    pub label: String,
    pub creator: Address,
    pub vdf_round_id: u64,
    pub is_optimistic_vdf: bool,
    pub orders: Vec<BatchDexOrder>,
    pub cleared: bool,
    pub clearing_price: i128,
    pub total_matched_volume: i128,
    pub filled_orders_count: u32,
    pub tie_break_randomness: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GlobalStats {
    pub challenge_count: u64,
    pub solved_count: u64,
    pub total_verified_minroot_steps: u64,
    pub total_bounties_paid_stroops: i128,
    pub total_escrow_unlocked_stroops: i128,
    pub optimistic_round_count: u64,
    pub optimistic_finalized_count: u64,
    pub fraud_slash_count: u64,
    pub fair_auction_count: u64,
    pub batch_dex_count: u64,
    pub k16_bisection_turns: u64,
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
    // v2.0 keys
    NextOptimisticId,
    OptimisticRound(u64),
    BisectionDispute(u64),
    OptimisticFinalizedCount,
    FraudSlashCount,
    NextAuctionId,
    FairAuction(u64),
    // v3.0 keys
    NextBatchDexId,
    BatchDex(u64),
    K16BisectionTurns,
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

#[contractevent(topics = ["chronovdf", "bisect_resolved"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BisectionResolvedEvent {
    #[topic]
    pub round_id: u64,
    pub solver_slashed: bool,
    pub single_step_index: u32,
    pub winner: Address,
    pub payout_stroops: i128,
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
    // =========================================================================
    // MODE A: DIRECT NATIVE BN254 Fr MINROOT VERIFICATION (Immediate Finality)
    // =========================================================================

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
        Bn254Fr::from_bytes(digest).to_bytes()
    }

    /// Open a new Direct-Verification VDF Randomness Beacon round OR Zero-Committee Time-Lock Capsule.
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

    /// Permissionless Direct MinRoot VDF Proof Verifier (1-TX or multi-TX checkpointed chunks).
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
        Self::add_global_steps(&env, chunk_len as u64)?;

        let mut bounty_paid: i128 = 0;
        let mut escrow_released: i128 = 0;

        if ch.verified_steps == ch.target_steps {
            ch.status = ChallengeStatus::Solved;
            ch.solved_ledger = env.ledger().sequence();
            ch.solver = solver.clone();

            let mut pre = Bytes::from_slice(&env, b"CHRONOVDF:BEACON:v1:");
            pre.append(&Bytes::from_slice(&env, &ch.id.to_be_bytes()));
            pre.append(&Bytes::from_slice(&env, &final_chunk_bytes.to_array()));
            let beacon_rand = env.crypto().sha256(&pre).to_bytes();
            ch.beacon_randomness = beacon_rand.clone();

            let total_out = ch
                .solver_bounty
                .checked_add(ch.locked_escrow)
                .ok_or(VdfError::Overflow)?;
            Self::sub_accounted(&env, &ch.token, total_out)?;

            let tok = token::Client::new(&env, &ch.token);
            if ch.solver_bounty > 0 {
                bounty_paid = ch.solver_bounty;
                tok.transfer(&env.current_contract_address(), &solver, &ch.solver_bounty);
            }
            if ch.locked_escrow > 0 {
                escrow_released = ch.locked_escrow;
                tok.transfer(
                    &env.current_contract_address(),
                    &ch.beneficiary,
                    &ch.locked_escrow,
                );
            }

            let solved_n: u64 = env
                .storage()
                .instance()
                .get(&DataKey::SolvedCount)
                .unwrap_or(0)
                + 1;
            env.storage().instance().set(&DataKey::SolvedCount, &solved_n);
            Self::add_global_bounties(&env, bounty_paid)?;
            Self::add_global_escrow(&env, escrow_released)?;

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

    // =========================================================================
    // MODE B (v2.0 BREAKTHROUGH): OPTIMISTIC O(log T) BISECTION MINROOT VDF
    // Scales to 50,000–1,000,000+ REAL sequential BN254 Fr 5th-root steps
    // (true multi-second to multi-minute physical wall-clock delay!) with O(1)
    // optimistic on-chain cost and O(1) single-step `bn254.fr_pow` slashing!
    // =========================================================================

    /// Open a high-step Optimistic MinRoot VDF round (up to 1,000,000 sequential steps).
    pub fn open_optimistic_vdf(
        env: Env,
        creator: Address,
        token: Address,
        label: String,
        seed_x0: BytesN<32>,
        target_steps: u32,
        challenge_window_ledgers: u32,
        solver_bounty: i128,
        required_bond: i128,
    ) -> Result<u64, VdfError> {
        creator.require_auth();
        Self::bump_instance(&env);

        Self::assert_canonical_fr(&seed_x0)?;
        if target_steps < 2 || target_steps > MAX_OPTIMISTIC_STEPS {
            return Err(VdfError::InvalidTargetSteps);
        }
        if !(MIN_CHALLENGE_WINDOW_LEDGERS..=MAX_CHALLENGE_WINDOW_LEDGERS)
            .contains(&challenge_window_ledgers)
        {
            return Err(VdfError::InvalidChallengeWindow);
        }
        if solver_bounty <= 0 {
            return Err(VdfError::InvalidBountyOrEscrow);
        }
        if required_bond <= 0 {
            return Err(VdfError::InvalidBondAmount);
        }
        if label.len() > MAX_LABEL_LEN {
            return Err(VdfError::LabelTooLong);
        }

        token::Client::new(&env, &token).transfer(
            &creator,
            &env.current_contract_address(),
            &solver_bounty,
        );
        Self::add_accounted(&env, &token, solver_bounty)?;

        let id = env
            .storage()
            .instance()
            .get(&DataKey::NextOptimisticId)
            .unwrap_or(0u64)
            .checked_add(1)
            .ok_or(VdfError::Overflow)?;
        env.storage().instance().set(&DataKey::NextOptimisticId, &id);

        let round = OptimisticVdfRound {
            id,
            label,
            token,
            creator: creator.clone(),
            seed_x0,
            target_steps,
            challenge_window_ledgers,
            solver_bounty,
            required_bond,
            status: OptimisticStatus::Open,
            solver: creator,
            claimed_final_y: BytesN::from_array(&env, &[0u8; 32]),
            claim_ledger: 0,
            challenge_deadline: 0,
            max_finality_ledger: 0,
            disputes_survived: 0,
            finalized_ledger: 0,
            beacon_randomness: BytesN::from_array(&env, &[0u8; 32]),
            slash_count: 0,
        };
        Self::save_optimistic_round(&env, &round);
        Ok(id)
    }

    /// O(1) Optimistic VDF Claim: Solver computes `target_steps` sequential BN254 Fr 5th-roots
    /// off-chain, stakes `required_bond`, and commits `claimed_final_y` in ONE Soroban TX.
    pub fn submit_optimistic_claim(
        env: Env,
        solver: Address,
        round_id: u64,
        claimed_final_y: BytesN<32>,
    ) -> Result<OptimisticVdfRound, VdfError> {
        solver.require_auth();
        Self::bump_instance(&env);
        Self::assert_canonical_fr(&claimed_final_y)?;

        let mut r = Self::load_optimistic_round(&env, round_id)?;
        if r.status != OptimisticStatus::Open {
            return Err(VdfError::InvalidRoundState);
        }

        token::Client::new(&env, &r.token).transfer(
            &solver,
            &env.current_contract_address(),
            &r.required_bond,
        );
        Self::add_accounted(&env, &r.token, r.required_bond)?;

        let now = env.ledger().sequence();
        let max_span = r
            .challenge_window_ledgers
            .checked_mul(3)
            .ok_or(VdfError::Overflow)?;
        r.status = OptimisticStatus::Claimed;
        r.solver = solver;
        r.claimed_final_y = claimed_final_y;
        r.claim_ledger = now;
        r.challenge_deadline = now
            .checked_add(r.challenge_window_ledgers)
            .ok_or(VdfError::Overflow)?;
        r.max_finality_ledger = now.checked_add(max_span).ok_or(VdfError::Overflow)?;
        r.disputes_survived = 0;
        Self::save_optimistic_round(&env, &r);
        Ok(r)
    }

    /// ChronoVDF v3.0 — Exponential Anti-Griefing Challenger Bond (`required_bond * 2^min(disputes_survived, 6)`).
    /// Makes repeated Sybil delay-griefing exponentially unprofitable while hard-capping finality at `max_finality_ledger`.
    pub fn required_challenger_bond(env: Env, round_id: u64) -> Result<i128, VdfError> {
        let r = Self::load_optimistic_round(&env, round_id)?;
        Self::calc_escalated_bond(r.required_bond, r.disputes_survived)
    }

    /// Permissionless O(1) Finalization once the challenge window passes with zero active disputes.
    /// Releases `solver_bond + solver_bounty` to Solver and locks unbiasable Beacon randomness.
    pub fn finalize_optimistic_vdf(
        env: Env,
        round_id: u64,
    ) -> Result<OptimisticVdfRound, VdfError> {
        Self::bump_instance(&env);
        let mut r = Self::load_optimistic_round(&env, round_id)?;
        if r.status != OptimisticStatus::Claimed {
            return Err(VdfError::InvalidRoundState);
        }
        if env.ledger().sequence() < r.challenge_deadline {
            return Err(VdfError::ChallengeWindowActive);
        }

        let payout = r
            .required_bond
            .checked_add(r.solver_bounty)
            .ok_or(VdfError::Overflow)?;
        Self::finalize_optimistic_internal(&env, &mut r, payout)?;
        Ok(r)
    }

    /// Permissionless Watchtower Dispute Entry: if a Solver submitted a forged `claimed_final_y`
    /// on a 100,000+ step chain, ANY challenger stakes `required_challenger_bond` before `challenge_deadline`
    /// (and strictly before `max_finality_ledger` hard cap) to launch `O(log16 T)` or `O(log2 T)` bisection.
    pub fn open_bisection_dispute(
        env: Env,
        challenger: Address,
        round_id: u64,
    ) -> Result<BisectionDispute, VdfError> {
        challenger.require_auth();
        Self::bump_instance(&env);

        let mut r = Self::load_optimistic_round(&env, round_id)?;
        if r.status != OptimisticStatus::Claimed {
            return Err(VdfError::InvalidRoundState);
        }
        if challenger == r.solver {
            return Err(VdfError::SelfChallengeForbidden);
        }
        let now = env.ledger().sequence();
        if now >= r.challenge_deadline || now >= r.max_finality_ledger {
            return Err(VdfError::ChallengeWindowExpired);
        }

        let escalated_bond = Self::calc_escalated_bond(r.required_bond, r.disputes_survived)?;

        token::Client::new(&env, &r.token).transfer(
            &challenger,
            &env.current_contract_address(),
            &escalated_bond,
        );
        Self::add_accounted(&env, &r.token, escalated_bond)?;

        r.status = OptimisticStatus::Disputed;
        Self::save_optimistic_round(&env, &r);

        let turn = if r.target_steps == 1 {
            BisectionTurn::ReadyForSingleStepProof
        } else {
            BisectionTurn::SolverTurn
        };

        let dispute = BisectionDispute {
            round_id,
            solver: r.solver,
            challenger,
            challenger_bond: escalated_bond,
            lo: 0,
            hi: r.target_steps,
            lo_x: r.seed_x0,
            hi_x: r.claimed_final_y,
            pending_mid: 0,
            pending_mid_x: BytesN::from_array(&env, &[0u8; 32]),
            k_ary_indices: Vec::new(&env),
            k_ary_points: Vec::new(&env),
            turn,
            turn_deadline: now
                .checked_add(BISECTION_TURN_LEDGERS)
                .ok_or(VdfError::Overflow)?,
            bisection_steps_taken: 0,
        };
        Self::save_dispute(&env, &dispute);
        Ok(dispute)
    }

    /// ChronoVDF v3.0 — 16-ARY (`k = 16`) MULTI-BRANCH BISECTION SOLVER TURN:
    /// Submits `K - 1` interior canonical BN254 Fr checkpoints (`K = min(16, hi - lo)`) in ONE Soroban TX,
    /// collapsing a 1,000,000-step dispute from 20 binary rounds down to just 5 rounds (~25 seconds)!
    pub fn bisect_propose_k16(
        env: Env,
        solver: Address,
        round_id: u64,
        checkpoints: Vec<BytesN<32>>,
    ) -> Result<BisectionDispute, VdfError> {
        solver.require_auth();
        Self::bump_instance(&env);

        let mut d = Self::load_dispute(&env, round_id)?;
        if d.solver != solver {
            return Err(VdfError::NotDisputeParty);
        }
        if d.turn != BisectionTurn::SolverTurn {
            return Err(VdfError::NotYourTurn);
        }
        let span = d.hi.saturating_sub(d.lo);
        if span <= 1 {
            return Err(VdfError::BisectionAlreadySingleStep);
        }
        let k = if span < 16 { span } else { 16 };
        if checkpoints.len() != k - 1 {
            return Err(VdfError::InvalidKaryCheckpoints);
        }

        let mut indices = Vec::new(&env);
        for j in 1..k {
            let pt = checkpoints
                .get(j - 1)
                .ok_or(VdfError::InvalidKaryCheckpoints)?;
            Self::assert_canonical_fr(&pt)?;
            let offset = ((span as u64 * j as u64) / (k as u64)) as u32;
            indices.push_back(d.lo + offset);
        }

        d.k_ary_indices = indices;
        d.k_ary_points = checkpoints;
        d.turn = BisectionTurn::ChallengerTurn;
        d.turn_deadline = env
            .ledger()
            .sequence()
            .checked_add(BISECTION_TURN_LEDGERS)
            .ok_or(VdfError::Overflow)?;
        Self::save_dispute(&env, &d);
        Ok(d)
    }

    /// ChronoVDF v3.0 — 16-ARY (`k = 16`) CHALLENGER SLOT SELECTION:
    /// Picks the exact sub-interval `slot_idx ∈ [0, K-1]` containing the forged VDF step,
    /// shrinking `[lo, hi]` by up to 16x in a single turn!
    pub fn bisect_pick_k16_slot(
        env: Env,
        challenger: Address,
        round_id: u64,
        slot_idx: u32,
    ) -> Result<BisectionDispute, VdfError> {
        challenger.require_auth();
        Self::bump_instance(&env);

        let mut d = Self::load_dispute(&env, round_id)?;
        if d.challenger != challenger {
            return Err(VdfError::NotDisputeParty);
        }
        if d.turn != BisectionTurn::ChallengerTurn {
            return Err(VdfError::NotYourTurn);
        }
        let m = d.k_ary_points.len();
        if m == 0 || m != d.k_ary_indices.len() {
            return Err(VdfError::InvalidKaryCheckpoints);
        }
        let k = m + 1;
        if slot_idx >= k {
            return Err(VdfError::InvalidKarySlot);
        }

        if slot_idx == 0 {
            d.hi = d.k_ary_indices.get(0).unwrap();
            d.hi_x = d.k_ary_points.get(0).unwrap();
        } else if slot_idx == k - 1 {
            d.lo = d.k_ary_indices.get(m - 1).unwrap();
            d.lo_x = d.k_ary_points.get(m - 1).unwrap();
        } else {
            d.lo = d.k_ary_indices.get(slot_idx - 1).unwrap();
            d.lo_x = d.k_ary_points.get(slot_idx - 1).unwrap();
            d.hi = d.k_ary_indices.get(slot_idx).unwrap();
            d.hi_x = d.k_ary_points.get(slot_idx).unwrap();
        }

        d.k_ary_indices = Vec::new(&env);
        d.k_ary_points = Vec::new(&env);
        d.bisection_steps_taken = d
            .bisection_steps_taken
            .checked_add(1)
            .ok_or(VdfError::Overflow)?;
        if d.hi.saturating_sub(d.lo) <= 1 {
            d.turn = BisectionTurn::ReadyForSingleStepProof;
        } else {
            d.turn = BisectionTurn::SolverTurn;
        }
        d.turn_deadline = env
            .ledger()
            .sequence()
            .checked_add(BISECTION_TURN_LEDGERS)
            .ok_or(VdfError::Overflow)?;

        let k16_n: u64 = env
            .storage()
            .instance()
            .get(&DataKey::K16BisectionTurns)
            .unwrap_or(0)
            + 1;
        env.storage()
            .instance()
            .set(&DataKey::K16BisectionTurns, &k16_n);

        Self::save_dispute(&env, &d);
        Ok(d)
    }

    /// Solver Bisection Turn: asserts canonical intermediate BN254 Fr value `x_mid` at `mid = lo + (hi - lo)/2`.
    pub fn bisect_propose_mid(
        env: Env,
        solver: Address,
        round_id: u64,
        mid_x: BytesN<32>,
    ) -> Result<BisectionDispute, VdfError> {
        solver.require_auth();
        Self::bump_instance(&env);
        Self::assert_canonical_fr(&mid_x)?;

        let mut d = Self::load_dispute(&env, round_id)?;
        if d.solver != solver {
            return Err(VdfError::NotDisputeParty);
        }
        if d.turn != BisectionTurn::SolverTurn {
            return Err(VdfError::NotYourTurn);
        }
        if d.hi.saturating_sub(d.lo) <= 1 {
            return Err(VdfError::BisectionAlreadySingleStep);
        }

        let mid = d.lo + (d.hi - d.lo) / 2;
        d.pending_mid = mid;
        d.pending_mid_x = mid_x;
        d.turn = BisectionTurn::ChallengerTurn;
        d.turn_deadline = env
            .ledger()
            .sequence()
            .checked_add(BISECTION_TURN_LEDGERS)
            .ok_or(VdfError::Overflow)?;
        Self::save_dispute(&env, &d);
        Ok(d)
    }

    /// Challenger Bisection Turn: picks the half containing the divergence!
    /// - `take_left_half == true`  -> Challenger disagrees with `pending_mid_x`, narrows to `[lo, mid]`.
    /// - `take_left_half == false` -> Challenger agrees with `pending_mid_x`, narrows to `[mid, hi]`.
    /// Preserves invariant: `lo_x` is agreed, `hi_x` is disputed.
    pub fn bisect_pick_half(
        env: Env,
        challenger: Address,
        round_id: u64,
        take_left_half: bool,
    ) -> Result<BisectionDispute, VdfError> {
        challenger.require_auth();
        Self::bump_instance(&env);

        let mut d = Self::load_dispute(&env, round_id)?;
        if d.challenger != challenger {
            return Err(VdfError::NotDisputeParty);
        }
        if d.turn != BisectionTurn::ChallengerTurn {
            return Err(VdfError::NotYourTurn);
        }

        if take_left_half {
            d.hi = d.pending_mid;
            d.hi_x = d.pending_mid_x.clone();
        } else {
            d.lo = d.pending_mid;
            d.lo_x = d.pending_mid_x.clone();
        }
        d.bisection_steps_taken = d
            .bisection_steps_taken
            .checked_add(1)
            .ok_or(VdfError::Overflow)?;

        if d.hi.saturating_sub(d.lo) <= 1 {
            d.turn = BisectionTurn::ReadyForSingleStepProof;
        } else {
            d.turn = BisectionTurn::SolverTurn;
        }
        d.turn_deadline = env
            .ledger()
            .sequence()
            .checked_add(BISECTION_TURN_LEDGERS)
            .ok_or(VdfError::Overflow)?;
        Self::save_dispute(&env, &d);
        Ok(d)
    }

    /// O(1) Single-Step Cryptographic Final Verdict (Permissionless once `hi - lo == 1`)!
    /// Executes ONE single native Protocol 25 `bn254.fr_pow(&hi_x, 5) == bn254.fr_add(&lo_x, &hi)`:
    /// - If INVALID: slashes 100% of Solver's bond -> pays `challenger_bond + solver_bond` to Challenger,
    ///   and re-opens the round for an honest solver!
    /// - If VALID: slashes 100% of Challenger's bond (anti-griefing) -> pays `solver_bond + challenger_bond + bounty`
    ///   to Solver and finalizes the round!
    pub fn resolve_single_step_proof(
        env: Env,
        round_id: u64,
    ) -> Result<BisectionResolution, VdfError> {
        Self::bump_instance(&env);
        let mut r = Self::load_optimistic_round(&env, round_id)?;
        if r.status != OptimisticStatus::Disputed {
            return Err(VdfError::InvalidRoundState);
        }
        let d = Self::load_dispute(&env, round_id)?;
        if d.hi.saturating_sub(d.lo) != 1 || d.turn != BisectionTurn::ReadyForSingleStepProof {
            return Err(VdfError::BisectionNotSingleStep);
        }

        let step_idx = d.hi;
        let valid = Self::check_minroot_step(&env, &d.lo_x, &d.hi_x, step_idx);
        let combined_bonds = r
            .required_bond
            .checked_add(d.challenger_bond)
            .ok_or(VdfError::Overflow)?;

        // Remove dispute record before external token transfers (strict CEI)
        env.storage()
            .persistent()
            .remove(&DataKey::BisectionDispute(round_id));

        if !valid {
            // SOLVER CAUGHT CHEATING! Slash 100% solver bond -> Challenger; reopen round!
            Self::sub_accounted(&env, &r.token, combined_bonds)?;
            r.status = OptimisticStatus::Open;
            r.claimed_final_y = BytesN::from_array(&env, &[0u8; 32]);
            r.claim_ledger = 0;
            r.challenge_deadline = 0;
            r.slash_count = r.slash_count.checked_add(1).ok_or(VdfError::Overflow)?;
            Self::save_optimistic_round(&env, &r);
            Self::inc_fraud_slashes(&env)?;

            token::Client::new(&env, &r.token).transfer(
                &env.current_contract_address(),
                &d.challenger,
                &combined_bonds,
            );

            BisectionResolvedEvent {
                round_id,
                solver_slashed: true,
                single_step_index: step_idx,
                winner: d.challenger.clone(),
                payout_stroops: combined_bonds,
            }
            .publish(&env);

            Ok(BisectionResolution {
                round_id,
                solver_slashed: true,
                single_step_index: step_idx,
                single_step_valid: false,
                winner: d.challenger,
                payout_stroops: combined_bonds,
                bisection_rounds: d.bisection_steps_taken,
            })
        } else {
            // SOLVER PROVED STEP VALID! Slash 100% of Challenger's bond to Solver,
            // increment `disputes_survived` (doubling next challenger's bond via 2^k anti-griefing!),
            // and keep challenge_deadline >= original deadline AND <= max_finality_ledger hard cap!
            let slash_payout = d.challenger_bond;
            Self::sub_accounted(&env, &r.token, slash_payout)?;
            r.status = OptimisticStatus::Claimed;
            r.disputes_survived = r
                .disputes_survived
                .checked_add(1)
                .ok_or(VdfError::Overflow)?;
            let now = env.ledger().sequence();
            let ext = now
                .checked_add(r.challenge_window_ledgers)
                .ok_or(VdfError::Overflow)?;
            let capped = if ext > r.max_finality_ledger {
                r.max_finality_ledger
            } else {
                ext
            };
            if capped > r.challenge_deadline {
                r.challenge_deadline = capped;
            }
            Self::save_optimistic_round(&env, &r);

            token::Client::new(&env, &r.token).transfer(
                &env.current_contract_address(),
                &d.solver,
                &slash_payout,
            );

            BisectionResolvedEvent {
                round_id,
                solver_slashed: false,
                single_step_index: step_idx,
                winner: d.solver.clone(),
                payout_stroops: slash_payout,
            }
            .publish(&env);

            Ok(BisectionResolution {
                round_id,
                solver_slashed: false,
                single_step_index: step_idx,
                single_step_valid: true,
                winner: d.solver,
                payout_stroops: slash_payout,
                bisection_rounds: d.bisection_steps_taken,
            })
        }
    }

    /// Permissionless Timeout Enforcement: if either party stalls during bisection past `turn_deadline`,
    /// their bond is slashed automatically so disputes can NEVER deadlock!
    pub fn claim_bisection_timeout(
        env: Env,
        round_id: u64,
    ) -> Result<BisectionResolution, VdfError> {
        Self::bump_instance(&env);
        let mut r = Self::load_optimistic_round(&env, round_id)?;
        if r.status != OptimisticStatus::Disputed {
            return Err(VdfError::InvalidRoundState);
        }
        let d = Self::load_dispute(&env, round_id)?;
        if d.turn == BisectionTurn::ReadyForSingleStepProof {
            return Err(VdfError::BisectionAlreadySingleStep);
        }
        if env.ledger().sequence() < d.turn_deadline {
            return Err(VdfError::TurnNotExpired);
        }

        let combined_bonds = r
            .required_bond
            .checked_add(d.challenger_bond)
            .ok_or(VdfError::Overflow)?;
        env.storage()
            .persistent()
            .remove(&DataKey::BisectionDispute(round_id));

        if d.turn == BisectionTurn::SolverTurn {
            // Solver stalled -> Slash solver, pay Challenger, reopen round
            Self::sub_accounted(&env, &r.token, combined_bonds)?;
            r.status = OptimisticStatus::Open;
            r.claimed_final_y = BytesN::from_array(&env, &[0u8; 32]);
            r.claim_ledger = 0;
            r.challenge_deadline = 0;
            r.slash_count = r.slash_count.checked_add(1).ok_or(VdfError::Overflow)?;
            Self::save_optimistic_round(&env, &r);
            Self::inc_fraud_slashes(&env)?;

            token::Client::new(&env, &r.token).transfer(
                &env.current_contract_address(),
                &d.challenger,
                &combined_bonds,
            );

            Ok(BisectionResolution {
                round_id,
                solver_slashed: true,
                single_step_index: 0,
                single_step_valid: false,
                winner: d.challenger,
                payout_stroops: combined_bonds,
                bisection_rounds: d.bisection_steps_taken,
            })
        } else {
            // Challenger stalled -> Slash 100% challenger bond to Solver, escalate next bond (2^k),
            // and clamp challenge_deadline to max_finality_ledger (blocks BOTH Sybil early finality AND infinite griefing!)
            let slash_payout = d.challenger_bond;
            Self::sub_accounted(&env, &r.token, slash_payout)?;
            r.status = OptimisticStatus::Claimed;
            r.disputes_survived = r
                .disputes_survived
                .checked_add(1)
                .ok_or(VdfError::Overflow)?;
            let now = env.ledger().sequence();
            let ext = now
                .checked_add(r.challenge_window_ledgers)
                .ok_or(VdfError::Overflow)?;
            let capped = if ext > r.max_finality_ledger {
                r.max_finality_ledger
            } else {
                ext
            };
            if capped > r.challenge_deadline {
                r.challenge_deadline = capped;
            }
            Self::save_optimistic_round(&env, &r);

            token::Client::new(&env, &r.token).transfer(
                &env.current_contract_address(),
                &d.solver,
                &slash_payout,
            );

            Ok(BisectionResolution {
                round_id,
                solver_slashed: false,
                single_step_index: 0,
                single_step_valid: true,
                winner: d.solver,
                payout_stroops: slash_payout,
                bisection_rounds: d.bisection_steps_taken,
            })
        }
    }

    // =========================================================================
    // MODE C (v2.0 DEFI PRIMITIVE): IChronoBeacon + MEV-PROOF FAIR AUCTION
    // =========================================================================

    /// Standard `IChronoBeacon` cross-contract oracle getter for ANY Soroban DeFi protocol.
    pub fn get_beacon_randomness(
        env: Env,
        round_id: u64,
        is_optimistic: bool,
    ) -> Result<BytesN<32>, VdfError> {
        if is_optimistic {
            let r = Self::load_optimistic_round(&env, round_id)?;
            if r.status != OptimisticStatus::Finalized {
                return Err(VdfError::BeaconNotReady);
            }
            Ok(r.beacon_randomness)
        } else {
            let c = Self::load_challenge(&env, round_id)?;
            if c.status != ChallengeStatus::Solved {
                return Err(VdfError::BeaconNotReady);
            }
            Ok(c.beacon_randomness)
        }
    }

    /// Create an MEV-Proof Commit-Reveal Fair Auction / Liquidation Selection bound to an OPEN VDF round.
    pub fn create_fair_auction(
        env: Env,
        creator: Address,
        token: Address,
        label: String,
        vdf_round_id: u64,
        is_optimistic_vdf: bool,
        entry_stake: i128,
    ) -> Result<u64, VdfError> {
        creator.require_auth();
        Self::bump_instance(&env);
        if label.len() > MAX_LABEL_LEN {
            return Err(VdfError::LabelTooLong);
        }
        if entry_stake <= 0 {
            return Err(VdfError::InvalidBountyOrEscrow);
        }

        // Verify the target VDF round exists and has NOT been solved yet (so randomness is still unknown!)
        if is_optimistic_vdf {
            let r = Self::load_optimistic_round(&env, vdf_round_id)?;
            if r.status == OptimisticStatus::Finalized {
                return Err(VdfError::AuctionCommitsClosed);
            }
        } else {
            let c = Self::load_challenge(&env, vdf_round_id)?;
            if c.status == ChallengeStatus::Solved {
                return Err(VdfError::AuctionCommitsClosed);
            }
        }

        let id = env
            .storage()
            .instance()
            .get(&DataKey::NextAuctionId)
            .unwrap_or(0u64)
            .checked_add(1)
            .ok_or(VdfError::Overflow)?;
        env.storage().instance().set(&DataKey::NextAuctionId, &id);

        let auction = FairAuction {
            id,
            label,
            token,
            creator: creator.clone(),
            vdf_round_id,
            is_optimistic_vdf,
            entry_stake,
            bidders: Vec::new(&env),
            commitments: Vec::new(&env),
            settled: false,
            winner: creator,
            winning_randomness: BytesN::from_array(&env, &[0u8; 32]),
            total_pool_stroops: 0,
        };
        Self::save_auction(&env, &auction);
        Ok(id)
    }

    /// Commit a sealed bid strictly BEFORE the linked VDF Beacon finalizes (zero MEV frontrunning!).
    pub fn commit_fair_bid(
        env: Env,
        bidder: Address,
        auction_id: u64,
        bid_commitment: BytesN<32>,
    ) -> Result<FairAuction, VdfError> {
        bidder.require_auth();
        Self::bump_instance(&env);

        let mut a = Self::load_auction(&env, auction_id)?;
        if a.settled {
            return Err(VdfError::AuctionAlreadySettled);
        }
        if a.bidders.len() >= MAX_AUCTION_BIDDERS {
            return Err(VdfError::AuctionFull);
        }

        // Anti-MEV Gate: strictly reject any bid submitted once the VDF output exists!
        if a.is_optimistic_vdf {
            let r = Self::load_optimistic_round(&env, a.vdf_round_id)?;
            if r.status != OptimisticStatus::Open {
                return Err(VdfError::AuctionCommitsClosed);
            }
        } else {
            let c = Self::load_challenge(&env, a.vdf_round_id)?;
            if c.status != ChallengeStatus::Open {
                return Err(VdfError::AuctionCommitsClosed);
            }
        }

        for i in 0..a.bidders.len() {
            if a.bidders.get(i).unwrap() == bidder {
                return Err(VdfError::DuplicateBidder);
            }
        }

        token::Client::new(&env, &a.token).transfer(
            &bidder,
            &env.current_contract_address(),
            &a.entry_stake,
        );
        Self::add_accounted(&env, &a.token, a.entry_stake)?;

        a.bidders.push_back(bidder);
        a.commitments.push_back(bid_commitment);
        a.total_pool_stroops = a
            .total_pool_stroops
            .checked_add(a.entry_stake)
            .ok_or(VdfError::Overflow)?;
        Self::save_auction(&env, &a);
        Ok(a)
    }

    /// Permissionlessly settle the Fair Auction once the linked physical-time VDF Beacon is finalized!
    pub fn settle_fair_auction(env: Env, auction_id: u64) -> Result<FairAuction, VdfError> {
        Self::bump_instance(&env);
        let mut a = Self::load_auction(&env, auction_id)?;
        if a.settled {
            return Err(VdfError::AuctionAlreadySettled);
        }
        if a.bidders.is_empty() {
            return Err(VdfError::AuctionNoBidders);
        }

        let beacon = Self::get_beacon_randomness(env.clone(), a.vdf_round_id, a.is_optimistic_vdf)
            .map_err(|_| VdfError::AuctionVdfNotReady)?;

        let mut pre = Bytes::from_slice(&env, b"CHRONOVDF:AUCTION:v2:");
        pre.append(&Bytes::from_slice(&env, &a.id.to_be_bytes()));
        pre.append(&Bytes::from_slice(&env, &beacon.to_array()));
        let draw = env.crypto().sha256(&pre).to_bytes();
        let draw_arr = draw.to_array();
        let roll = u64::from_be_bytes([
            draw_arr[0],
            draw_arr[1],
            draw_arr[2],
            draw_arr[3],
            draw_arr[4],
            draw_arr[5],
            draw_arr[6],
            draw_arr[7],
        ]);
        let winner_idx = (roll % (a.bidders.len() as u64)) as u32;
        let winner = a.bidders.get(winner_idx).ok_or(VdfError::AuctionNoBidders)?;

        let pool = a.total_pool_stroops;
        a.settled = true;
        a.winner = winner.clone();
        a.winning_randomness = draw;
        Self::sub_accounted(&env, &a.token, pool)?;
        Self::save_auction(&env, &a);

        token::Client::new(&env, &a.token).transfer(
            &env.current_contract_address(),
            &winner,
            &pool,
        );
        Ok(a)
    }

    // =========================================================================
    // VIEW & AUDIT METHODS
    // =========================================================================

    pub fn get_challenge(env: Env, challenge_id: u64) -> Result<VdfChallenge, VdfError> {
        Self::load_challenge(&env, challenge_id)
    }

    pub fn get_optimistic_round(env: Env, round_id: u64) -> Result<OptimisticVdfRound, VdfError> {
        Self::load_optimistic_round(&env, round_id)
    }

    pub fn get_bisection_dispute(env: Env, round_id: u64) -> Result<BisectionDispute, VdfError> {
        Self::load_dispute(&env, round_id)
    }

    pub fn get_fair_auction(env: Env, auction_id: u64) -> Result<FairAuction, VdfError> {
        Self::load_auction(&env, auction_id)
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
            optimistic_round_count: env
                .storage()
                .instance()
                .get(&DataKey::NextOptimisticId)
                .unwrap_or(0),
            optimistic_finalized_count: env
                .storage()
                .instance()
                .get(&DataKey::OptimisticFinalizedCount)
                .unwrap_or(0),
            fraud_slash_count: env
                .storage()
                .instance()
                .get(&DataKey::FraudSlashCount)
                .unwrap_or(0),
            fair_auction_count: env
                .storage()
                .instance()
                .get(&DataKey::NextAuctionId)
                .unwrap_or(0),
            batch_dex_count: env
                .storage()
                .instance()
                .get(&DataKey::NextBatchDexId)
                .unwrap_or(0),
            k16_bisection_turns: env
                .storage()
                .instance()
                .get(&DataKey::K16BisectionTurns)
                .unwrap_or(0),
            ledger_sequence: env.ledger().sequence(),
        }
    }

    // =========================================================================
    // MODE D (ChronoVDF v3.0): VDF-SHIELDED UNIFORM-PRICE BATCH CLEARING DEX
    // Zero Front-Running, Zero Sandwich MEV, Zero Centralized Sequencer!
    // =========================================================================

    pub fn create_batch_dex(
        env: Env,
        creator: Address,
        label: String,
        vdf_round_id: u64,
        is_optimistic_vdf: bool,
    ) -> Result<u64, VdfError> {
        creator.require_auth();
        Self::bump_instance(&env);
        if label.len() > MAX_LABEL_LEN {
            return Err(VdfError::LabelTooLong);
        }
        // Ensure VDF round exists and is NOT yet finalized (commits must precede VDF output!)
        if Self::try_read_vdf_randomness(&env, vdf_round_id, is_optimistic_vdf).is_some() {
            return Err(VdfError::BatchDexCommitsClosed);
        }
        let id = env
            .storage()
            .instance()
            .get(&DataKey::NextBatchDexId)
            .unwrap_or(0u64)
            .checked_add(1)
            .ok_or(VdfError::Overflow)?;
        env.storage().instance().set(&DataKey::NextBatchDexId, &id);

        let dex = BatchDex {
            id,
            label,
            creator,
            vdf_round_id,
            is_optimistic_vdf,
            orders: Vec::new(&env),
            cleared: false,
            clearing_price: 0,
            total_matched_volume: 0,
            filled_orders_count: 0,
            tie_break_randomness: BytesN::from_array(&env, &[0u8; 32]),
        };
        Self::save_batch_dex(&env, &dex);
        Ok(id)
    }

    pub fn preview_dex_commit(
        env: Env,
        batch_id: u64,
        trader: Address,
        is_buy: bool,
        limit_price: i128,
        amount: i128,
        salt: BytesN<32>,
    ) -> BytesN<32> {
        let mut msg = Bytes::from_slice(&env, b"CHRONO:DEX_ORDER:v3:");
        msg.extend_from_slice(&batch_id.to_be_bytes());
        let th = env.crypto().sha256(&trader.to_string().to_bytes());
        msg.extend_from_slice(&th.to_array());
        msg.extend_from_slice(&[if is_buy { 1u8 } else { 0u8 }]);
        msg.extend_from_slice(&limit_price.to_be_bytes());
        msg.extend_from_slice(&amount.to_be_bytes());
        msg.extend_from_slice(&salt.to_array());
        env.crypto().sha256(&msg).to_bytes()
    }

    /// Sealed-Bid Order Commit: ONLY allowed BEFORE the VDF round finalizes (zero MEV sandwiching!).
    pub fn commit_dex_order(
        env: Env,
        trader: Address,
        batch_id: u64,
        commitment: BytesN<32>,
    ) -> Result<u32, VdfError> {
        trader.require_auth();
        Self::bump_instance(&env);
        let mut dex = Self::load_batch_dex(&env, batch_id)?;
        if dex.cleared {
            return Err(VdfError::BatchDexAlreadyCleared);
        }
        if Self::try_read_vdf_randomness(&env, dex.vdf_round_id, dex.is_optimistic_vdf).is_some() {
            return Err(VdfError::BatchDexCommitsClosed);
        }
        if dex.orders.len() >= MAX_AUCTION_BIDDERS {
            return Err(VdfError::AuctionFull);
        }
        dex.orders.push_back(BatchDexOrder {
            trader,
            commitment,
            revealed: false,
            is_buy: false,
            limit_price: 0,
            amount: 0,
        });
        let idx = dex.orders.len() - 1;
        Self::save_batch_dex(&env, &dex);
        Ok(idx)
    }

    /// Reveal sealed order ONLY AFTER the VDF round has finalized on-chain!
    pub fn reveal_dex_order(
        env: Env,
        trader: Address,
        batch_id: u64,
        order_idx: u32,
        is_buy: bool,
        limit_price: i128,
        amount: i128,
        salt: BytesN<32>,
    ) -> Result<BatchDexOrder, VdfError> {
        trader.require_auth();
        Self::bump_instance(&env);
        if limit_price <= 0 || amount <= 0 {
            return Err(VdfError::BatchDexInvalidOrder);
        }
        let mut dex = Self::load_batch_dex(&env, batch_id)?;
        if dex.cleared {
            return Err(VdfError::BatchDexAlreadyCleared);
        }
        if Self::try_read_vdf_randomness(&env, dex.vdf_round_id, dex.is_optimistic_vdf).is_none() {
            return Err(VdfError::BatchDexVdfNotReady);
        }
        let mut order = dex
            .orders
            .get(order_idx)
            .ok_or(VdfError::BatchDexOrderNotFound)?;
        if order.trader != trader || order.revealed {
            return Err(VdfError::BatchDexInvalidReveal);
        }
        let expected = Self::preview_dex_commit(
            env.clone(),
            batch_id,
            trader,
            is_buy,
            limit_price,
            amount,
            salt,
        );
        if expected != order.commitment {
            return Err(VdfError::BatchDexInvalidReveal);
        }
        order.revealed = true;
        order.is_buy = is_buy;
        order.limit_price = limit_price;
        order.amount = amount;
        dex.orders.set(order_idx, order.clone());
        Self::save_batch_dex(&env, &dex);
        Ok(order)
    }

    /// Permissionless Uniform-Price Batch Clearing: computes the exact clearing price maximizing
    /// matched supply & demand across all revealed limit orders, using VDF `beacon_randomness`
    /// as unbiasable tie-break entropy (zero MEV extraction!).
    pub fn clear_batch_dex(env: Env, batch_id: u64) -> Result<BatchDex, VdfError> {
        Self::bump_instance(&env);
        let mut dex = Self::load_batch_dex(&env, batch_id)?;
        if dex.cleared {
            return Err(VdfError::BatchDexAlreadyCleared);
        }
        let rand = Self::try_read_vdf_randomness(&env, dex.vdf_round_id, dex.is_optimistic_vdf)
            .ok_or(VdfError::BatchDexVdfNotReady)?;

        let n = dex.orders.len();
        let mut best_price: i128 = 0;
        let mut best_vol: i128 = 0;
        let mut best_fills: u32 = 0;
        let prefer_higher_on_tie = (rand.to_array()[0] & 1) == 1;

        for i in 0..n {
            let cand = dex.orders.get(i).unwrap();
            if !cand.revealed {
                continue;
            }
            let p = cand.limit_price;
            let mut buy_vol: i128 = 0;
            let mut sell_vol: i128 = 0;
            let mut fills: u32 = 0;
            for j in 0..n {
                let o = dex.orders.get(j).unwrap();
                if !o.revealed {
                    continue;
                }
                if o.is_buy && o.limit_price >= p {
                    buy_vol = buy_vol.checked_add(o.amount).ok_or(VdfError::Overflow)?;
                    fills += 1;
                } else if !o.is_buy && o.limit_price <= p {
                    sell_vol = sell_vol.checked_add(o.amount).ok_or(VdfError::Overflow)?;
                    fills += 1;
                }
            }
            let matched = if buy_vol < sell_vol { buy_vol } else { sell_vol };
            if matched > best_vol
                || (matched > 0
                    && matched == best_vol
                    && ((prefer_higher_on_tie && p > best_price)
                        || (!prefer_higher_on_tie && (best_price == 0 || p < best_price))))
            {
                best_vol = matched;
                best_price = p;
                best_fills = fills;
            }
        }

        dex.cleared = true;
        dex.clearing_price = best_price;
        dex.total_matched_volume = best_vol;
        dex.filled_orders_count = best_fills;
        dex.tie_break_randomness = rand;
        Self::save_batch_dex(&env, &dex);
        Ok(dex)
    }

    pub fn get_batch_dex(env: Env, batch_id: u64) -> Result<BatchDex, VdfError> {
        Self::load_batch_dex(&env, batch_id)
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

    // =========================================================================
    // INTERNAL HELPERS
    // =========================================================================

    fn finalize_optimistic_internal(
        env: &Env,
        r: &mut OptimisticVdfRound,
        total_payout_to_solver: i128,
    ) -> Result<(), VdfError> {
        let mut pre = Bytes::from_slice(env, b"CHRONOVDF:OPT:v2:");
        pre.append(&Bytes::from_slice(env, &r.id.to_be_bytes()));
        pre.append(&Bytes::from_slice(env, &r.claimed_final_y.to_array()));
        let rand = env.crypto().sha256(&pre).to_bytes();

        r.status = OptimisticStatus::Finalized;
        r.finalized_ledger = env.ledger().sequence();
        r.beacon_randomness = rand.clone();

        Self::sub_accounted(env, &r.token, total_payout_to_solver)?;
        Self::save_optimistic_round(env, r);
        Self::add_global_steps(env, r.target_steps as u64)?;
        Self::add_global_bounties(env, r.solver_bounty)?;

        let fin_n: u64 = env
            .storage()
            .instance()
            .get(&DataKey::OptimisticFinalizedCount)
            .unwrap_or(0)
            + 1;
        env.storage()
            .instance()
            .set(&DataKey::OptimisticFinalizedCount, &fin_n);

        token::Client::new(env, &r.token).transfer(
            &env.current_contract_address(),
            &r.solver,
            &total_payout_to_solver,
        );

        VdfSolvedEvent {
            challenge_id: r.id,
            solver: r.solver.clone(),
            target_steps: r.target_steps,
            final_y: r.claimed_final_y.clone(),
            beacon_randomness: rand,
            bounty_paid: r.solver_bounty,
        }
        .publish(env);
        Ok(())
    }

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
            .extend_ttl(&key, ENTRY_TTL_THRESHOLD, ENTRY_TTL_EXTEND_TO);
        Ok(c)
    }

    fn save_challenge(env: &Env, c: &VdfChallenge) {
        let key = DataKey::Challenge(c.id);
        env.storage().persistent().set(&key, c);
        env.storage()
            .persistent()
            .extend_ttl(&key, ENTRY_TTL_THRESHOLD, ENTRY_TTL_EXTEND_TO);
    }

    fn load_optimistic_round(env: &Env, id: u64) -> Result<OptimisticVdfRound, VdfError> {
        let key = DataKey::OptimisticRound(id);
        let r: OptimisticVdfRound = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(VdfError::OptimisticRoundNotFound)?;
        env.storage()
            .persistent()
            .extend_ttl(&key, ENTRY_TTL_THRESHOLD, ENTRY_TTL_EXTEND_TO);
        Ok(r)
    }

    fn save_optimistic_round(env: &Env, r: &OptimisticVdfRound) {
        let key = DataKey::OptimisticRound(r.id);
        env.storage().persistent().set(&key, r);
        env.storage()
            .persistent()
            .extend_ttl(&key, ENTRY_TTL_THRESHOLD, ENTRY_TTL_EXTEND_TO);
    }

    fn load_dispute(env: &Env, round_id: u64) -> Result<BisectionDispute, VdfError> {
        let key = DataKey::BisectionDispute(round_id);
        let d: BisectionDispute = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(VdfError::DisputeNotFound)?;
        env.storage()
            .persistent()
            .extend_ttl(&key, ENTRY_TTL_THRESHOLD, ENTRY_TTL_EXTEND_TO);
        Ok(d)
    }

    fn save_dispute(env: &Env, d: &BisectionDispute) {
        let key = DataKey::BisectionDispute(d.round_id);
        env.storage().persistent().set(&key, d);
        env.storage()
            .persistent()
            .extend_ttl(&key, ENTRY_TTL_THRESHOLD, ENTRY_TTL_EXTEND_TO);
    }

    fn load_auction(env: &Env, id: u64) -> Result<FairAuction, VdfError> {
        let key = DataKey::FairAuction(id);
        let a: FairAuction = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(VdfError::AuctionNotFound)?;
        env.storage()
            .persistent()
            .extend_ttl(&key, ENTRY_TTL_THRESHOLD, ENTRY_TTL_EXTEND_TO);
        Ok(a)
    }

    fn save_auction(env: &Env, a: &FairAuction) {
        let key = DataKey::FairAuction(a.id);
        env.storage().persistent().set(&key, a);
        env.storage()
            .persistent()
            .extend_ttl(&key, ENTRY_TTL_THRESHOLD, ENTRY_TTL_EXTEND_TO);
    }

    fn load_batch_dex(env: &Env, id: u64) -> Result<BatchDex, VdfError> {
        let key = DataKey::BatchDex(id);
        let d: BatchDex = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(VdfError::BatchDexNotFound)?;
        env.storage()
            .persistent()
            .extend_ttl(&key, ENTRY_TTL_THRESHOLD, ENTRY_TTL_EXTEND_TO);
        Ok(d)
    }

    fn save_batch_dex(env: &Env, d: &BatchDex) {
        let key = DataKey::BatchDex(d.id);
        env.storage().persistent().set(&key, d);
        env.storage()
            .persistent()
            .extend_ttl(&key, ENTRY_TTL_THRESHOLD, ENTRY_TTL_EXTEND_TO);
    }

    fn calc_escalated_bond(base_bond: i128, disputes_survived: u32) -> Result<i128, VdfError> {
        let exp = if disputes_survived > 6 {
            6
        } else {
            disputes_survived
        };
        let mult: i128 = 1i128 << exp;
        base_bond.checked_mul(mult).ok_or(VdfError::Overflow)
    }

    fn try_read_vdf_randomness(env: &Env, round_id: u64, is_optimistic: bool) -> Option<BytesN<32>> {
        if is_optimistic {
            if let Ok(r) = Self::load_optimistic_round(env, round_id) {
                if r.status == OptimisticStatus::Finalized {
                    return Some(r.beacon_randomness);
                }
            }
        } else if let Ok(c) = Self::load_challenge(env, round_id) {
            if c.status == ChallengeStatus::Solved {
                return Some(c.beacon_randomness);
            }
        }
        None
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

    fn add_global_steps(env: &Env, delta: u64) -> Result<(), VdfError> {
        let cur: u64 = env
            .storage()
            .instance()
            .get(&DataKey::TotalStepsVerified)
            .unwrap_or(0);
        let next = cur.checked_add(delta).ok_or(VdfError::Overflow)?;
        env.storage()
            .instance()
            .set(&DataKey::TotalStepsVerified, &next);
        Ok(())
    }

    fn add_global_bounties(env: &Env, delta: i128) -> Result<(), VdfError> {
        let cur: i128 = env
            .storage()
            .instance()
            .get(&DataKey::TotalBountiesPaid)
            .unwrap_or(0);
        let next = cur.checked_add(delta).ok_or(VdfError::Overflow)?;
        env.storage()
            .instance()
            .set(&DataKey::TotalBountiesPaid, &next);
        Ok(())
    }

    fn add_global_escrow(env: &Env, delta: i128) -> Result<(), VdfError> {
        let cur: i128 = env
            .storage()
            .instance()
            .get(&DataKey::TotalEscrowUnlocked)
            .unwrap_or(0);
        let next = cur.checked_add(delta).ok_or(VdfError::Overflow)?;
        env.storage()
            .instance()
            .set(&DataKey::TotalEscrowUnlocked, &next);
        Ok(())
    }

    fn inc_fraud_slashes(env: &Env) -> Result<(), VdfError> {
        let cur: u64 = env
            .storage()
            .instance()
            .get(&DataKey::FraudSlashCount)
            .unwrap_or(0);
        let next = cur.checked_add(1).ok_or(VdfError::Overflow)?;
        env.storage()
            .instance()
            .set(&DataKey::FraudSlashCount, &next);
        Ok(())
    }
}
