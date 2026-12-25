#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::StellarAssetClient,
    Address, Bytes, BytesN, Env, String,
};

const TEST_T: u64 = 50000;
const TEST_PRIME_NONCE: u32 = 151;
const TEST_GRIND_NONCE: u32 = 177;
const TEST_Y: [u8; 256] = [108,144,12,229,15,145,1,42,28,175,188,207,195,184,31,174,42,235,194,244,85,80,111,197,179,152,158,214,91,126,151,39,11,223,39,242,21,230,70,98,70,70,33,96,135,10,39,198,209,30,32,10,161,135,63,17,250,227,56,167,10,103,64,163,28,150,27,240,255,51,29,253,102,12,99,196,170,6,208,104,47,129,248,181,139,40,136,245,36,55,100,169,73,133,159,76,173,92,173,21,29,222,64,115,179,204,146,79,44,15,131,185,27,202,8,127,84,89,134,26,111,102,0,188,144,46,163,45,159,105,31,62,248,234,80,239,207,160,153,126,235,201,197,237,102,46,40,57,222,107,69,34,165,148,247,1,152,106,0,79,74,37,25,228,157,150,219,80,18,11,30,91,124,185,194,138,137,132,90,189,129,155,135,98,180,191,229,43,216,146,149,188,54,72,2,106,12,98,130,228,237,86,104,215,50,143,34,71,82,73,14,147,40,211,86,117,92,240,239,115,121,35,113,244,209,189,60,149,208,49,169,53,3,28,156,238,148,177,104,56,131,55,69,148,69,118,254,175,119,165,35,28,100,240,78,53];
const TEST_PI: [u8; 256] = [165,60,165,243,222,252,188,30,223,100,112,80,66,94,90,54,211,154,168,152,30,221,126,77,238,73,161,36,237,93,47,37,185,157,79,164,174,45,18,219,76,103,215,73,211,242,181,40,253,122,254,252,60,12,185,246,64,194,41,147,176,207,111,187,214,142,238,252,159,119,214,88,6,77,79,144,4,49,50,231,185,18,188,201,207,206,97,247,75,67,83,148,12,37,87,171,35,163,170,167,198,97,64,121,192,58,111,208,118,45,3,218,186,172,58,86,149,245,27,50,110,156,48,61,13,146,196,53,146,189,55,135,44,132,203,240,20,73,207,142,174,103,211,7,172,4,198,238,14,140,126,230,87,115,202,251,38,202,102,9,133,124,73,153,195,194,62,102,184,59,136,53,159,91,243,220,10,11,180,121,16,129,106,234,39,52,35,123,245,36,105,85,53,6,159,171,123,153,79,60,141,246,110,218,207,147,84,45,199,53,48,111,19,191,105,165,230,138,179,71,157,176,34,76,107,157,71,230,135,43,246,48,232,2,0,66,239,186,149,101,252,43,181,159,204,132,233,153,215,14,36,9,225,71,131,85];
const TEST_PI_GRIND: [u8; 256] = [129,190,185,139,155,69,206,109,126,9,188,43,61,132,175,43,128,248,122,37,174,250,14,203,217,143,61,242,225,8,185,180,15,167,243,85,16,209,70,187,225,245,33,155,209,161,251,141,181,220,47,144,174,135,12,56,137,204,215,151,61,92,218,211,67,129,233,51,69,251,133,238,191,184,3,91,164,122,226,186,237,236,110,147,214,219,190,75,152,207,54,13,65,170,172,72,92,14,51,177,3,194,50,51,184,12,161,9,183,193,50,58,21,177,132,102,170,128,19,67,32,138,50,60,249,97,95,142,167,188,211,206,18,154,2,161,60,206,186,8,114,37,128,139,39,196,59,76,35,23,168,138,9,42,52,62,80,17,120,140,98,62,207,104,132,197,243,56,102,42,129,127,51,246,143,246,136,249,150,221,241,168,111,124,119,131,87,27,0,117,250,63,203,166,67,154,50,67,90,7,123,157,80,216,140,3,104,5,235,161,72,149,192,112,248,11,188,133,203,77,29,24,62,91,72,25,83,41,149,48,246,146,247,4,96,136,82,66,188,23,93,133,189,236,94,205,141,145,137,151,62,214,162,130,75,217];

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

    // ANTI-GRINDING: Mathematically valid proof for the 2nd prime (nonce=177) MUST BE REJECTED because nonce=151 is smaller!
    assert_eq!(
        client.try_submit_wesolowski_proof(
            &rid,
            &solver,
            &y,
            &BytesN::from_array(&env, &TEST_PI_GRIND),
            &TEST_GRIND_NONCE
        ),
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
