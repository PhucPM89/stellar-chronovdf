#![no_std]

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    crypto::Hash,
    Address, Bytes, BytesN, Env, Vec,
};

const INSTANCE_TTL_THRESHOLD: u32 = 17_280;
const INSTANCE_TTL_BUMP: u32 = 518_400;

/// Minimal read-only cross-contract interface to `ChronoVdfContract::get_beacon_randomness`.
#[allow(dead_code)]
#[contractclient(name = "ChronoVdfClient")]
pub trait ChronoVdfOracle {
    fn get_beacon_randomness(env: Env, round_id: u64, is_optimistic: bool) -> BytesN<32>;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VdfAccountError {
    NotInitialized = 1,
    VdfNotYetFinalized = 2,
    ContractDeploymentNotAllowed = 3,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VdfAccountState {
    pub owner_ed25519_pk: BytesN<32>,
    pub vdf_contract: Address,
    pub vdf_round_id: u64,
    pub is_optimistic: bool,
    pub allow_contract_deploy: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VdfUnlockStatus {
    pub unlocked: bool,
    pub vdf_contract: Address,
    pub vdf_round_id: u64,
    pub is_optimistic: bool,
    pub beacon_randomness: BytesN<32>,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    State,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VdfLockBound {
    pub vdf_contract: Address,
    pub vdf_round_id: u64,
    pub is_optimistic: bool,
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);
}

fn query_vdf_beacon(env: &Env, state: &VdfAccountState) -> Option<BytesN<32>> {
    let client = ChronoVdfClient::new(env, &state.vdf_contract);
    match client.try_get_beacon_randomness(&state.vdf_round_id, &state.is_optimistic) {
        Ok(Ok(beacon)) => Some(beacon),
        _ => None,
    }
}

#[contract]
pub struct VdfTimeLockAccount;

#[contractimpl]
impl VdfTimeLockAccount {
    /// Initializes a Soroban Smart Account whose native `__check_auth` is physically locked
    /// until `vdf_contract::get_beacon_randomness(vdf_round_id, is_optimistic)` succeeds.
    pub fn __constructor(
        env: Env,
        owner_ed25519_pk: BytesN<32>,
        vdf_contract: Address,
        vdf_round_id: u64,
        is_optimistic: bool,
        allow_contract_deploy: bool,
    ) {
        let state = VdfAccountState {
            owner_ed25519_pk,
            vdf_contract: vdf_contract.clone(),
            vdf_round_id,
            is_optimistic,
            allow_contract_deploy,
        };
        env.storage().instance().set(&DataKey::State, &state);
        bump_instance(&env);
        VdfLockBound {
            vdf_contract,
            vdf_round_id,
            is_optimistic,
        }
        .publish(&env);
    }

    pub fn get_state(env: Env) -> Result<VdfAccountState, VdfAccountError> {
        env.storage()
            .instance()
            .get(&DataKey::State)
            .ok_or(VdfAccountError::NotInitialized)
    }

    /// Live read-only check showing whether sequential MinRoot VDF computation has unlocked this account.
    pub fn check_vdf_unlock_status(env: Env) -> Result<VdfUnlockStatus, VdfAccountError> {
        let state = Self::get_state(env.clone())?;
        let beacon_opt = query_vdf_beacon(&env, &state);
        Ok(VdfUnlockStatus {
            unlocked: beacon_opt.is_some(),
            vdf_contract: state.vdf_contract,
            vdf_round_id: state.vdf_round_id,
            is_optimistic: state.is_optimistic,
            beacon_randomness: beacon_opt.unwrap_or_else(|| BytesN::from_array(&env, &[0u8; 32])),
        })
    }

    /// Re-bind to a new VDF round (only possible once the CURRENT VDF lock has already unlocked!).
    pub fn bind_next_vdf_round(
        env: Env,
        next_round_id: u64,
        is_optimistic: bool,
    ) -> Result<VdfAccountState, VdfAccountError> {
        env.current_contract_address().require_auth();
        bump_instance(&env);
        let mut state = Self::get_state(env.clone())?;
        state.vdf_round_id = next_round_id;
        state.is_optimistic = is_optimistic;
        env.storage().instance().set(&DataKey::State, &state);
        VdfLockBound {
            vdf_contract: state.vdf_contract.clone(),
            vdf_round_id: next_round_id,
            is_optimistic,
        }
        .publish(&env);
        Ok(state)
    }
}

#[contractimpl]
impl CustomAccountInterface for VdfTimeLockAccount {
    type Signature = BytesN<64>;
    type Error = VdfAccountError;

    /// Strictly read-only Soroban `__check_auth` (zero storage writes):
    /// 1. Refuses contract deployment unless explicitly enabled.
    /// 2. Queries `ChronoVDF::get_beacon_randomness(vdf_round_id, is_optimistic)` cross-contract.
    ///    If sequential BN254 MinRoot VDF computation is still running or disputed -> `VdfNotYetFinalized`!
    /// 3. Verifies owner's native Ed25519 signature over `signature_payload`.
    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: BytesN<64>,
        auth_contexts: Vec<Context>,
    ) -> Result<(), VdfAccountError> {
        let state: VdfAccountState = env
            .storage()
            .instance()
            .get(&DataKey::State)
            .ok_or(VdfAccountError::NotInitialized)?;

        for ctx in auth_contexts.iter() {
            match ctx {
                Context::CreateContractHostFn(_) | Context::CreateContractWithCtorHostFn(_) => {
                    if !state.allow_contract_deploy {
                        return Err(VdfAccountError::ContractDeploymentNotAllowed);
                    }
                }
                Context::Contract(_) => {}
            }
        }

        // Physical sequential-time gate: MUST fail while MinRoot VDF is unfinished or disputed!
        if query_vdf_beacon(&env, &state).is_none() {
            return Err(VdfAccountError::VdfNotYetFinalized);
        }

        let payload_bytes: Bytes = signature_payload.into();
        env.crypto()
            .ed25519_verify(&state.owner_ed25519_pk, &payload_bytes, &signature);

        Ok(())
    }
}

#[cfg(test)]
mod test;
