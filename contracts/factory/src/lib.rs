//! Builds Covenant guards.
//!
//! A company could deploy a contract of its own, plant false records in it, and
//! switch it to the guard's code afterwards. Its code hash would look right. A
//! guard built here starts empty and never ran any other code, so lenders only
//! have to ask this contract. Nobody owns it, and it can't be changed.
#![no_std]

use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, Address, BytesN, ContractExecutable, Env,
};

/// `covenant-guard`, which has no upgrade function.
pub const GUARD_CODE: [u8; 32] =
    hash("63ce93444fc5e60b19eda9134dc10b8e1b669a1afa39911228e54aea90e67566");

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 90 * DAY_IN_LEDGERS;

#[contracttype]
enum Key {
    /// How many guards were built.
    Count,
    /// Guard address -> the token it was built for.
    Guard(Address),
}

#[contractevent]
pub struct GuardCreated {
    #[topic]
    pub token: Address,
    pub guard: Address,
    pub issuer: Address,
}

#[contract]
pub struct Factory;

#[contractimpl]
impl Factory {
    /// Builds a guard. The arguments are the guard's own. The token still has to
    /// be handed over to it with `set_admin`.
    pub fn create_guard(env: Env, issuer: Address, token: Address, notice_secs: u64) -> Address {
        issuer.require_auth();
        let s = env.storage().instance();
        s.extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        let count: u32 = s.get(&Key::Count).unwrap_or(0) + 1;
        s.set(&Key::Count, &count);
        let mut salt = [0; 32];
        salt[..4].copy_from_slice(&count.to_be_bytes());
        let guard = env
            .deployer()
            .with_current_contract(BytesN::from_array(&env, &salt))
            .deploy_contract(
                ContractExecutable::Wasm(BytesN::from_array(&env, &GUARD_CODE)),
                (issuer.clone(), token.clone(), notice_secs),
            );
        let key = Key::Guard(guard.clone());
        let p = env.storage().persistent();
        p.set(&key, &token);
        p.extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        GuardCreated {
            token,
            guard: guard.clone(),
            issuer,
        }
        .publish(&env);
        guard
    }

    /// The token `guard` was built for, or nothing if it wasn't built here.
    pub fn token_of(env: Env, guard: Address) -> Option<Address> {
        env.storage().persistent().get(&Key::Guard(guard))
    }
}

/// Reads a SHA-256 hash written as 64 hex digits, while compiling.
const fn hash(hex: &str) -> [u8; 32] {
    const fn digit(c: u8) -> u8 {
        match c {
            b'0'..=b'9' => c - b'0',
            b'a'..=b'f' => c - b'a' + 10,
            _ => panic!("not a hex digit"),
        }
    }
    let s = hex.as_bytes();
    assert!(s.len() == 64);
    let mut out = [0; 32];
    let mut i = 0;
    while i < 32 {
        out[i] = digit(s[2 * i]) * 16 + digit(s[2 * i + 1]);
        i += 1;
    }
    out
}

#[cfg(test)]
mod test;
