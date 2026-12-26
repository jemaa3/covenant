//! **A stand-in price feed.** Its owner sets the prices by hand. It has the part
//! of the SEP-40 interface that Blend reads, so the tests and the test network
//! demo can run a real Blend pool. Never use it for anything else.
#![no_std]

use soroban_sdk::{contract, contractimpl, contracttype, Address, Env, Symbol};

#[contracttype]
#[derive(Clone)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
enum Key {
    Owner,
    Price(Address),
}

#[contract]
pub struct TestOracle;

#[contractimpl]
impl TestOracle {
    pub fn __constructor(env: Env, owner: Address) {
        env.storage().instance().set(&Key::Owner, &owner);
    }

    /// Dollars per token, with 7 decimals.
    pub fn set_price(env: Env, token: Address, price: i128) {
        let s = env.storage().instance();
        let owner: Address = s.get(&Key::Owner).unwrap();
        owner.require_auth();
        s.set(&Key::Price(token), &price);
    }

    pub fn decimals(_env: Env) -> u32 {
        7
    }

    /// Always answers as if the price had just been set.
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        let Asset::Stellar(token) = asset else {
            return None;
        };
        let price = env.storage().instance().get(&Key::Price(token))?;
        Some(PriceData {
            price,
            timestamp: env.ledger().timestamp(),
        })
    }
}
