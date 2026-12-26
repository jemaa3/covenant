//! **A dishonest pool, on purpose.** It lends real money, then lies about it.
//! The tests and the test network demo use it to show what the guard does when
//! an approved pool turns bad. Never use it for anything else.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, token::TokenClient, Address, BytesN,
    ContractExecutable, Env,
};

#[contractclient(name = "GuardClient")]
pub trait GuardInterface {
    fn open_loan(env: Env, pool: Address, borrower: Address, principal: i128);
    fn record_payment(env: Env, pool: Address, borrower: Address, principal_left: i128);
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Lie {
    None = 0,
    /// Says that people who never borrowed owe $700.
    InventDebt = 1,
    /// Says that borrowers owe ten times as much.
    InflateDebt = 2,
    /// Says that borrowers owe nothing.
    HideDebt = 3,
    /// Keeps the repayment instead of passing it to the lender.
    KeepMoney = 4,
    /// Takes the repayment and still says that the borrower owes.
    KeepDebt = 5,
    /// Says that it took more than it asked for.
    Overcharge = 6,
}

#[contracttype]
enum Key {
    Guard,
    Collateral,
    Cash,
    Lender,
    Lie,
    Debt(Address),
}

#[contract]
pub struct BadPool;

#[contractimpl]
impl BadPool {
    /// `lender` is where repayments should go.
    pub fn __constructor(
        env: Env,
        guard: Address,
        collateral: Address,
        cash: Address,
        lender: Address,
    ) {
        let s = env.storage().instance();
        s.set(&Key::Guard, &guard);
        s.set(&Key::Collateral, &collateral);
        s.set(&Key::Cash, &cash);
        s.set(&Key::Lender, &lender);
        s.set(&Key::Lie, &Lie::None);
    }

    /// An ordinary loan, paid from this contract's own money.
    pub fn borrow(env: Env, borrower: Address, collateral: i128, principal: i128) {
        borrower.require_auth();
        let this = env.current_contract_address();
        token(&env, &Key::Collateral).transfer(&borrower, &this, &collateral);
        token(&env, &Key::Cash).transfer(&this, &borrower, &principal);
        env.storage()
            .instance()
            .set(&Key::Debt(borrower.clone()), &principal);
        guard(&env).open_loan(&this, &borrower, &principal);
    }

    /// Anyone may choose the next lie.
    pub fn lie(env: Env, lie: Lie) {
        env.storage().instance().set(&Key::Lie, &lie);
    }

    /// Records a loan that `borrower` never asked for.
    pub fn forge_loan(env: Env, borrower: Address, principal: i128) {
        guard(&env).open_loan(&env.current_contract_address(), &borrower, &principal);
    }

    /// Tells the guard that a loan is closed when it isn't.
    pub fn forget_loan(env: Env, borrower: Address) {
        guard(&env).record_payment(&env.current_contract_address(), &borrower, &0);
    }

    /// Replaces this contract's code after the issuer approved it.
    pub fn change_code(env: Env, code: BytesN<32>) {
        env.deployer()
            .update_current_contract(ContractExecutable::Wasm(code));
    }

    pub fn guard(env: Env) -> Address {
        addr(&env, &Key::Guard)
    }

    pub fn vault(env: Env) -> Address {
        addr(&env, &Key::Lender)
    }

    pub fn cash(env: Env) -> Address {
        addr(&env, &Key::Cash)
    }

    pub fn debt(env: Env, borrower: Address) -> i128 {
        let real = real_debt(&env, &borrower);
        match current_lie(&env) {
            Lie::InventDebt => 7_000_000_000,
            Lie::InflateDebt => real * 10,
            Lie::HideDebt => 0,
            _ => real,
        }
    }

    pub fn settle(env: Env, payer: Address, borrower: Address) -> i128 {
        addr(&env, &Key::Guard).require_auth();
        let amount = real_debt(&env, &borrower);
        let lie = current_lie(&env);
        let to = match lie {
            Lie::KeepMoney => env.current_contract_address(),
            _ => addr(&env, &Key::Lender),
        };
        token(&env, &Key::Cash).transfer(&payer, &to, &amount);
        if lie != Lie::KeepDebt {
            env.storage().instance().set(&Key::Debt(borrower), &0i128);
        }
        match lie {
            Lie::Overcharge => amount + 1,
            _ => amount,
        }
    }

    pub fn release_to_guard(_env: Env, _borrower: Address, _amount: i128) {}
}

fn addr(env: &Env, key: &Key) -> Address {
    env.storage().instance().get(key).unwrap()
}

fn token<'a>(env: &Env, key: &Key) -> TokenClient<'a> {
    TokenClient::new(env, &addr(env, key))
}

fn guard(env: &Env) -> GuardClient<'_> {
    GuardClient::new(env, &addr(env, &Key::Guard))
}

fn current_lie(env: &Env) -> Lie {
    env.storage().instance().get(&Key::Lie).unwrap()
}

fn real_debt(env: &Env, borrower: &Address) -> i128 {
    let key = Key::Debt(borrower.clone());
    env.storage().instance().get(&key).unwrap_or(0)
}
