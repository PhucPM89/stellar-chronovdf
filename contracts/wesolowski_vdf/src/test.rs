#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::StellarAssetClient,
    Address, Bytes, BytesN, Env, String,
};

const TEST_T: u64 = 50000;
const TEST_PRIME_NONCE: u32 = 3;
const TEST_Y: [u8; 256] = [108,144,12,229,15,145,1,42,28,175,188,207,195,184,31,174,42,235,194,244,85,80,111,197,179,152,158,214,91,126,151,39,11,223,39,242,21,230,70,98,70,70,33,96,135,10,39,198,209,30,32,10,161,135,63,17,250,227,56,167,10,103,64,163,28,150,27,240,255,51,29,253,102,12,99,196,170,6,208,104,47,129,248,181,139,40,136,245,36,55,100,169,73,133,159,76,173,92,173,21,29,222,64,115,179,204,146,79,44,15,131,185,27,202,8,127,84,89,134,26,111,102,0,188,144,46,163,45,159,105,31,62,248,234,80,239,207,160,153,126,235,201,197,237,102,46,40,57,222,107,69,34,165,148,247,1,152,106,0,79,74,37,25,228,157,150,219,80,18,11,30,91,124,185,194,138,137,132,90,189,129,155,135,98,180,191,229,43,216,146,149,188,54,72,2,106,12,98,130,228,237,86,104,215,50,143,34,71,82,73,14,147,40,211,86,117,92,240,239,115,121,35,113,244,209,189,60,149,208,49,169,53,3,28,156,238,148,177,104,56,131,55,69,148,69,118,254,175,119,165,35,28,100,240,78,53];
const TEST_PI: [u8; 256] = [184,82,48,126,65,162,108,246,86,137,105,210,221,2,131,178,176,15,222,236,50,58,176,54,132,84,224,27,22,152,239,123,218,165,169,23,37,129,59,83,97,49,91,9,46,85,253,126,56,70,84,135,8,10,62,1,74,201,155,29,28,7,148,227,233,82,68,235,137,2,234,208,171,151,21,253,143,229,90,67,163,88,99,43,189,221,11,147,108,205,114,8,89,52,19,105,207,93,229,247,196,176,55,233,17,191,147,222,140,140,23,59,231,12,133,214,223,160,220,54,247,237,47,242,165,30,236,4,144,44,182,141,34,236,31,249,159,86,106,179,19,32,80,5,28,41,118,167,103,142,213,226,207,238,29,248,68,186,162,40,174,19,124,153,149,191,50,252,98,63,6,53,31,5,246,94,131,64,65,189,159,29,28,174,25,155,142,5,118,93,82,106,235,92,123,134,52,112,92,103,223,1,111,206,34,29,205,248,148,25,145,170,96,234,238,93,221,185,42,139,193,222,36,66,50,9,19,123,125,79,94,34,91,189,238,29,74,227,109,214,111,166,243,122,123,159,248,106,229,46,152,20,173,162,26,26];

fn setup() -> (Env, WesolowskiVdfContractClient<'static>, Address, Address, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let cid = env.register(WesolowskiVdfContract, ());
    let client = WesolowskiVdfContractClient::new(&env, &cid);
    let admin = Address::generate(&env);
    let token_addr = env.register_stellar_asset_contract_v2(admin).address();
    let creator = Address::generate(&env);
    let solver = Address::generate(&env);
    let trader2 = Address::generate(&env);
    let sac = StellarAssetClient::new(&env, &token_addr);
    sac.mint(&creator, &500_000_000);
    sac.mint(&solver, &500_000_000);
    sac.mint(&trader2, &500_000_000);
    (env, client, token_addr, creator, solver, trader2)
}

#[test]
fn test_01_wesolowski_rsa2048_50k_squarings_verifies_in_one_tx() {
    let (env, client, token, creator, solver, _t2) = setup();
    let seed = Bytes::from_slice(&env, b"ChronoVDF:v5:Wesolowski:Test1");
    let label = String::from_str(&env, "RSA-2048 50k Wesolowski VDF");
    let rid = client.open_wesolowski_round(&creator, &token, &label, &seed, &TEST_T, &20_000_000);

    let y = BytesN::from_array(&env, &TEST_Y);
    let pi = BytesN::from_array(&env, &TEST_PI);

    // Measure exact Soroban host budget
    env.cost_estimate().budget().reset_default();
    let beacon = client.submit_wesolowski_proof(&rid, &solver, &y, &pi, &TEST_PRIME_NONCE);
    assert_ne!(beacon, BytesN::from_array(&env, &[0u8; 32]));
    assert_eq!(client.get_beacon_randomness(&rid, &false), beacon);

    let r = client.get_round(&rid);
    assert!(r.solved);
    assert_eq!(r.t_steps, TEST_T);

    // Replay MUST fail
    assert_eq!(
        client.try_submit_wesolowski_proof(&rid, &solver, &y, &pi, &TEST_PRIME_NONCE),
        Err(Ok(WesoError::RoundAlreadySolved))
    );

    let sol = client.audit_solvency(&token);
    assert!(sol.is_solvent);
    assert_eq!(sol.live_balance, 0);
    assert_eq!(sol.total_accounted, 0);
}

#[test]
fn test_02_wesolowski_rejects_forged_proof_and_tampered_y() {
    let (env, client, token, creator, solver, _t2) = setup();
    let seed = Bytes::from_slice(&env, b"ChronoVDF:v5:Wesolowski:Test1");
    let rid = client.open_wesolowski_round(&creator, &token, &String::from_str(&env, "Forgery Test"), &seed, &TEST_T, &10_000_000);

    let y = BytesN::from_array(&env, &TEST_Y);
    let mut bad_pi = TEST_PI;
    bad_pi[255] ^= 0x01;
    assert_eq!(
        client.try_submit_wesolowski_proof(&rid, &solver, &y, &BytesN::from_array(&env, &bad_pi), &TEST_PRIME_NONCE),
        Err(Ok(WesoError::InvalidWesolowskiProof))
    );

    let mut bad_y = TEST_Y;
    bad_y[255] ^= 0x01;
    assert_eq!(
        client.try_submit_wesolowski_proof(&rid, &solver, &BytesN::from_array(&env, &bad_y), &BytesN::from_array(&env, &TEST_PI), &TEST_PRIME_NONCE),
        Err(Ok(WesoError::InvalidWesolowskiProof))
    );

    // Non-canonical >= N rejected
    let overflow = BytesN::from_array(&env, &[0xFFu8; 256]);
    assert_eq!(
        client.try_submit_wesolowski_proof(&rid, &solver, &overflow, &BytesN::from_array(&env, &TEST_PI), &TEST_PRIME_NONCE),
        Err(Ok(WesoError::InvalidWesolowskiProof))
    );
}

#[test]
fn test_03_free_option_proof_bonded_batch_dex_slashes_non_revealer() {
    let (env, client, token, creator, alice, bob_griefer) = setup();
    let seed = Bytes::from_slice(&env, b"ChronoVDF:v5:Wesolowski:Test1");
    let rid = client.open_wesolowski_round(&creator, &token, &String::from_str(&env, "DEX VDF"), &seed, &TEST_T, &10_000_000);
    let dex_id = client.open_bonded_batch_dex(&creator, &token, &String::from_str(&env, "XLM/USDC Bonded DEX"), &rid, &50_000_000, &10);

    let salt_c = BytesN::from_array(&env, &[1u8; 32]);
    let salt_a = BytesN::from_array(&env, &[2u8; 32]);
    let salt_b = BytesN::from_array(&env, &[3u8; 32]);
    let c_commit = client.preview_bonded_commit(&dex_id, &creator, &true, &110, &100, &salt_c);
    let a_commit = client.preview_bonded_commit(&dex_id, &alice, &false, &105, &100, &salt_a);
    let b_commit = client.preview_bonded_commit(&dex_id, &bob_griefer, &true, &120, &50, &salt_b);

    client.commit_bonded_order(&dex_id, &creator, &c_commit);
    client.commit_bonded_order(&dex_id, &alice, &a_commit);
    client.commit_bonded_order(&dex_id, &bob_griefer, &b_commit);

    // Solve Wesolowski VDF in 1 TX
    client.submit_wesolowski_proof(&rid, &alice, &BytesN::from_array(&env, &TEST_Y), &BytesN::from_array(&env, &TEST_PI), &TEST_PRIME_NONCE);

    // Creator & Alice reveal honestly; Bob tries the "Free-Option Abort" (refuses to reveal!)
    client.reveal_bonded_order(&dex_id, &creator, &true, &110, &100, &salt_c);
    client.reveal_bonded_order(&dex_id, &alice, &false, &105, &100, &salt_a);

    // Too early to clear while reveal window open
    assert_eq!(
        client.try_clear_and_slash_bonded_dex(&dex_id),
        Err(Ok(WesoError::RevealWindowStillOpen))
    );

    // Advance past reveal window -> Bob's 5 XLM reveal_bond is SLASHED 100% and split (+2.5 XLM each) to honest Creator & Alice!
    env.ledger().with_mut(|l| l.sequence_number += 12);
    let tok_client = token::Client::new(&env, &token);
    let creator_before = tok_client.balance(&creator);
    let alice_before = tok_client.balance(&alice);
    let bob_before = tok_client.balance(&bob_griefer);

    let cleared = client.clear_and_slash_bonded_dex(&dex_id);
    assert!(cleared.cleared);
    assert_eq!(cleared.clearing_price, 110);
    assert_eq!(cleared.matched_volume, 100);
    assert_eq!(cleared.honest_reveals, 2);
    assert_eq!(cleared.slashed_non_revealers, 1);
    assert_eq!(cleared.total_slashed_bonds, 50_000_000);

    // Honest traders get their 5 XLM bond back + 2.5 XLM bonus each from Bob's slashed bond!
    assert_eq!(tok_client.balance(&creator) - creator_before, 75_000_000);
    assert_eq!(tok_client.balance(&alice) - alice_before, 75_000_000);
    assert_eq!(tok_client.balance(&bob_griefer), bob_before); // Bob lost 100% of his 5 XLM bond!

    let sol = client.audit_solvency(&token);
    assert!(sol.is_solvent);
    assert_eq!(sol.live_balance, 0);
    assert_eq!(sol.total_accounted, 0);
}
