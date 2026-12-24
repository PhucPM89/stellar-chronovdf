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
