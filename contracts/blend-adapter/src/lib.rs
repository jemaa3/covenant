//! Connects a Covenant guard to an unmodified Blend v2 pool.
//!
//! Borrowers use Blend through this contract. It gives each of them an account
//! contract that owns their Blend position. When the issuer wants the tokens,
//! the guard asks this contract to repay Blend and take the collateral out,
//! which Blend itself offers no way to do for someone else's position.
//!
//! The code of the Blend pool and of the borrowers' accounts is fixed here, so
//! nobody can put this contract in front of a fake Blend.
//!
//! The tokens sit in the Blend pool, so the guard protects that address too.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, token::TokenClient, vec, xdr::ToXdr, Address, BytesN, ContractExecutable,
    Env, Executable, Vec,
};

/// Blend's interface, read from its own compiled contract.
pub mod blend {
    #![allow(clippy::too_many_arguments)]
    soroban_sdk::contractimport!(
        file = "blend/pool.wasm",
        sha256 = "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e"
    );
}
use blend::{Request, Reserve};

/// The official Blend v2 pool.
pub const BLEND_CODE: [u8; 32] =
    hash("a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e");
/// Our `covenant-blend-account`. It must be uploaded before the first loan.
pub const ACCOUNT_CODE: [u8; 32] =
    hash("feca273aef03ffcc7c248521230cca9caa1944806dc9237b7c6d7144ff5d6d4f");

/// Blend's request types.
const SUPPLY_COLLATERAL: u32 = 2;
const WITHDRAW_COLLATERAL: u32 = 3;
const BORROW: u32 = 4;
const REPAY: u32 = 5;

/// Scale of Blend's exchange rates.
const RATE_SCALE: i128 = 1_000_000_000_000;
const DAY_IN_LEDGERS: u32 = 17_280;

#[contractclient(name = "GuardClient")]
pub trait GuardInterface {
    fn can_lend(env: Env, pool: Address) -> bool;
    fn open_loan(env: Env, pool: Address, borrower: Address, principal: i128);
    fn record_payment(env: Env, pool: Address, borrower: Address, principal_left: i128);
    fn loan(env: Env, pool: Address, borrower: Address) -> Option<LoanRecord>;
}

#[contracttype]
#[derive(Clone)]
pub struct LoanRecord {
    pub principal: i128,
    pub opened_at: u64,
}

#[contractclient(name = "AccountClient")]
pub trait AccountInterface {
    fn submit(env: Env, spender: Address, to: Address, requests: Vec<Request>);
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidAmount = 201,
    /// The guard doesn't allow new loans.
    LendingClosed = 202,
    NoLoan = 203,
    DebtNotRepaid = 204,
    /// This Blend pool lends the collateral token out, so it might not be there
    /// when it has to be taken out.
    CollateralIsLent = 205,
    /// Blend returned fewer tokens than asked for.
    NotEnoughCollateral = 206,
    /// This isn't an official Blend v2 pool.
    NotBlend = 207,
}

#[contracttype]
enum Key {
    Guard,
    Blend,
    Collateral,
    Cash,
}

/// What a borrower has in Blend, in whole token units.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Position {
    pub collateral: i128,
    /// The exact debt, interest included.
    pub debt: i128,
}

#[contractevent]
pub struct Borrowed {
    #[topic]
    pub borrower: Address,
    pub account: Address,
    pub collateral: i128,
    pub principal: i128,
}

#[contractevent]
pub struct Repaid {
    #[topic]
    pub borrower: Address,
    pub payer: Address,
    pub amount: i128,
}

#[contract]
pub struct Adapter;

#[contractimpl]
impl Adapter {
    /// `blend` must run the official Blend v2 pool code.
    pub fn __constructor(
        env: Env,
        guard: Address,
        blend: Address,
        collateral: Address,
        cash: Address,
    ) {
        let official = Executable::Wasm(BytesN::from_array(&env, &BLEND_CODE));
        if blend.executable() != Some(official) {
            panic_with_error!(&env, Error::NotBlend);
        }
        let s = env.storage().instance();
        s.set(&Key::Guard, &guard);
        s.set(&Key::Blend, &blend);
        s.set(&Key::Collateral, &collateral);
        s.set(&Key::Cash, &cash);
    }

    /// Deposits collateral in Blend and borrows from it, in one step. Blend
    /// decides whether the loan is safe, using its own prices and limits.
    pub fn borrow(env: Env, borrower: Address, collateral: i128, principal: i128) {
        borrower.require_auth();
        bump(&env);
        require_positive(&env, collateral);
        require_positive(&env, principal);
        let this = env.current_contract_address();
        if !guard(&env).can_lend(&this) {
            panic_with_error!(&env, Error::LendingClosed);
        }
        let token = addr(&env, &Key::Collateral);
        // With a liability factor of zero, Blend never lends the token out.
        if reserve(&env, &token).config.l_factor != 0 {
            panic_with_error!(&env, Error::CollateralIsLent);
        }
        let account = Self::open_account(&env, &borrower);
        let cash = addr(&env, &Key::Cash);
        AccountClient::new(&env, &account).submit(
            &borrower,
            &borrower,
            &vec![
                &env,
                request(SUPPLY_COLLATERAL, &token, collateral),
                request(BORROW, &cash, principal),
            ],
        );
        guard(&env).open_loan(&this, &borrower, &principal);
        Borrowed {
            borrower,
            account,
            collateral,
            principal,
        }
        .publish(&env);
    }

    /// Pays off a loan in full. Anyone may pay. The payer signs for `debt`, and
    /// gets back what Blend didn't need. Returns the exact amount paid.
    pub fn repay(env: Env, payer: Address, borrower: Address) -> i128 {
        payer.require_auth();
        let paid = pay(
            &env,
            &payer,
            &borrower,
            Self::debt(env.clone(), borrower.clone()),
        );
        Self::sync(env, borrower);
        paid
    }

    /// Pays part of a loan.
    pub fn repay_part(env: Env, payer: Address, borrower: Address, amount: i128) -> i128 {
        payer.require_auth();
        require_positive(&env, amount);
        if amount >= Self::position(env.clone(), borrower.clone()).debt {
            panic_with_error!(&env, Error::InvalidAmount);
        }
        let paid = pay(&env, &payer, &borrower, amount);
        Self::sync(env, borrower);
        paid
    }

    /// Brings the guard's record in line after a loan shrank. Anyone may call
    /// it, for example after Blend liquidated the position.
    pub fn sync(env: Env, borrower: Address) {
        let this = env.current_contract_address();
        let Some(record) = guard(&env).loan(&this, &borrower) else {
            return;
        };
        let debt = Self::position(env.clone(), borrower.clone()).debt;
        if debt < record.principal {
            guard(&env).record_payment(&this, &borrower, &debt);
        }
    }

    /// Returns collateral to a borrower who owes nothing.
    pub fn withdraw_collateral(env: Env, borrower: Address) -> i128 {
        borrower.require_auth();
        let amount = require_repaid(&env, &borrower).collateral;
        take_out(&env, &borrower, &borrower, amount);
        amount
    }

    // --- For the guard ---------------------------------------------------------

    /// The same as `repay`, while the guard seizes.
    pub fn settle(env: Env, payer: Address, borrower: Address) -> i128 {
        addr(&env, &Key::Guard).require_auth();
        let amount = Self::debt(env.clone(), borrower.clone());
        pay(&env, &payer, &borrower, amount)
    }

    /// Takes debt-free collateral out of Blend, for the guard to seize here.
    pub fn release_to_guard(env: Env, borrower: Address, amount: i128) {
        addr(&env, &Key::Guard).require_auth();
        require_positive(&env, amount);
        require_repaid(&env, &borrower);
        take_out(&env, &borrower, &env.current_contract_address(), amount);
    }

    // --- Views -------------------------------------------------------------------

    pub fn guard(env: Env) -> Address {
        addr(&env, &Key::Guard)
    }

    /// The Blend pool holds the tokens and the money.
    pub fn vault(env: Env) -> Address {
        addr(&env, &Key::Blend)
    }

    pub fn cash(env: Env) -> Address {
        addr(&env, &Key::Cash)
    }

    /// The contract that owns `borrower`'s Blend position, once they borrow.
    pub fn account(env: Env, borrower: Address) -> Address {
        env.deployer()
            .with_current_contract(salt(&env, &borrower))
            .deployed_address()
    }

    /// The debt, rounded up to a whole cent. Blend's interest grows every
    /// second but a signature covers an exact amount, so the payer signs for
    /// this and gets the difference back.
    pub fn debt(env: Env, borrower: Address) -> i128 {
        let exact = Self::position(env.clone(), borrower).debt;
        let cent = 10i128.pow(TokenClient::new(&env, &addr(&env, &Key::Cash)).decimals()) / 100;
        (exact + cent - 1) / cent * cent
    }

    pub fn position(env: Env, borrower: Address) -> Position {
        let account = Self::account(env.clone(), borrower);
        let held = blend::Client::new(&env, &addr(&env, &Key::Blend)).get_positions(&account);
        let token = reserve(&env, &addr(&env, &Key::Collateral));
        let cash = reserve(&env, &addr(&env, &Key::Cash));
        let shares = held.collateral.get(token.config.index).unwrap_or(0);
        let owed = held.liabilities.get(cash.config.index).unwrap_or(0);
        Position {
            collateral: shares * token.data.b_rate / RATE_SCALE,
            debt: (owed * cash.data.d_rate + RATE_SCALE - 1) / RATE_SCALE,
        }
    }
}

impl Adapter {
    fn open_account(env: &Env, borrower: &Address) -> Address {
        let account = Self::account(env.clone(), borrower.clone());
        if !account.exists() {
            let code = BytesN::from_array(env, &ACCOUNT_CODE);
            env.deployer()
                .with_current_contract(salt(env, borrower))
                .deploy_contract(
                    ContractExecutable::Wasm(code),
                    (env.current_contract_address(), addr(env, &Key::Blend)),
                );
        }
        account
    }
}

/// Repays Blend from `payer`, up to `amount`. Returns what Blend really took.
fn pay(env: &Env, payer: &Address, borrower: &Address, amount: i128) -> i128 {
    bump(env);
    if amount == 0 {
        panic_with_error!(env, Error::NoLoan);
    }
    let this = env.current_contract_address();
    let cash = addr(env, &Key::Cash);
    let money = TokenClient::new(env, &cash);
    let before = money.balance(&this);
    // Blend sends any change here. It goes straight back to the payer.
    account(env, borrower).submit(payer, &this, &vec![env, request(REPAY, &cash, amount)]);
    let change = money.balance(&this) - before;
    if change > 0 {
        money.transfer(&this, payer, &change);
    }
    let paid = amount - change;
    Repaid {
        borrower: borrower.clone(),
        payer: payer.clone(),
        amount: paid,
    }
    .publish(env);
    paid
}

/// Moves exactly `amount` of a borrower's collateral from Blend to `to`.
fn take_out(env: &Env, borrower: &Address, to: &Address, amount: i128) {
    bump(env);
    let token = addr(env, &Key::Collateral);
    let money = TokenClient::new(env, &token);
    let before = money.balance(to);
    let client = account(env, borrower);
    client.submit(
        &client.address,
        to,
        &vec![env, request(WITHDRAW_COLLATERAL, &token, amount)],
    );
    if money.balance(to) - before != amount {
        panic_with_error!(env, Error::NotEnoughCollateral);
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

fn request(request_type: u32, token: &Address, amount: i128) -> Request {
    Request {
        request_type,
        address: token.clone(),
        amount,
    }
}

fn reserve(env: &Env, token: &Address) -> Reserve {
    blend::Client::new(env, &addr(env, &Key::Blend)).get_reserve(token)
}

fn guard(env: &Env) -> GuardClient<'_> {
    GuardClient::new(env, &addr(env, &Key::Guard))
}

fn account<'a>(env: &Env, borrower: &Address) -> AccountClient<'a> {
    AccountClient::new(env, &Adapter::account(env.clone(), borrower.clone()))
}

/// Every borrower gets their own account address.
fn salt(env: &Env, borrower: &Address) -> BytesN<32> {
    env.crypto().sha256(&borrower.to_xdr(env)).to_bytes()
}

fn addr(env: &Env, key: &Key) -> Address {
    env.storage().instance().get(key).unwrap()
}

fn bump(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(30 * DAY_IN_LEDGERS, 90 * DAY_IN_LEDGERS);
}

fn require_repaid(env: &Env, borrower: &Address) -> Position {
    let p = Adapter::position(env.clone(), borrower.clone());
    if p.debt > 0 {
        panic_with_error!(env, Error::DebtNotRepaid);
    }
    if p.collateral == 0 {
        panic_with_error!(env, Error::NoLoan);
    }
    p
}

fn require_positive(env: &Env, amount: i128) {
    if amount <= 0 {
        panic_with_error!(env, Error::InvalidAmount);
    }
}

#[cfg(test)]
mod test;
