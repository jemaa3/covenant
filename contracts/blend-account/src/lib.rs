//! Holds one borrower's position in a Blend v2 pool.
//!
//! Blend only lets the owner of a position change it. If the borrower's wallet
//! were the owner, nobody else could free the collateral after repaying the
//! loan. So the adapter creates one of these per borrower, and only the
//! adapter can use it.
#![no_std]

use soroban_sdk::{contract, contractclient, contractimpl, contracttype, Address, Env, Map, Vec};

const DAY_IN_LEDGERS: u32 = 17_280;

/// Blend's own types, field for field.
#[contracttype]
#[derive(Clone)]
pub struct Request {
    pub request_type: u32,
    pub address: Address,
    pub amount: i128,
}

#[contracttype]
#[derive(Clone)]
pub struct Positions {
    pub collateral: Map<u32, i128>,
    pub liabilities: Map<u32, i128>,
    pub supply: Map<u32, i128>,
}

#[contractclient(name = "BlendClient")]
pub trait BlendPool {
    fn submit(
        env: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<Request>,
    ) -> Positions;
}

#[contracttype]
enum Key {
    Adapter,
    Blend,
}

#[contract]
pub struct Account;

#[contractimpl]
impl Account {
    pub fn __constructor(env: Env, adapter: Address, blend: Address) {
        let s = env.storage().instance();
        s.set(&Key::Adapter, &adapter);
        s.set(&Key::Blend, &blend);
    }

    /// Passes requests on to Blend. Only for the adapter. `spender` pays and
    /// must sign, `to` receives.
    pub fn submit(env: Env, spender: Address, to: Address, requests: Vec<Request>) {
        let s = env.storage().instance();
        s.extend_ttl(30 * DAY_IN_LEDGERS, 90 * DAY_IN_LEDGERS);
        let adapter: Address = s.get(&Key::Adapter).unwrap();
        adapter.require_auth();
        let blend: Address = s.get(&Key::Blend).unwrap();
        BlendClient::new(&env, &blend).submit(
            &env.current_contract_address(),
            &spender,
            &to,
            &requests,
        );
    }
}

#[cfg(test)]
mod test;
