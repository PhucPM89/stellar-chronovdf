#![cfg(test)]

use super::*;
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::{
    auth::{ContractContext, CreateContractHostFnContext},
    contract, contractimpl,
    testutils::Address as _,
    vec, Address, BytesN, Env, IntoVal, Symbol,
};

#[contract]
struct MockChronoVdf;

#[contractimpl]
impl MockChronoVdf {
    pub fn set_beacon(env: Env, round_id: u64, beacon: BytesN<32>) {
        env.storage().instance().set(&round_id, &beacon);
    }

    pub fn get_beacon_randomness(env: Env, round_id: u64, _is_optimistic: bool) -> BytesN<32> {
        env.storage()
            .instance()
            .get(&round_id)
            .expect("beacon not finalized yet")
    }
}

#[test]
fn test_01_vdf_timelock_blocks_before_finality_and_unlocks_after_vdf() {
    let env = Env::default();
    let vdf_id = env.register(MockChronoVdf, ());
    let vdf_client = MockChronoVdfClient::new(&env, &vdf_id);

    let sk = SigningKey::from_bytes(&[0x33u8; 32]);
    let pk = BytesN::from_array(&env, &sk.verifying_key().to_bytes());

    let acct_id = env.register(VdfTimeLockAccount, (pk, vdf_id.clone(), 1u64, true, false));
    let acct_client = VdfTimeLockAccountClient::new(&env, &acct_id);

    // Pre-VDF: status reports locked
    let st0 = acct_client.check_vdf_unlock_status();
    assert!(!st0.unlocked);

    let payload = BytesN::from_array(&env, &[0x99u8; 32]);
    let sig = BytesN::from_array(&env, &sk.sign(&payload.to_array()).to_bytes());
    let ctxs = vec![
        &env,
        Context::Contract(ContractContext {
            contract: Address::generate(&env),
            fn_name: Symbol::new(&env, "transfer"),
            args: vec![&env, 100_i128.into_val(&env)],
        }),
    ];

    // Even with a 100% VALID owner Ed25519 signature, __check_auth MUST reject while VDF is pending!
    let res_locked = env.try_invoke_contract_check_auth::<VdfAccountError>(
        &acct_id,
        &payload,
        sig.clone().into_val(&env),
        &ctxs,
    );
    assert_eq!(res_locked, Err(Ok(VdfAccountError::VdfNotYetFinalized)));

    // Finalize the VDF beacon -> account unlocks autonomously!
    let beacon = BytesN::from_array(&env, &[0x7Au8; 32]);
    vdf_client.set_beacon(&1u64, &beacon);

    let st1 = acct_client.check_vdf_unlock_status();
    assert!(st1.unlocked);
    assert_eq!(st1.beacon_randomness, beacon);

    let res_unlocked = env.try_invoke_contract_check_auth::<VdfAccountError>(
        &acct_id,
        &payload,
        sig.clone().into_val(&env),
        &ctxs,
    );
    assert!(res_unlocked.is_ok());

    // Deploy context MUST still be blocked when allow_contract_deploy == false
    let deploy_ctxs = vec![
        &env,
        Context::CreateContractHostFn(CreateContractHostFnContext {
            executable: soroban_sdk::auth::ContractExecutable::Wasm(BytesN::from_array(&env, &[1u8; 32])),
            salt: BytesN::from_array(&env, &[2u8; 32]),
        }),
    ];
    let res_deploy = env.try_invoke_contract_check_auth::<VdfAccountError>(
        &acct_id,
        &payload,
        sig.into_val(&env),
        &deploy_ctxs,
    );
    assert_eq!(res_deploy, Err(Ok(VdfAccountError::ContractDeploymentNotAllowed)));
}

#[test]
fn test_02_vdf_timelock_rejects_forged_sig_even_after_unlock() {
    let env = Env::default();
    let vdf_id = env.register(MockChronoVdf, ());
    MockChronoVdfClient::new(&env, &vdf_id).set_beacon(&1u64, &BytesN::from_array(&env, &[0x55u8; 32]));

    let sk = SigningKey::from_bytes(&[0x44u8; 32]);
    let pk = BytesN::from_array(&env, &sk.verifying_key().to_bytes());
    let acct_id = env.register(VdfTimeLockAccount, (pk, vdf_id, 1u64, true, false));

    let payload = BytesN::from_array(&env, &[0x11u8; 32]);
    let bad_sig = BytesN::from_array(&env, &[0xFFu8; 64]);
    let ctxs = vec![
        &env,
        Context::Contract(ContractContext {
            contract: Address::generate(&env),
            fn_name: Symbol::new(&env, "transfer"),
            args: vec![&env],
        }),
    ];
    let res = env.try_invoke_contract_check_auth::<VdfAccountError>(
        &acct_id,
        &payload,
        bad_sig.into_val(&env),
        &ctxs,
    );
    assert!(res.is_err());
}
