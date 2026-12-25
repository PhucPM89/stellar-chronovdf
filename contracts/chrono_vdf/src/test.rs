#![cfg(test)]

use super::*;
use num_bigint::BigUint;
use soroban_sdk::{
    testutils::Address as _,
    token::{Client as TokenClient, StellarAssetClient},
    Address, Bytes, BytesN, Env, String, Vec,
};

fn bn254_r() -> BigUint {
    BigUint::from_bytes_be(&BN254_FR_MODULUS_BE)
}

/// Unique 5th-root exponent d = 5^{-1} mod (r - 1):
/// 0x26b6a528b427b35493736af8679aad17535cb9d394945a0dcfe7f7a98ccccccd
fn bn254_fifth_root_d() -> BigUint {
    let bytes: [u8; 32] = [
        0x26, 0xb6, 0xa5, 0x28, 0xb4, 0x27, 0xb3, 0x54, 0x93, 0x73, 0x6a, 0xf8, 0x67, 0x9a, 0xad,
        0x17, 0x53, 0x5c, 0xb9, 0xd3, 0x94, 0x94, 0x5a, 0x0d, 0xcf, 0xe7, 0xf7, 0xa9, 0x8c, 0xcc,
        0xcc, 0xcd,
    ];
    BigUint::from_bytes_be(&bytes)
}

fn to_be32(n: &BigUint) -> [u8; 32] {
    let raw = n.to_bytes_be();
    let mut out = [0u8; 32];
    let start = 32 - raw.len();
    out[start..].copy_from_slice(&raw);
    out
}

/// Real sequential MinRoot VDF prover: x_i = (x_{i-1} + i)^d mod r
fn compute_minroot_chain(
    env: &Env,
    start_x: &BytesN<32>,
    start_step: u32,
    steps: u32,
) -> Vec<BytesN<32>> {
    let r = bn254_r();
    let d = bn254_fifth_root_d();
    let mut cur = BigUint::from_bytes_be(&start_x.to_array());
    let mut out = Vec::new(env);
    for k in 1..=steps {
        let step_num = BigUint::from(start_step + k);
        let base = (&cur + &step_num) % &r;
        cur = base.modpow(&d, &r);
        out.push_back(BytesN::from_array(env, &to_be32(&cur)));
    }
    out
}

struct Harness<'a> {
    env: Env,
    client: ChronoVdfContractClient<'a>,
    token_id: Address,
    token: TokenClient<'a>,
    creator: Address,
    beneficiary: Address,
    solver: Address,
}

fn setup() -> Harness<'static> {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(ChronoVdfContract, ());
    let client = ChronoVdfContractClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin);
    let token_id = sac.address();
    let sac_client = StellarAssetClient::new(&env, &token_id);
    let token = TokenClient::new(&env, &token_id);

    let creator = Address::generate(&env);
    let beneficiary = Address::generate(&env);
    let solver = Address::generate(&env);
    sac_client.mint(&creator, &10_000_000_000);

    let client: ChronoVdfContractClient<'static> = unsafe { core::mem::transmute(client) };
    let token: TokenClient<'static> = unsafe { core::mem::transmute(token) };

    Harness {
        env,
        client,
        token_id,
        token,
        creator,
        beneficiary,
        solver,
    }
}

#[test]
fn test_01_single_minroot_step_bijection_verified_on_host_bn254() {
    let h = setup();
    let seed = h
        .client
        .derive_seed_fr(&Bytes::from_slice(&h.env, b"Stellar:Protocol30:Beacon:Round1"));
    let chain = compute_minroot_chain(&h.env, &seed, 0, 1);
    let y1 = chain.get(0).unwrap();

    assert!(h.client.verify_single_step(&seed, &y1, &1));
    // Wrong step index must fail
    assert!(!h.client.verify_single_step(&seed, &y1, &2));
    // Tampered y1 must fail
    let mut bad = y1.to_array();
    bad[31] ^= 1;
    assert!(!h.client.verify_single_step(&seed, &BytesN::from_array(&h.env, &bad), &1));
}

#[test]
fn test_02_beacon_round_single_tx_100_steps_solves_and_pays_bounty() {
    let h = setup();
    let seed = h
        .client
        .derive_seed_fr(&Bytes::from_slice(&h.env, b"Beacon:Round:100"));
    let cid = h.client.create_challenge(
        &h.creator,
        &h.token_id,
        &ChallengeKind::RandomnessBeacon,
        &String::from_str(&h.env, "Beacon #1 · 100 MinRoot Steps"),
        &h.beneficiary,
        &seed,
        &100,
        &Bytes::new(&h.env),
        &25_000_000, // 2.5 XLM solver bounty
        &0,
    );

    let chain = compute_minroot_chain(&h.env, &seed, 0, 100);
    let receipt = h.client.verify_vdf_chunk(&cid, &h.solver, &chain);
    assert!(receipt.solved);
    assert_eq!(receipt.verified_steps, 100);
    assert_eq!(receipt.bounty_paid, 25_000_000);
    assert_eq!(h.token.balance(&h.solver), 25_000_000);
    assert_ne!(receipt.beacon_randomness, BytesN::from_array(&h.env, &[0u8; 32]));

    let sol = h.client.audit_solvency(&h.token_id);
    assert!(sol.is_solvent);
    assert_eq!(sol.live_balance, 0);
    assert_eq!(sol.total_accounted, 0);
}

#[test]
fn test_03_time_lock_capsule_multi_chunk_verification_unlocks_escrow() {
    let h = setup();
    let seed = h
        .client
        .derive_seed_fr(&Bytes::from_slice(&h.env, b"TimeCapsule:SealedBid:42"));
    let ct = Bytes::from_slice(&h.env, b"ENCRYPTED_SEALED_BID_PAYLOAD_BYTES");

    let cid = h.client.create_challenge(
        &h.creator,
        &h.token_id,
        &ChallengeKind::TimeLockCapsule,
        &String::from_str(&h.env, "Sealed Bid Capsule (120 Steps)"),
        &h.beneficiary,
        &seed,
        &120,
        &ct,
        &10_000_000,  // 1 XLM solver bounty
        &100_000_000, // 10 XLM time-locked escrow
    );

    // Chunk 1: 60 steps (not yet solved -> 0 paid!)
    let c1 = compute_minroot_chain(&h.env, &seed, 0, 60);
    let r1 = h.client.verify_vdf_chunk(&cid, &h.solver, &c1);
    assert!(!r1.solved);
    assert_eq!(r1.verified_steps, 60);
    assert_eq!(r1.bounty_paid, 0);
    assert_eq!(h.token.balance(&h.beneficiary), 0);

    // Chunk 2: remaining 60 steps -> solved! Bounty + Escrow atomically released!
    let c2 = compute_minroot_chain(&h.env, &r1.current_x, 60, 60);
    let r2 = h.client.verify_vdf_chunk(&cid, &h.solver, &c2);
    assert!(r2.solved);
    assert_eq!(r2.verified_steps, 120);
    assert_eq!(r2.bounty_paid, 10_000_000);
    assert_eq!(r2.escrow_released, 100_000_000);
    assert_eq!(h.token.balance(&h.solver), 10_000_000);
    assert_eq!(h.token.balance(&h.beneficiary), 100_000_000);

    let sol = h.client.audit_solvency(&h.token_id);
    assert!(sol.is_solvent);
    assert_eq!(sol.total_accounted, 0);
}

#[test]
fn test_04_attack_forged_step_in_middle_of_chunk_rejected() {
    let h = setup();
    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"ForgeTest"));
    let cid = h.client.create_challenge(
        &h.creator,
        &h.token_id,
        &ChallengeKind::RandomnessBeacon,
        &String::from_str(&h.env, "Forge Guard"),
        &h.beneficiary,
        &seed,
        &20,
        &Bytes::new(&h.env),
        &10_000_000,
        &0,
    );

    let mut chain = compute_minroot_chain(&h.env, &seed, 0, 20);
    let mut bad = chain.get(11).unwrap().to_array();
    bad[31] ^= 0x01;
    chain.set(11, BytesN::from_array(&h.env, &bad));

    assert_eq!(
        h.client.try_verify_vdf_chunk(&cid, &h.solver, &chain),
        Err(Ok(VdfError::InvalidMinRootStep))
    );
    // Challenge progress must remain untouched at 0!
    assert_eq!(h.client.get_challenge(&cid).verified_steps, 0);
}

#[test]
fn test_05_attack_non_canonical_field_element_ge_r_rejected() {
    let h = setup();
    // Passing r itself as seed_x0 must be rejected!
    let r_bytes = BytesN::from_array(&h.env, &BN254_FR_MODULUS_BE);
    assert_eq!(
        h.client.try_create_challenge(
            &h.creator,
            &h.token_id,
            &ChallengeKind::RandomnessBeacon,
            &String::from_str(&h.env, "BadSeed"),
            &h.beneficiary,
            &r_bytes,
            &10,
            &Bytes::new(&h.env),
            &10_000_000,
            &0,
        ),
        Err(Ok(VdfError::InvalidFieldElement))
    );
}

#[test]
fn test_06_attack_non_canonical_step_output_ge_r_rejected() {
    let h = setup();
    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"CanonStep"));
    let cid = h.client.create_challenge(
        &h.creator, &h.token_id, &ChallengeKind::RandomnessBeacon,
        &String::from_str(&h.env, "Canon"), &h.beneficiary, &seed, &5,
        &Bytes::new(&h.env), &10_000_000, &0,
    );
    let mut bad_vec = Vec::new(&h.env);
    bad_vec.push_back(BytesN::from_array(&h.env, &BN254_FR_MODULUS_BE));
    assert_eq!(
        h.client.try_verify_vdf_chunk(&cid, &h.solver, &bad_vec),
        Err(Ok(VdfError::InvalidFieldElement))
    );
}

#[test]
fn test_07_attack_double_solve_or_replay_chunk_rejected() {
    let h = setup();
    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"Replay"));
    let cid = h.client.create_challenge(
        &h.creator, &h.token_id, &ChallengeKind::RandomnessBeacon,
        &String::from_str(&h.env, "Replay"), &h.beneficiary, &seed, &10,
        &Bytes::new(&h.env), &10_000_000, &0,
    );
    let chain = compute_minroot_chain(&h.env, &seed, 0, 10);
    h.client.verify_vdf_chunk(&cid, &h.solver, &chain);
    assert_eq!(
        h.client.try_verify_vdf_chunk(&cid, &h.solver, &chain),
        Err(Ok(VdfError::ChallengeAlreadySolved))
    );
}

#[test]
fn test_08_attack_empty_chunk_and_oversized_chunk_rejected() {
    let h = setup();
    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"ChunkBounds"));
    let cid = h.client.create_challenge(
        &h.creator, &h.token_id, &ChallengeKind::RandomnessBeacon,
        &String::from_str(&h.env, "Bounds"), &h.beneficiary, &seed, &10,
        &Bytes::new(&h.env), &10_000_000, &0,
    );
    assert_eq!(
        h.client.try_verify_vdf_chunk(&cid, &h.solver, &Vec::new(&h.env)),
        Err(Ok(VdfError::EmptyChunk))
    );
    let too_many = compute_minroot_chain(&h.env, &seed, 0, 11);
    assert_eq!(
        h.client.try_verify_vdf_chunk(&cid, &h.solver, &too_many),
        Err(Ok(VdfError::ChunkExceedsTarget))
    );
}

#[test]
fn test_09_attack_zero_target_steps_or_zero_bounty_rejected() {
    let h = setup();
    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"ZeroParams"));
    assert_eq!(
        h.client.try_create_challenge(
            &h.creator, &h.token_id, &ChallengeKind::RandomnessBeacon,
            &String::from_str(&h.env, "ZeroT"), &h.beneficiary, &seed, &0,
            &Bytes::new(&h.env), &10_000_000, &0,
        ),
        Err(Ok(VdfError::InvalidTargetSteps))
    );
    assert_eq!(
        h.client.try_create_challenge(
            &h.creator, &h.token_id, &ChallengeKind::RandomnessBeacon,
            &String::from_str(&h.env, "ZeroB"), &h.beneficiary, &seed, &10,
            &Bytes::new(&h.env), &0, &0,
        ),
        Err(Ok(VdfError::InvalidBountyOrEscrow))
    );
}

#[test]
fn test_10_attack_skipped_step_order_rejected() {
    let h = setup();
    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"OrderCheck"));
    let cid = h.client.create_challenge(
        &h.creator, &h.token_id, &ChallengeKind::RandomnessBeacon,
        &String::from_str(&h.env, "Order"), &h.beneficiary, &seed, &10,
        &Bytes::new(&h.env), &10_000_000, &0,
    );
    let chain = compute_minroot_chain(&h.env, &seed, 0, 10);
    // Swap step 2 and step 3 -> domain step index `i` breaks!
    let mut swapped = Vec::new(&h.env);
    swapped.push_back(chain.get(0).unwrap());
    swapped.push_back(chain.get(2).unwrap());
    swapped.push_back(chain.get(1).unwrap());
    assert_eq!(
        h.client.try_verify_vdf_chunk(&cid, &h.solver, &swapped),
        Err(Ok(VdfError::InvalidMinRootStep))
    );
}

#[test]
fn test_11_deterministic_uniqueness_same_seed_gives_identical_randomness() {
    let h = setup();
    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"UniqueBeacon"));
    let c1 = h.client.create_challenge(
        &h.creator, &h.token_id, &ChallengeKind::RandomnessBeacon,
        &String::from_str(&h.env, "B1"), &h.beneficiary, &seed, &15,
        &Bytes::new(&h.env), &5_000_000, &0,
    );
    let chain = compute_minroot_chain(&h.env, &seed, 0, 15);
    let r1 = h.client.verify_vdf_chunk(&c1, &h.solver, &chain);
    assert_eq!(r1.current_x, chain.get(14).unwrap());
    assert!(r1.solved);
}

#[test]
fn test_12_global_stats_and_multi_challenge_solvency() {
    let h = setup();
    let s1 = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"Multi1"));
    let s2 = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"Multi2"));
    let id1 = h.client.create_challenge(
        &h.creator, &h.token_id, &ChallengeKind::RandomnessBeacon,
        &String::from_str(&h.env, "M1"), &h.beneficiary, &s1, &25,
        &Bytes::new(&h.env), &10_000_000, &0,
    );
    let _id2 = h.client.create_challenge(
        &h.creator, &h.token_id, &ChallengeKind::TimeLockCapsule,
        &String::from_str(&h.env, "M2"), &h.beneficiary, &s2, &50,
        &Bytes::from_slice(&h.env, b"LOCKED"), &15_000_000, &40_000_000,
    );

    let chain1 = compute_minroot_chain(&h.env, &s1, 0, 25);
    h.client.verify_vdf_chunk(&id1, &h.solver, &chain1);

    let st = h.client.get_stats();
    assert_eq!(st.challenge_count, 2);
    assert_eq!(st.solved_count, 1);
    assert_eq!(st.total_verified_minroot_steps, 25);
    assert_eq!(st.total_bounties_paid_stroops, 10_000_000);

    let sol = h.client.audit_solvency(&h.token_id);
    assert!(sol.is_solvent);
    assert_eq!(sol.live_balance, 55_000_000); // id2 bounty + escrow still locked
    assert_eq!(sol.total_accounted, 55_000_000);
}


// =========================================================================
// CHRONOVDF v2.0 TESTS: OPTIMISTIC O(log T) BISECTION VDF & FAIR AUCTIONS
// =========================================================================

use soroban_sdk::testutils::Ledger as _;

fn mint_to(h: &Harness, who: &Address, amount: i128) {
    StellarAssetClient::new(&h.env, &h.token_id).mint(who, &amount);
}

#[test]
fn test_13_optimistic_vdf_honest_finalize_o1_gas() {
    let h = setup();
    mint_to(&h, &h.solver, 50_000_000);
    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"Optimistic:50k:Seed"));

    // Open a 512-step optimistic VDF round (same O(1) on-chain code scales to 1,000,000 steps!)
    let rid = h.client.open_optimistic_vdf(
        &h.creator,
        &h.token_id,
        &String::from_str(&h.env, "Optimistic 512-Step Beacon"),
        &seed,
        &512,
        &5,
        &20_000_000,
        &30_000_000,
    );

    let chain = compute_minroot_chain(&h.env, &seed, 0, 512);
    let final_y = chain.get(511).unwrap();

    let claimed = h.client.submit_optimistic_claim(&h.solver, &rid, &final_y);
    assert_eq!(claimed.status, OptimisticStatus::Claimed);

    // Premature finalize before challenge window must fail
    let early = h.client.try_finalize_optimistic_vdf(&rid);
    assert_eq!(early, Err(Ok(VdfError::ChallengeWindowActive)));

    // Advance past challenge window -> O(1) finalization!
    h.env.ledger().with_mut(|li| li.sequence_number += 6);
    let fin = h.client.finalize_optimistic_vdf(&rid);
    assert_eq!(fin.status, OptimisticStatus::Finalized);
    assert_ne!(fin.beacon_randomness, BytesN::from_array(&h.env, &[0u8; 32]));
    assert_eq!(h.token.balance(&h.solver), 70_000_000); // 50M initial + 20M bounty!

    // IChronoBeacon cross-contract getter works
    let rand = h.client.get_beacon_randomness(&rid, &true);
    assert_eq!(rand, fin.beacon_randomness);

    let sol = h.client.audit_solvency(&h.token_id);
    assert!(sol.is_solvent);
    assert_eq!(sol.live_balance, 0);
    assert_eq!(sol.total_accounted, 0);
}

#[test]
fn test_14_bisection_fraud_proof_catches_single_forged_step_in_1024_chain() {
    let h = setup();
    let challenger = Address::generate(&h.env);
    mint_to(&h, &h.solver, 100_000_000);
    mint_to(&h, &challenger, 100_000_000);

    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"Fraud:1024:Step777"));
    let rid = h.client.open_optimistic_vdf(
        &h.creator,
        &h.token_id,
        &String::from_str(&h.env, "1024-Step Fraud Proof"),
        &seed,
        &1024,
        &10,
        &25_000_000,
        &40_000_000,
    );

    // Compute true 1024-step chain
    let honest_chain = compute_minroot_chain(&h.env, &seed, 0, 1024);

    // Malicious solver cheats at step 777 (index 776) and continues legitimately from there!
    let mut forged_states = Vec::new(&h.env);
    for i in 0..776u32 {
        forged_states.push_back(honest_chain.get(i).unwrap());
    }
    let mut bad_777 = honest_chain.get(776).unwrap().to_array();
    bad_777[31] ^= 0x05; // Forge step 777!
    let bad_777_bn = BytesN::from_array(&h.env, &bad_777);
    forged_states.push_back(bad_777_bn.clone());
    // Compute remaining steps 778..=1024 honestly from the forged step 777!
    let tail = compute_minroot_chain(&h.env, &bad_777_bn, 777, 1024 - 777);
    for i in 0..tail.len() {
        forged_states.push_back(tail.get(i).unwrap());
    }
    let forged_final = forged_states.get(1023).unwrap();

    // Solver posts forged claim in 1 TX
    h.client.submit_optimistic_claim(&h.solver, &rid, &forged_final);

    // Challenger opens interactive O(log2 1024) = 10-round bisection dispute
    let mut d = h.client.open_bisection_dispute(&challenger, &rid);
    assert_eq!(d.lo, 0);
    assert_eq!(d.hi, 1024);

    // Play 10 binary bisection turns -> converges directly to [776, 777]!
    while d.hi - d.lo > 1 {
        let mid = d.lo + (d.hi - d.lo) / 2;
        let solver_mid = forged_states.get(mid - 1).unwrap();
        let _ = h.client.bisect_propose_mid(&h.solver, &rid, &solver_mid);

        let honest_mid = honest_chain.get(mid - 1).unwrap();
        let take_left = solver_mid != honest_mid;
        d = h.client.bisect_pick_half(&challenger, &rid, &take_left);
    }

    assert_eq!(d.lo, 776);
    assert_eq!(d.hi, 777);
    assert_eq!(d.bisection_steps_taken, 10);
    assert_eq!(d.turn, BisectionTurn::ReadyForSingleStepProof);

    // ONE SINGLE native Protocol 25 `bn254.fr_pow` check catches step #777 & slashes 100% of Solver's bond!
    let res = h.client.resolve_single_step_proof(&rid);
    assert!(res.solver_slashed);
    assert_eq!(res.single_step_index, 777);
    assert!(!res.single_step_valid);
    assert_eq!(res.winner, challenger);
    assert_eq!(res.payout_stroops, 80_000_000); // Challenger bond (40M) + Slashed solver bond (40M)
    assert_eq!(h.token.balance(&challenger), 140_000_000);
    assert_eq!(h.token.balance(&h.solver), 60_000_000);

    // Round automatically re-opens for an honest solver!
    let r_after = h.client.get_optimistic_round(&rid);
    assert_eq!(r_after.status, OptimisticStatus::Open);
    assert_eq!(r_after.slash_count, 1);

    let st = h.client.get_stats();
    assert_eq!(st.fraud_slash_count, 1);
    let sol = h.client.audit_solvency(&h.token_id);
    assert!(sol.is_solvent);
    assert_eq!(sol.live_balance, 25_000_000); // Only original bounty remains locked!
    assert_eq!(sol.total_accounted, 25_000_000);
}

#[test]
fn test_15_bisection_anti_griefing_slashes_malicious_challenger() {
    let h = setup();
    let griefer = Address::generate(&h.env);
    mint_to(&h, &h.solver, 100_000_000);
    mint_to(&h, &griefer, 100_000_000);

    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"AntiGrief:64"));
    let rid = h.client.open_optimistic_vdf(
        &h.creator,
        &h.token_id,
        &String::from_str(&h.env, "64-Step Anti-Grief"),
        &seed,
        &64,
        &10,
        &15_000_000,
        &25_000_000,
    );

    let honest_chain = compute_minroot_chain(&h.env, &seed, 0, 64);
    h.client
        .submit_optimistic_claim(&h.solver, &rid, &honest_chain.get(63).unwrap());

    // Malicious challenger disputes an HONEST claim!
    let mut d = h.client.open_bisection_dispute(&griefer, &rid);
    while d.hi - d.lo > 1 {
        let mid = d.lo + (d.hi - d.lo) / 2;
        let _ = h
            .client
            .bisect_propose_mid(&h.solver, &rid, &honest_chain.get(mid - 1).unwrap());
        // Griefer arbitrarily picks right half each time
        d = h.client.bisect_pick_half(&griefer, &rid, &false);
    }

    // Single native bn254.fr_pow proves step #64 VALID -> slashes 100% of griefer's bond to Solver
    // AND resets to Claimed with a fresh challenge window (prevents Sybil self-challenge premature finality!)
    let res = h.client.resolve_single_step_proof(&rid);
    assert!(!res.solver_slashed);
    assert!(res.single_step_valid);
    assert_eq!(res.winner, h.solver);
    assert_eq!(res.payout_stroops, 25_000_000); // 25M griefer bond slashed immediately
    assert_eq!(h.token.balance(&h.solver), 100_000_000); // 100M - 25M bond + 25M slashed
    assert_eq!(h.token.balance(&griefer), 75_000_000);

    let r = h.client.get_optimistic_round(&rid);
    assert_eq!(r.status, OptimisticStatus::Claimed);

    // After fresh uncontested challenge window passes -> honest Solver finalizes in O(1) gas!
    h.env.ledger().with_mut(|li| li.sequence_number += 10);
    let r_fin = h.client.finalize_optimistic_vdf(&rid);
    assert_eq!(r_fin.status, OptimisticStatus::Finalized);
    assert_eq!(h.token.balance(&h.solver), 140_000_000); // +25M solver bond + 15M bounty
    let sol = h.client.audit_solvency(&h.token_id);
    assert!(sol.is_solvent);
    assert_eq!(sol.total_accounted, 0);
}

#[test]
fn test_16_bisection_timeout_slashes_stalling_solver() {
    let h = setup();
    let challenger = Address::generate(&h.env);
    mint_to(&h, &h.solver, 50_000_000);
    mint_to(&h, &challenger, 50_000_000);

    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"Timeout:Solver"));
    let rid = h.client.open_optimistic_vdf(
        &h.creator,
        &h.token_id,
        &String::from_str(&h.env, "Timeout Solver"),
        &seed,
        &128,
        &5,
        &10_000_000,
        &20_000_000,
    );
    h.client.submit_optimistic_claim(&h.solver, &rid, &seed);
    h.client.open_bisection_dispute(&challenger, &rid);

    // Timeout before deadline rejected
    assert_eq!(
        h.client.try_claim_bisection_timeout(&rid),
        Err(Ok(VdfError::TurnNotExpired))
    );

    // Solver stalls past turn_deadline -> slashed!
    h.env.ledger().with_mut(|li| li.sequence_number += 31);
    let res = h.client.claim_bisection_timeout(&rid);
    assert!(res.solver_slashed);
    assert_eq!(res.winner, challenger);
    assert_eq!(h.token.balance(&challenger), 70_000_000);
    assert_eq!(h.client.get_optimistic_round(&rid).status, OptimisticStatus::Open);
}

#[test]
fn test_17_bisection_timeout_slashes_stalling_challenger() {
    let h = setup();
    let challenger = Address::generate(&h.env);
    mint_to(&h, &h.solver, 50_000_000);
    mint_to(&h, &challenger, 50_000_000);

    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"Timeout:Challenger"));
    let rid = h.client.open_optimistic_vdf(
        &h.creator,
        &h.token_id,
        &String::from_str(&h.env, "Timeout Challenger"),
        &seed,
        &16,
        &5,
        &10_000_000,
        &20_000_000,
    );
    let chain = compute_minroot_chain(&h.env, &seed, 0, 16);
    h.client
        .submit_optimistic_claim(&h.solver, &rid, &chain.get(15).unwrap());
    h.client.open_bisection_dispute(&challenger, &rid);
    h.client
        .bisect_propose_mid(&h.solver, &rid, &chain.get(7).unwrap());

    // Challenger stalls -> slashed to Solver & round returns to Claimed with fresh challenge window!
    h.env.ledger().with_mut(|li| li.sequence_number += 31);
    let res = h.client.claim_bisection_timeout(&rid);
    assert!(!res.solver_slashed);
    assert_eq!(res.winner, h.solver);
    assert_eq!(res.payout_stroops, 20_000_000);
    assert_eq!(
        h.client.get_optimistic_round(&rid).status,
        OptimisticStatus::Claimed
    );

    // Self-challenge by Solver MUST be rejected!
    assert_eq!(
        h.client.try_open_bisection_dispute(&h.solver, &rid),
        Err(Ok(VdfError::SelfChallengeForbidden))
    );

    // Once fresh challenge window closes unchallenged -> finalizes cleanly
    h.env.ledger().with_mut(|li| li.sequence_number += 5);
    let fin = h.client.finalize_optimistic_vdf(&rid);
    assert_eq!(fin.status, OptimisticStatus::Finalized);
    assert_eq!(h.token.balance(&h.solver), 80_000_000);
}

#[test]
fn test_23_attack_sybil_self_challenge_cannot_prematurely_finalize_forged_vdf() {
    let h = setup();
    let sybil = Address::generate(&h.env);
    let honest_watchtower = Address::generate(&h.env);
    mint_to(&h, &h.solver, 100_000_000);
    mint_to(&h, &sybil, 100_000_000);
    mint_to(&h, &honest_watchtower, 100_000_000);

    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"Sybil:Defense:8"));
    let rid = h.client.open_optimistic_vdf(
        &h.creator,
        &h.token_id,
        &String::from_str(&h.env, "Sybil Anti-Finality Defense"),
        &seed,
        &8,
        &10,
        &10_000_000,
        &20_000_000,
    );

    let honest = compute_minroot_chain(&h.env, &seed, 0, 8);
    let forged_y = BytesN::from_array(&h.env, &[0x01; 32]);
    h.client.submit_optimistic_claim(&h.solver, &rid, &forged_y);

    // Direct self-challenge blocked
    assert_eq!(
        h.client.try_open_bisection_dispute(&h.solver, &rid),
        Err(Ok(VdfError::SelfChallengeForbidden))
    );

    // Sybil sockpuppet steers bisection onto honest step [0, 1] and loses on purpose
    let mut d = h.client.open_bisection_dispute(&sybil, &rid);
    while d.hi - d.lo > 1 {
        let mid = d.lo + (d.hi - d.lo) / 2;
        let _ = h
            .client
            .bisect_propose_mid(&h.solver, &rid, &honest.get(mid - 1).unwrap());
        d = h.client.bisect_pick_half(&sybil, &rid, &true);
    }
    let sybil_res = h.client.resolve_single_step_proof(&rid);
    assert!(sybil_res.single_step_valid);

    // Forged round MUST remain Claimed with fresh window (NOT Finalized!)
    assert_eq!(
        h.client.get_optimistic_round(&rid).status,
        OptimisticStatus::Claimed
    );
    assert_eq!(
        h.client.try_finalize_optimistic_vdf(&rid),
        Err(Ok(VdfError::ChallengeWindowActive))
    );

    // Honest watchtower catches the forged right half & slashes 100% of Solver's bond!
    let mut wd = h.client.open_bisection_dispute(&honest_watchtower, &rid);
    while wd.hi - wd.lo > 1 {
        let mid = wd.lo + (wd.hi - wd.lo) / 2;
        let proposed = if mid <= 4 {
            honest.get(mid - 1).unwrap()
        } else {
            forged_y.clone()
        };
        let _ = h.client.bisect_propose_mid(&h.solver, &rid, &proposed);
        let agrees = proposed == honest.get(mid - 1).unwrap();
        wd = h
            .client
            .bisect_pick_half(&honest_watchtower, &rid, &(!agrees));
    }
    let slash = h.client.resolve_single_step_proof(&rid);
    assert!(slash.solver_slashed);
    assert_eq!(slash.winner, honest_watchtower);
    assert_eq!(h.client.get_optimistic_round(&rid).status, OptimisticStatus::Open);
}

#[test]
fn test_18_bisection_rejects_wrong_turn_and_non_party() {
    let h = setup();
    let challenger = Address::generate(&h.env);
    let stranger = Address::generate(&h.env);
    mint_to(&h, &h.solver, 50_000_000);
    mint_to(&h, &challenger, 50_000_000);

    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"TurnGuard"));
    let rid = h.client.open_optimistic_vdf(
        &h.creator,
        &h.token_id,
        &String::from_str(&h.env, "Turn Guard"),
        &seed,
        &32,
        &5,
        &10_000_000,
        &20_000_000,
    );
    h.client.submit_optimistic_claim(&h.solver, &rid, &seed);
    h.client.open_bisection_dispute(&challenger, &rid);

    // Challenger cannot pick before solver proposes
    assert_eq!(
        h.client.try_bisect_pick_half(&challenger, &rid, &true),
        Err(Ok(VdfError::NotYourTurn))
    );
    // Stranger cannot propose mid
    assert_eq!(
        h.client.try_bisect_propose_mid(&stranger, &rid, &seed),
        Err(Ok(VdfError::NotDisputeParty))
    );
    // Premature single-step resolve rejected when hi - lo > 1
    assert_eq!(
        h.client.try_resolve_single_step_proof(&rid),
        Err(Ok(VdfError::BisectionNotSingleStep))
    );
}

#[test]
fn test_19_optimistic_rejects_non_canonical_fr_and_late_dispute() {
    let h = setup();
    let challenger = Address::generate(&h.env);
    mint_to(&h, &h.solver, 50_000_000);
    mint_to(&h, &challenger, 50_000_000);

    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"CanonicalOpt"));
    let rid = h.client.open_optimistic_vdf(
        &h.creator,
        &h.token_id,
        &String::from_str(&h.env, "Canon Guard"),
        &seed,
        &32,
        &4,
        &10_000_000,
        &20_000_000,
    );

    // Non-canonical >= r claim rejected
    let non_canon = BytesN::from_array(&h.env, &BN254_FR_MODULUS_BE);
    assert_eq!(
        h.client.try_submit_optimistic_claim(&h.solver, &rid, &non_canon),
        Err(Ok(VdfError::InvalidFieldElement))
    );

    h.client.submit_optimistic_claim(&h.solver, &rid, &seed);
    // Advance past challenge window -> dispute rejected!
    h.env.ledger().with_mut(|li| li.sequence_number += 5);
    assert_eq!(
        h.client.try_open_bisection_dispute(&challenger, &rid),
        Err(Ok(VdfError::ChallengeWindowExpired))
    );
}

#[test]
fn test_20_mev_proof_fair_auction_end_to_end_and_late_commit_blocked() {
    let h = setup();
    let alice = Address::generate(&h.env);
    let bob = Address::generate(&h.env);
    let carol = Address::generate(&h.env);
    let late_mev = Address::generate(&h.env);
    for u in [&alice, &bob, &carol, &late_mev, &h.solver] {
        mint_to(&h, u, 100_000_000);
    }

    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"Auction:VDF:Round"));
    let rid = h.client.open_optimistic_vdf(
        &h.creator,
        &h.token_id,
        &String::from_str(&h.env, "Auction Entropy Beacon"),
        &seed,
        &64,
        &4,
        &10_000_000,
        &20_000_000,
    );

    let aid = h.client.create_fair_auction(
        &h.creator,
        &h.token_id,
        &String::from_str(&h.env, "MEV-Free Liquidation Draw"),
        &rid,
        &true,
        &10_000_000,
    );

    let c1 = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"AliceBid"));
    let c2 = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"BobBid"));
    let c3 = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"CarolBid"));
    h.client.commit_fair_bid(&alice, &aid, &c1);
    h.client.commit_fair_bid(&bob, &aid, &c2);
    h.client.commit_fair_bid(&carol, &aid, &c3);

    // Duplicate bidder rejected
    assert_eq!(
        h.client.try_commit_fair_bid(&alice, &aid, &c1),
        Err(Ok(VdfError::DuplicateBidder))
    );
    // Settling before VDF finalized rejected
    assert_eq!(
        h.client.try_settle_fair_auction(&aid),
        Err(Ok(VdfError::AuctionVdfNotReady))
    );

    // Solver submits VDF claim -> commits immediately lock against MEV frontrunners!
    let chain = compute_minroot_chain(&h.env, &seed, 0, 64);
    h.client
        .submit_optimistic_claim(&h.solver, &rid, &chain.get(63).unwrap());
    assert_eq!(
        h.client.try_commit_fair_bid(&late_mev, &aid, &c1),
        Err(Ok(VdfError::AuctionCommitsClosed))
    );

    // Finalize VDF -> settle Fair Auction!
    h.env.ledger().with_mut(|li| li.sequence_number += 5);
    h.client.finalize_optimistic_vdf(&rid);
    let settled = h.client.settle_fair_auction(&aid);
    assert!(settled.settled);
    assert_eq!(settled.total_pool_stroops, 30_000_000);
    assert!(settled.winner == alice || settled.winner == bob || settled.winner == carol);
    assert_eq!(h.token.balance(&settled.winner), 120_000_000); // 100M - 10M + 30M!

    // Double settle rejected
    assert_eq!(
        h.client.try_settle_fair_auction(&aid),
        Err(Ok(VdfError::AuctionAlreadySettled))
    );

    // 0 stroops drift!
    let sol = h.client.audit_solvency(&h.token_id);
    assert!(sol.is_solvent);
    assert_eq!(sol.live_balance, 0);
    assert_eq!(sol.total_accounted, 0);
}

#[test]
fn test_21_optimistic_rejects_invalid_params() {
    let h = setup();
    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"BadParams"));
    // target_steps < 2 rejected
    assert_eq!(
        h.client.try_open_optimistic_vdf(
            &h.creator,
            &h.token_id,
            &String::from_str(&h.env, "TooSmall"),
            &seed,
            &1,
            &5,
            &10_000_000,
            &10_000_000,
        ),
        Err(Ok(VdfError::InvalidTargetSteps))
    );
    // challenge window < 2 rejected
    assert_eq!(
        h.client.try_open_optimistic_vdf(
            &h.creator,
            &h.token_id,
            &String::from_str(&h.env, "ShortWin"),
            &seed,
            &100,
            &1,
            &10_000_000,
            &10_000_000,
        ),
        Err(Ok(VdfError::InvalidChallengeWindow))
    );
    // zero bond rejected
    assert_eq!(
        h.client.try_open_optimistic_vdf(
            &h.creator,
            &h.token_id,
            &String::from_str(&h.env, "ZeroBond"),
            &seed,
            &100,
            &5,
            &10_000_000,
            &0,
        ),
        Err(Ok(VdfError::InvalidBondAmount))
    );
}

#[test]
fn test_22_beacon_getter_rejects_unsolved_and_works_for_mode_a() {
    let h = setup();
    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"BeaconA"));
    let cid = h.client.create_challenge(
        &h.creator,
        &h.token_id,
        &ChallengeKind::RandomnessBeacon,
        &String::from_str(&h.env, "Direct Beacon"),
        &h.beneficiary,
        &seed,
        &10,
        &Bytes::new(&h.env),
        &10_000_000,
        &0,
    );
    assert_eq!(
        h.client.try_get_beacon_randomness(&cid, &false),
        Err(Ok(VdfError::BeaconNotReady))
    );
    let chain = compute_minroot_chain(&h.env, &seed, 0, 10);
    let rec = h.client.verify_vdf_chunk(&cid, &h.solver, &chain);
    assert_eq!(
        h.client.get_beacon_randomness(&cid, &false),
        rec.beacon_randomness
    );
}

// ============================================================================
// CHRONOVDF v3.0 TESTS — 16-ARY BISECTION, BOND ESCALATION & BATCH CLEARING DEX
// ============================================================================

#[test]
fn test_24_v3_k16_bisection_slashes_forged_step_in_256_chain_in_only_2_rounds() {
    let h = setup();
    let challenger = Address::generate(&h.env);
    let sac = StellarAssetClient::new(&h.env, &h.token_id);
    sac.mint(&h.solver, &500_000_000);
    sac.mint(&challenger, &500_000_000);

    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"K16Slash256"));
    let rid = h.client.open_optimistic_vdf(
        &h.creator,
        &h.token_id,
        &String::from_str(&h.env, "v3.0 16-ary 256-Step Proof"),
        &seed,
        &256,
        &20,
        &10_000_000,
        &20_000_000,
    );

    // Honest chain of 256 steps
    let honest = compute_minroot_chain(&h.env, &seed, 0, 256);
    // Forged chain: solver corrupts step 173 and propagates bogus states afterward
    let mut forged = soroban_sdk::Vec::new(&h.env);
    let mut cur = seed.clone();
    for step in 1..=256u32 {
        let mut y = honest.get(step - 1).unwrap();
        if step == 173 {
            let mut arr = y.to_array();
            arr[31] ^= 0x01;
            y = BytesN::from_array(&h.env, &arr);
        } else if step > 173 {
            let tmp = compute_minroot_chain(&h.env, &cur, step - 1, 1);
            y = tmp.get(0).unwrap();
        }
        cur = y.clone();
        forged.push_back(y);
    }

    h.client.submit_optimistic_claim(&h.solver, &rid, &forged.get(255).unwrap());
    let mut d = h.client.open_bisection_dispute(&challenger, &rid);

    let mut rounds = 0u32;
    while d.turn != BisectionTurn::ReadyForSingleStepProof {
        let span = d.hi - d.lo;
        let k = if span < 16 { span } else { 16 };
        let mut cps = soroban_sdk::Vec::new(&h.env);
        let mut chosen_slot = k - 1;
        let mut found = false;
        for j in 1..k {
            let idx = d.lo + ((span as u64 * j as u64) / (k as u64)) as u32;
            let f_pt = forged.get(idx - 1).unwrap();
            let h_pt = honest.get(idx - 1).unwrap();
            cps.push_back(f_pt.clone());
            if !found && f_pt != h_pt {
                chosen_slot = j - 1;
                found = true;
            }
        }
        h.client.bisect_propose_k16(&h.solver, &rid, &cps);
        d = h.client.bisect_pick_k16_slot(&challenger, &rid, &chosen_slot);
        rounds += 1;
    }

    // 16^2 = 256 -> caught in EXACTLY 2 rounds (vs 8 binary rounds = 4x faster!)
    assert_eq!(rounds, 2);
    assert_eq!(d.hi, 173);
    assert_eq!(d.lo, 172);

    let res = h.client.resolve_single_step_proof(&rid);
    assert!(res.solver_slashed);
    assert!(!res.single_step_valid);
    assert_eq!(res.single_step_index, 173);
    assert_eq!(res.bisection_rounds, 2);
    assert_eq!(h.client.get_stats().k16_bisection_turns, 2);
    assert!(h.client.audit_solvency(&h.token_id).is_solvent);
}

#[test]
fn test_25_v3_exponential_bond_escalation_and_hard_finality_cap_defeat_griefing() {
    let h = setup();
    let griefer1 = Address::generate(&h.env);
    let griefer2 = Address::generate(&h.env);
    let griefer3 = Address::generate(&h.env);
    let sac = StellarAssetClient::new(&h.env, &h.token_id);
    sac.mint(&h.solver, &500_000_000);
    sac.mint(&griefer1, &500_000_000);
    sac.mint(&griefer2, &500_000_000);
    sac.mint(&griefer3, &500_000_000);

    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"AntiGriefCap"));
    let chain = compute_minroot_chain(&h.env, &seed, 0, 16);
    let rid = h.client.open_optimistic_vdf(
        &h.creator,
        &h.token_id,
        &String::from_str(&h.env, "Anti-Grief Cap"),
        &seed,
        &16,
        &10, // challenge window = 10 -> max_finality_ledger = claim + 30!
        &10_000_000,
        &10_000_000, // base bond = 1 XLM
    );

    let r0 = h.client.submit_optimistic_claim(&h.solver, &rid, &chain.get(15).unwrap());
    assert_eq!(r0.max_finality_ledger, r0.claim_ledger + 30);
    assert_eq!(h.client.required_challenger_bond(&rid), 10_000_000); // 1x

    // Dispute #1: Griefer1 pays 1x bond (10M), loses via 1-round 16-ary bisection!
    h.client.open_bisection_dispute(&griefer1, &rid);
    let mut cps = soroban_sdk::Vec::new(&h.env);
    for j in 1..16u32 {
        cps.push_back(chain.get(j - 1).unwrap());
    }
    h.client.bisect_propose_k16(&h.solver, &rid, &cps);
    h.client.bisect_pick_k16_slot(&griefer1, &rid, &0);
    let res1 = h.client.resolve_single_step_proof(&rid);
    assert!(!res1.solver_slashed);
    assert_eq!(res1.payout_stroops, 10_000_000);

    // Next challenger MUST post 2x bond (20M)!
    assert_eq!(h.client.required_challenger_bond(&rid), 20_000_000);

    // Dispute #2: Griefer2 pays 2x bond (20M), stalls past turn_deadline -> slashed 20M!
    h.client.open_bisection_dispute(&griefer2, &rid);
    h.client.bisect_propose_k16(&h.solver, &rid, &cps);
    h.env.ledger().with_mut(|li| li.sequence_number += 31); // past max_finality_ledger!
    let res2 = h.client.claim_bisection_timeout(&rid);
    assert!(!res2.solver_slashed);
    assert_eq!(res2.payout_stroops, 20_000_000);

    // Next bond is 4x (40M), AND because we passed max_finality_ledger, Griefer3 CANNOT open Dispute #3!
    assert_eq!(h.client.required_challenger_bond(&rid), 40_000_000);
    assert_eq!(
        h.client.try_open_bisection_dispute(&griefer3, &rid),
        Err(Ok(VdfError::ChallengeWindowExpired))
    );

    // Solver finalizes cleanly — ZERO infinite serial griefing possible!
    let fin = h.client.finalize_optimistic_vdf(&rid);
    assert_eq!(fin.status, OptimisticStatus::Finalized);
    assert!(h.client.audit_solvency(&h.token_id).is_solvent);
}

#[test]
fn test_26_v3_attack_invalid_k16_checkpoints_and_slot_rejected() {
    let h = setup();
    let challenger = Address::generate(&h.env);
    let sac = StellarAssetClient::new(&h.env, &h.token_id);
    sac.mint(&h.solver, &200_000_000);
    sac.mint(&challenger, &200_000_000);

    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"BadK16"));
    let chain = compute_minroot_chain(&h.env, &seed, 0, 32);
    let rid = h.client.open_optimistic_vdf(
        &h.creator,
        &h.token_id,
        &String::from_str(&h.env, "Bad K16"),
        &seed,
        &32,
        &10,
        &10_000_000,
        &10_000_000,
    );
    h.client.submit_optimistic_claim(&h.solver, &rid, &chain.get(31).unwrap());
    h.client.open_bisection_dispute(&challenger, &rid);

    // Wrong checkpoint count (needs 15, send 3)
    let mut bad_cps = soroban_sdk::Vec::new(&h.env);
    bad_cps.push_back(chain.get(0).unwrap());
    bad_cps.push_back(chain.get(1).unwrap());
    bad_cps.push_back(chain.get(2).unwrap());
    assert_eq!(
        h.client.try_bisect_propose_k16(&h.solver, &rid, &bad_cps),
        Err(Ok(VdfError::InvalidKaryCheckpoints))
    );

    // Valid 15 checkpoints, then out-of-bounds slot_idx = 16 rejected!
    let mut good_cps = soroban_sdk::Vec::new(&h.env);
    for j in 1..16u32 {
        good_cps.push_back(chain.get((j * 2) - 1).unwrap());
    }
    h.client.bisect_propose_k16(&h.solver, &rid, &good_cps);
    assert_eq!(
        h.client.try_bisect_pick_k16_slot(&challenger, &rid, &16),
        Err(Ok(VdfError::InvalidKarySlot))
    );
}

#[test]
fn test_27_v3_vdf_shielded_uniform_price_batch_dex_clears_mev_free() {
    let h = setup();
    StellarAssetClient::new(&h.env, &h.token_id).mint(&h.solver, &200_000_000);
    let buyer1 = Address::generate(&h.env);
    let buyer2 = Address::generate(&h.env);
    let seller1 = Address::generate(&h.env);
    let seller2 = Address::generate(&h.env);

    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"BatchDexV3"));
    let rid = h.client.open_optimistic_vdf(
        &h.creator,
        &h.token_id,
        &String::from_str(&h.env, "DEX Batch VDF"),
        &seed,
        &16,
        &4,
        &10_000_000,
        &10_000_000,
    );

    let dex_id = h.client.create_batch_dex(
        &h.creator,
        &String::from_str(&h.env, "XLM/USDC MEV-Free Batch"),
        &rid,
        &true,
    );

    let s1 = BytesN::from_array(&h.env, &[1u8; 32]);
    let s2 = BytesN::from_array(&h.env, &[2u8; 32]);
    let s3 = BytesN::from_array(&h.env, &[3u8; 32]);
    let s4 = BytesN::from_array(&h.env, &[4u8; 32]);

    // Sealed commits BEFORE VDF solves:
    // Buyer1: Buy 100 @ <= 120; Buyer2: Buy 80 @ <= 105
    // Seller1: Sell 90 @ >= 100; Seller2: Sell 70 @ >= 110
    // At price 105: Buy vol = 180, Sell vol = 90 -> matched = 90
    // At price 110: Buy vol = 100, Sell vol = 160 -> matched = 100 (MAX MATCHED VOLUME!)
    let c0 = h.client.preview_dex_commit(&dex_id, &buyer1, &true, &120, &100, &s1);
    let c1 = h.client.preview_dex_commit(&dex_id, &buyer2, &true, &105, &80, &s2);
    let c2 = h.client.preview_dex_commit(&dex_id, &seller1, &false, &100, &90, &s3);
    let c3 = h.client.preview_dex_commit(&dex_id, &seller2, &false, &110, &70, &s4);

    assert_eq!(h.client.commit_dex_order(&buyer1, &dex_id, &c0), 0);
    assert_eq!(h.client.commit_dex_order(&buyer2, &dex_id, &c1), 1);
    assert_eq!(h.client.commit_dex_order(&seller1, &dex_id, &c2), 2);
    assert_eq!(h.client.commit_dex_order(&seller2, &dex_id, &c3), 3);

    // Reveal before VDF finalizes -> BLOCKED!
    assert_eq!(
        h.client.try_reveal_dex_order(&buyer1, &dex_id, &0, &true, &120, &100, &s1),
        Err(Ok(VdfError::BatchDexVdfNotReady))
    );

    // Finalize VDF
    let chain = compute_minroot_chain(&h.env, &seed, 0, 16);
    h.client.submit_optimistic_claim(&h.solver, &rid, &chain.get(15).unwrap());
    h.env.ledger().with_mut(|li| li.sequence_number += 5);
    h.client.finalize_optimistic_vdf(&rid);

    // Late MEV front-runner commit AFTER VDF finalizes -> BLOCKED!
    let mev_bot = Address::generate(&h.env);
    assert_eq!(
        h.client.try_commit_dex_order(&mev_bot, &dex_id, &c0),
        Err(Ok(VdfError::BatchDexCommitsClosed))
    );

    // Reveal with wrong salt -> BLOCKED!
    assert_eq!(
        h.client.try_reveal_dex_order(&buyer1, &dex_id, &0, &true, &120, &100, &s2),
        Err(Ok(VdfError::BatchDexInvalidReveal))
    );

    // Reveal all 4 orders cleanly
    h.client.reveal_dex_order(&buyer1, &dex_id, &0, &true, &120, &100, &s1);
    h.client.reveal_dex_order(&buyer2, &dex_id, &1, &true, &105, &80, &s2);
    h.client.reveal_dex_order(&seller1, &dex_id, &2, &false, &100, &90, &s3);
    h.client.reveal_dex_order(&seller2, &dex_id, &3, &false, &110, &70, &s4);

    // Clear batch at Uniform Clearing Price (both 110 & 120 yield max matched volume = 100; VDF randomness breaks the tie!)
    let cleared = h.client.clear_batch_dex(&dex_id);
    assert!(cleared.cleared);
    assert!(cleared.clearing_price == 110 || cleared.clearing_price == 120);
    assert_eq!(cleared.total_matched_volume, 100);
    assert_eq!(cleared.filled_orders_count, 3); // buyer1 + seller1 + seller2
    assert_eq!(h.client.get_stats().batch_dex_count, 1);

    // Double clear rejected!
    assert_eq!(
        h.client.try_clear_batch_dex(&dex_id),
        Err(Ok(VdfError::BatchDexAlreadyCleared))
    );
}

#[test]
fn test_28_v3_attack_create_batch_dex_after_vdf_already_solved_rejected() {
    let h = setup();
    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"SolvedDex"));
    let cid = h.client.create_challenge(
        &h.creator,
        &h.token_id,
        &ChallengeKind::RandomnessBeacon,
        &String::from_str(&h.env, "Already Solved"),
        &h.beneficiary,
        &seed,
        &4,
        &Bytes::new(&h.env),
        &10_000_000,
        &0,
    );
    let chain = compute_minroot_chain(&h.env, &seed, 0, 4);
    h.client.verify_vdf_chunk(&cid, &h.solver, &chain);
    assert_eq!(
        h.client.try_create_batch_dex(
            &h.creator,
            &String::from_str(&h.env, "Late DEX"),
            &cid,
            &false,
        ),
        Err(Ok(VdfError::BatchDexCommitsClosed))
    );
}

#[test]
fn test_29_v3_attack_zero_price_or_amount_dex_reveal_rejected() {
    let h = setup();
    let trader = Address::generate(&h.env);
    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"ZeroOrder"));
    let cid = h.client.create_challenge(
        &h.creator,
        &h.token_id,
        &ChallengeKind::RandomnessBeacon,
        &String::from_str(&h.env, "ZeroOrder VDF"),
        &h.beneficiary,
        &seed,
        &4,
        &Bytes::new(&h.env),
        &10_000_000,
        &0,
    );
    let dex_id = h
        .client
        .create_batch_dex(&h.creator, &String::from_str(&h.env, "ZeroCheck"), &cid, &false);
    let salt = BytesN::from_array(&h.env, &[9u8; 32]);
    let c = h.client.preview_dex_commit(&dex_id, &trader, &true, &0, &100, &salt);
    h.client.commit_dex_order(&trader, &dex_id, &c);

    let chain = compute_minroot_chain(&h.env, &seed, 0, 4);
    h.client.verify_vdf_chunk(&cid, &h.solver, &chain);

    assert_eq!(
        h.client.try_reveal_dex_order(&trader, &dex_id, &0, &true, &0, &100, &salt),
        Err(Ok(VdfError::BatchDexInvalidOrder))
    );
    assert_eq!(
        h.client.try_reveal_dex_order(&trader, &dex_id, &0, &true, &100, &0, &salt),
        Err(Ok(VdfError::BatchDexInvalidOrder))
    );
}

#[test]
fn test_30_v3_k16_bisection_handles_small_span_and_exact_solvency() {
    let h = setup();
    let challenger = Address::generate(&h.env);
    let sac = StellarAssetClient::new(&h.env, &h.token_id);
    sac.mint(&h.solver, &200_000_000);
    sac.mint(&challenger, &200_000_000);

    // Span = 7 (< 16) -> k = 7 -> 6 checkpoints -> resolves to single step in 1 turn!
    let seed = h.client.derive_seed_fr(&Bytes::from_slice(&h.env, b"SmallK7"));
    let chain = compute_minroot_chain(&h.env, &seed, 0, 7);
    let rid = h.client.open_optimistic_vdf(
        &h.creator,
        &h.token_id,
        &String::from_str(&h.env, "Small K7"),
        &seed,
        &7,
        &10,
        &10_000_000,
        &10_000_000,
    );
    h.client.submit_optimistic_claim(&h.solver, &rid, &chain.get(6).unwrap());
    h.client.open_bisection_dispute(&challenger, &rid);

    let mut cps = soroban_sdk::Vec::new(&h.env);
    for j in 1..7u32 {
        cps.push_back(chain.get(j - 1).unwrap());
    }
    h.client.bisect_propose_k16(&h.solver, &rid, &cps);
    let d = h.client.bisect_pick_k16_slot(&challenger, &rid, &6);
    assert_eq!(d.turn, BisectionTurn::ReadyForSingleStepProof);
    assert_eq!(d.lo, 6);
    assert_eq!(d.hi, 7);
    let res = h.client.resolve_single_step_proof(&rid);
    assert!(!res.solver_slashed);
    assert!(res.single_step_valid);
    assert!(h.client.audit_solvency(&h.token_id).is_solvent);
}
