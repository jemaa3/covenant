//! A deliberately small lending pool: one lender, one loan per borrower, a
//! fixed collateral price and simple interest. It exists to show the Covenant
//! guard working; a production pool would need an oracle and liquidations.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error,
    token::{StellarAssetClient, TokenClient},
    Address, Env,
};

const BPS: i128 = 10_000;
const DAY_SECS: u64 = 86_400;
const DAYS_IN_YEAR: i128 = 365;
/// Extra collateral a buyer gets for clearing an overdue loan: 5%.
const BUYER_BONUS_BPS: i128 = 500;
/// Fixed-point scale of `Terms::price`.
pub const PRICE_SCALE: i128 = 10_000_000;

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 90 * DAY_IN_LEDGERS;

#[contractclient(name = "GuardClient")]
pub trait GuardInterface {
    fn can_lend(env: Env, pool: Address) -> bool;
    fn open_loan(env: Env, pool: Address, borrower: Address, principal: i128);
    fn record_payment(env: Env, pool: Address, borrower: Address, principal_left: i128);
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidAmount = 101,
    /// The guard doesn't allow this pool to open loans.
    LendingClosed = 102,
    /// The guard no longer controls the token, so collateral isn't protected.
    GuardNotInControl = 103,
    LoanExists = 104,
    NoLoan = 105,
    TooLittleCollateral = 106,
    DebtNotRepaid = 107,
    NotDueYet = 108,
    InvalidTerms = 109,
    /// The pool holds fewer tokens than it owes to earlier borrowers.
    CollateralMissing = 110,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Terms {
    /// Dollars per collateral token, scaled by `PRICE_SCALE`.
    pub price: i128,
    /// Largest loan as a share of collateral value, in basis points.
    pub max_ltv_bps: u32,
    /// Simple yearly interest, in basis points.
    pub interest_bps: u32,
    /// Seconds until a loan is due.
    pub term_secs: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Loan {
    pub collateral: i128,
    /// Zero once repaid.
    pub principal: i128,
    /// Interest is charged for every day started since then. A part payment
    /// moves it to the end of the days already paid for.
    pub interest_from: u64,
    pub due_at: u64,
}

#[contracttype]
enum Key {
    Lender,
    Guard,
    Collateral,
    Cash,
    Terms,
    /// Total principal lent out.
    Outstanding,
    /// Total collateral recorded for all borrowers.
    Pledged,
    Loan(Address),
}

#[contractevent]
pub struct Borrowed {
    #[topic]
    pub borrower: Address,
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

#[contractevent]
pub struct Defaulted {
    #[topic]
    pub borrower: Address,
    pub collateral: i128,
}

#[contractevent]
pub struct DefaultSold {
    #[topic]
    pub borrower: Address,
    pub buyer: Address,
    pub paid: i128,
    pub collateral: i128,
}

#[contract]
pub struct Pool;

#[contractimpl]
impl Pool {
    pub fn __constructor(
        env: Env,
        lender: Address,
        guard: Address,
        collateral: Address,
        cash: Address,
        terms: Terms,
    ) {
        if terms.price <= 0
            || terms.max_ltv_bps == 0
            || i128::from(terms.max_ltv_bps) > BPS
            || terms.term_secs == 0
        {
            panic_with_error!(&env, Error::InvalidTerms);
        }
        let s = env.storage().instance();
        s.set(&Key::Lender, &lender);
        s.set(&Key::Guard, &guard);
        s.set(&Key::Collateral, &collateral);
        s.set(&Key::Cash, &cash);
        s.set(&Key::Terms, &terms);
        s.set(&Key::Outstanding, &0i128);
        s.set(&Key::Pledged, &0i128);
    }

    /// The lender adds money to lend.
    pub fn fund(env: Env, amount: i128) {
        let lender = lender_only(&env);
        require_positive(&env, amount);
        cash(&env).transfer(&lender, env.current_contract_address(), &amount);
    }

    /// The lender takes out money that isn't lent.
    pub fn withdraw(env: Env, amount: i128) {
        let lender = lender_only(&env);
        require_positive(&env, amount);
        cash(&env).transfer(&env.current_contract_address(), &lender, &amount);
    }

    pub fn borrow(env: Env, borrower: Address, collateral: i128, principal: i128) {
        borrower.require_auth();
        bump(&env);
        require_positive(&env, collateral);
        require_positive(&env, principal);

        let pool = env.current_contract_address();
        let guard = addr(&env, &Key::Guard);
        let token = addr(&env, &Key::Collateral);
        if StellarAssetClient::new(&env, &token).admin() != guard {
            panic_with_error!(&env, Error::GuardNotInControl);
        }
        if !GuardClient::new(&env, &guard).can_lend(&pool) {
            panic_with_error!(&env, Error::LendingClosed);
        }
        if find_loan(&env, &borrower).is_some() {
            panic_with_error!(&env, Error::LoanExists);
        }
        // Between `remove_pool` and a later `approve_pool` the issuer can take
        // debt-free tokens from here. Without this check, the next borrower's
        // collateral would pay for the missing ones.
        let fund = TokenClient::new(&env, &token);
        if fund.balance(&pool) < Self::pledged(env.clone()) {
            panic_with_error!(&env, Error::CollateralMissing);
        }
        let terms = Self::terms(env.clone());
        let limit = collateral * terms.price / PRICE_SCALE * i128::from(terms.max_ltv_bps) / BPS;
        if principal > limit {
            panic_with_error!(&env, Error::TooLittleCollateral);
        }

        let now = env.ledger().timestamp();
        save_loan(
            &env,
            &borrower,
            &Loan {
                collateral,
                principal,
                interest_from: now,
                due_at: now + terms.term_secs,
            },
        );
        add(&env, &Key::Outstanding, principal);
        add(&env, &Key::Pledged, collateral);
        fund.transfer(&borrower, &pool, &collateral);
        cash(&env).transfer(&pool, &borrower, &principal);
        GuardClient::new(&env, &guard).open_loan(&pool, &borrower, &principal);
        Borrowed {
            borrower,
            collateral,
            principal,
        }
        .publish(&env);
    }

    /// Pays off a loan in full. Anyone may pay. Collateral stays here until
    /// `withdraw_collateral`. Returns the amount paid.
    pub fn repay(env: Env, payer: Address, borrower: Address) -> i128 {
        payer.require_auth();
        let amount = pay_off(&env, &payer, &borrower);
        record_payment(&env, &borrower, 0);
        amount
    }

    /// Pays part of a loan: first the interest, then the principal. It must be
    /// more than the interest and less than the whole debt. The due date stays
    /// the same. Returns the principal that's left.
    pub fn repay_part(env: Env, payer: Address, borrower: Address, amount: i128) -> i128 {
        payer.require_auth();
        bump(&env);
        let mut loan = require_open(&env, &borrower);
        let owed = owed(&env, &loan);
        if amount <= owed - loan.principal || amount >= owed {
            panic_with_error!(&env, Error::InvalidAmount);
        }
        let left = owed - amount;
        add(&env, &Key::Outstanding, left - loan.principal);
        loan.interest_from += days_charged(&env, &loan) * DAY_SECS;
        loan.principal = left;
        save_loan(&env, &borrower, &loan);
        cash(&env).transfer(&payer, env.current_contract_address(), &amount);
        record_payment(&env, &borrower, left);
        Repaid {
            borrower,
            payer,
            amount,
        }
        .publish(&env);
        left
    }

    /// The same as `repay`, for the guard while it seizes. The guard keeps its
    /// own record, so this doesn't call it back.
    pub fn settle(env: Env, payer: Address, borrower: Address) -> i128 {
        addr(&env, &Key::Guard).require_auth();
        pay_off(&env, &payer, &borrower)
    }

    /// Returns collateral to a borrower who owes nothing.
    pub fn withdraw_collateral(env: Env, borrower: Address) {
        borrower.require_auth();
        let loan = require_repaid(&env, &borrower);
        remove_loan(&env, &borrower);
        add(&env, &Key::Pledged, -loan.collateral);
        collateral(&env).transfer(&env.current_contract_address(), &borrower, &loan.collateral);
    }

    /// Clears an overdue loan. Anyone may pay the lender in full and take
    /// collateral worth the debt plus a small bonus. Whatever is left stays
    /// the borrower's. The lender gets money without ever holding the tokens,
    /// so there is no moment when the issuer could take them for free.
    /// Returns the amount of collateral sold.
    pub fn buy_defaulted(env: Env, buyer: Address, borrower: Address) -> i128 {
        buyer.require_auth();
        bump(&env);
        let mut loan = require_overdue(&env, &borrower);
        let paid = owed(&env, &loan);
        let price = Self::terms(env.clone()).price;
        let worth = paid * (BPS + BUYER_BONUS_BPS) * PRICE_SCALE / (BPS * price);
        let sold = worth.min(loan.collateral);

        add(&env, &Key::Outstanding, -loan.principal);
        add(&env, &Key::Pledged, -sold);
        loan.principal = 0;
        loan.collateral -= sold;
        if loan.collateral == 0 {
            remove_loan(&env, &borrower);
        } else {
            save_loan(&env, &borrower, &loan);
        }
        let pool = env.current_contract_address();
        cash(&env).transfer(&buyer, &pool, &paid);
        collateral(&env).transfer(&pool, &buyer, &sold);
        record_payment(&env, &borrower, 0);
        DefaultSold {
            borrower,
            buyer,
            paid,
            collateral: sold,
        }
        .publish(&env);
        sold
    }

    /// The lender's other choice for an overdue loan: keep the collateral.
    /// Tokens in the lender's own wallet are no longer protected, so
    /// `buy_defaulted` is safer when the issuer can seize.
    pub fn claim_default(env: Env, borrower: Address) {
        let lender = lender_only(&env);
        let loan = require_overdue(&env, &borrower);
        remove_loan(&env, &borrower);
        add(&env, &Key::Outstanding, -loan.principal);
        add(&env, &Key::Pledged, -loan.collateral);
        collateral(&env).transfer(&env.current_contract_address(), &lender, &loan.collateral);
        record_payment(&env, &borrower, 0);
        Defaulted {
            borrower,
            collateral: loan.collateral,
        }
        .publish(&env);
    }

    /// Called by the guard just before it seizes `amount`. Only works when the
    /// borrower owes nothing.
    pub fn release_to_guard(env: Env, borrower: Address, amount: i128) {
        addr(&env, &Key::Guard).require_auth();
        require_positive(&env, amount);
        let mut loan = require_repaid(&env, &borrower);
        if amount > loan.collateral {
            panic_with_error!(&env, Error::InvalidAmount);
        }
        add(&env, &Key::Pledged, -amount);
        loan.collateral -= amount;
        if loan.collateral == 0 {
            remove_loan(&env, &borrower);
        } else {
            save_loan(&env, &borrower, &loan);
        }
    }

    pub fn guard(env: Env) -> Address {
        addr(&env, &Key::Guard)
    }

    /// This pool keeps the tokens and the money itself.
    pub fn vault(env: Env) -> Address {
        env.current_contract_address()
    }

    pub fn cash(env: Env) -> Address {
        addr(&env, &Key::Cash)
    }

    pub fn debt(env: Env, borrower: Address) -> i128 {
        find_loan(&env, &borrower).map_or(0, |l| owed(&env, &l))
    }

    pub fn outstanding(env: Env) -> i128 {
        env.storage().instance().get(&Key::Outstanding).unwrap()
    }

    /// Collateral recorded for all borrowers together.
    pub fn pledged(env: Env) -> i128 {
        env.storage().instance().get(&Key::Pledged).unwrap()
    }

    pub fn loan(env: Env, borrower: Address) -> Option<Loan> {
        find_loan(&env, &borrower)
    }

    pub fn terms(env: Env) -> Terms {
        env.storage().instance().get(&Key::Terms).unwrap()
    }
}

/// Principal plus simple interest for every started day, rounded up in the
/// lender's favour. Charging by the day keeps the amount still while a payer
/// signs: a signature covers an exact transfer amount, so interest that moved
/// every second would make most repayments fail.
fn owed(env: &Env, loan: &Loan) -> i128 {
    let rate = i128::from(Pool::terms(env.clone()).interest_bps);
    let days = i128::from(days_charged(env, loan));
    let scale = BPS * DAYS_IN_YEAR;
    loan.principal + (loan.principal * rate * days + scale - 1) / scale
}

/// Days started since `interest_from`. None while a part payment has already
/// covered today.
fn days_charged(env: &Env, loan: &Loan) -> u64 {
    match env.ledger().timestamp().checked_sub(loan.interest_from) {
        Some(secs) => secs / DAY_SECS + 1,
        None => 0,
    }
}

fn pay_off(env: &Env, payer: &Address, borrower: &Address) -> i128 {
    bump(env);
    let mut loan = require_open(env, borrower);
    let amount = owed(env, &loan);
    add(env, &Key::Outstanding, -loan.principal);
    loan.principal = 0;
    save_loan(env, borrower, &loan);
    cash(env).transfer(payer, env.current_contract_address(), &amount);
    Repaid {
        borrower: borrower.clone(),
        payer: payer.clone(),
        amount,
    }
    .publish(env);
    amount
}

/// Tells the guard what is left of a loan.
fn record_payment(env: &Env, borrower: &Address, principal_left: i128) {
    GuardClient::new(env, &addr(env, &Key::Guard)).record_payment(
        &env.current_contract_address(),
        borrower,
        &principal_left,
    );
}

fn addr(env: &Env, key: &Key) -> Address {
    env.storage().instance().get(key).unwrap()
}

fn cash(env: &Env) -> TokenClient<'_> {
    TokenClient::new(env, &addr(env, &Key::Cash))
}

fn collateral(env: &Env) -> TokenClient<'_> {
    TokenClient::new(env, &addr(env, &Key::Collateral))
}

fn bump(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn lender_only(env: &Env) -> Address {
    bump(env);
    let lender = addr(env, &Key::Lender);
    lender.require_auth();
    lender
}

fn find_loan(env: &Env, borrower: &Address) -> Option<Loan> {
    env.storage().persistent().get(&Key::Loan(borrower.clone()))
}

fn require_loan(env: &Env, borrower: &Address) -> Loan {
    find_loan(env, borrower).unwrap_or_else(|| panic_with_error!(env, Error::NoLoan))
}

fn require_repaid(env: &Env, borrower: &Address) -> Loan {
    let loan = require_loan(env, borrower);
    if loan.principal > 0 {
        panic_with_error!(env, Error::DebtNotRepaid);
    }
    loan
}

fn require_open(env: &Env, borrower: &Address) -> Loan {
    let loan = require_loan(env, borrower);
    if loan.principal == 0 {
        panic_with_error!(env, Error::NoLoan);
    }
    loan
}

fn require_overdue(env: &Env, borrower: &Address) -> Loan {
    let loan = require_open(env, borrower);
    if env.ledger().timestamp() < loan.due_at {
        panic_with_error!(env, Error::NotDueYet);
    }
    loan
}

fn save_loan(env: &Env, borrower: &Address, loan: &Loan) {
    let key = Key::Loan(borrower.clone());
    let s = env.storage().persistent();
    s.set(&key, loan);
    s.extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn remove_loan(env: &Env, borrower: &Address) {
    env.storage()
        .persistent()
        .remove(&Key::Loan(borrower.clone()));
}

fn add(env: &Env, total: &Key, change: i128) {
    let s = env.storage().instance();
    let now: i128 = s.get(total).unwrap();
    s.set(total, &(now + change));
}

fn require_positive(env: &Env, amount: i128) {
    if amount <= 0 {
        panic_with_error!(env, Error::InvalidAmount);
    }
}
