//! Covenant guard: the administrator of a Stellar Asset Contract (SAC).
//!
//! The issuer hands its token powers to this contract and locks its original
//! key. From then on it can still seize tokens, but tokens pledged to an
//! approved lending pool can only be seized by repaying the lender in the same
//! transaction.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, token::StellarAssetClient, Address, Env, Map,
};

/// Upper bound on registered pools, so `finish_exit` has a bounded cost.
pub const MAX_POOLS: u32 = 10;

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 90 * DAY_IN_LEDGERS;

/// What the guard needs from a lending pool. The issuer must review a pool's
/// code before approving it: the guard believes the debt the pool reports.
#[contractclient(name = "PoolClient")]
pub trait PledgePool {
    /// Total principal currently lent out.
    fn outstanding(env: Env) -> i128;
    /// Everything `borrower` owes right now, interest included.
    fn debt(env: Env, borrower: Address) -> i128;
    /// Pays off `borrower`'s whole debt from `payer`. Returns the amount paid.
    fn repay(env: Env, payer: Address, borrower: Address) -> i128;
    /// Removes `amount` from `borrower`'s debt-free collateral. Guard only.
    fn release_to_guard(env: Env, borrower: Address, amount: i128);
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// These tokens back a loan. Use `repay_and_seize`.
    CollateralPledged = 1,
    /// The debt is larger than the issuer agreed to pay.
    RepaymentTooHigh = 2,
    PoolNotApproved = 3,
    PoolAlreadyApproved = 4,
    TooManyPools = 5,
    /// Loans are still open.
    LoansOutstanding = 6,
    /// Call `close_pool` first.
    PoolStillOpen = 7,
    NoExitProposed = 8,
    ExitAlreadyProposed = 9,
    NoticeNotOver = 10,
    InvalidAmount = 11,
    /// The pool took the repayment but still reports a debt.
    DebtNotCleared = 12,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Exit {
    pub new_admin: Address,
    /// Unix time from which the exit can be finished.
    pub ready_at: u64,
}

#[contracttype]
enum Key {
    Issuer,
    Token,
    NoticeSecs,
    /// Pool address -> whether it may open new loans.
    Pools,
    Exit,
}

#[contractevent]
pub struct Seized {
    #[topic]
    pub holder: Address,
    pub amount: i128,
}

#[contractevent]
pub struct RepaidAndSeized {
    #[topic]
    pub pool: Address,
    #[topic]
    pub borrower: Address,
    pub repaid: i128,
    pub seized: i128,
}

#[contractevent]
pub struct PoolChanged {
    #[topic]
    pub pool: Address,
    pub approved: bool,
    pub open: bool,
}

#[contractevent]
pub struct IssuerChanged {
    pub new_issuer: Address,
}

#[contractevent]
pub struct ExitProposed {
    pub new_admin: Address,
    pub ready_at: u64,
}

#[contractevent]
pub struct ExitCancelled {}

#[contractevent]
pub struct ExitFinished {
    pub new_admin: Address,
}

#[contract]
pub struct Guard;

#[contractimpl]
impl Guard {
    /// * `issuer` - the key the company uses from now on. It must not be the
    ///   token's original issuer account, because that one gets locked.
    /// * `token` - the token's SAC address.
    /// * `notice_secs` - how long the public waits between `propose_exit` and
    ///   `finish_exit`.
    pub fn __constructor(env: Env, issuer: Address, token: Address, notice_secs: u64) {
        let s = env.storage().instance();
        s.set(&Key::Issuer, &issuer);
        s.set(&Key::Token, &token);
        s.set(&Key::NoticeSecs, &notice_secs);
        s.set(&Key::Pools, &Map::<Address, bool>::new(&env));
    }

    // --- Issuer powers -----------------------------------------------------

    pub fn mint(env: Env, to: Address, amount: i128) {
        issuer_only(&env);
        token(&env).mint(&to, &amount);
    }

    /// Seizes tokens nobody has lent against. Refused for a lending pool.
    pub fn seize(env: Env, holder: Address, amount: i128) {
        issuer_only(&env);
        require_positive(&env, amount);
        require_not_pool(&env, &holder);
        token(&env).clawback(&holder, &amount);
        Seized { holder, amount }.publish(&env);
    }

    /// Repays the lender in full and seizes `amount` of the borrower's
    /// collateral, all or nothing. `max_repayment` protects the issuer from
    /// paying more than it expected. Returns the amount repaid.
    pub fn repay_and_seize(
        env: Env,
        pool: Address,
        borrower: Address,
        amount: i128,
        max_repayment: i128,
    ) -> i128 {
        let issuer = issuer_only(&env);
        require_positive(&env, amount);
        if !pools(&env).contains_key(pool.clone()) {
            panic_with_error!(&env, Error::PoolNotApproved);
        }
        let client = PoolClient::new(&env, &pool);
        let owed = client.debt(&borrower);
        if owed > max_repayment {
            panic_with_error!(&env, Error::RepaymentTooHigh);
        }
        let repaid = if owed > 0 {
            client.repay(&issuer, &borrower)
        } else {
            0
        };
        // An approved pool is reviewed code, but the lender's repayment is the
        // whole point of this contract, so check it.
        if repaid > max_repayment {
            panic_with_error!(&env, Error::RepaymentTooHigh);
        }
        if client.debt(&borrower) != 0 {
            panic_with_error!(&env, Error::DebtNotCleared);
        }
        client.release_to_guard(&borrower, &amount);
        token(&env).clawback(&pool, &amount);
        RepaidAndSeized {
            pool,
            borrower,
            repaid,
            seized: amount,
        }
        .publish(&env);
        repaid
    }

    /// Freezes or unfreezes a holder. A pool can't be frozen, since that would
    /// trap every lender's collateral.
    pub fn set_frozen(env: Env, holder: Address, frozen: bool) {
        issuer_only(&env);
        if frozen {
            require_not_pool(&env, &holder);
        }
        token(&env).set_authorized(&holder, &!frozen);
    }

    /// Moves the issuer role to a new key, which must also sign. The new key is
    /// bound by the same rules.
    pub fn change_issuer(env: Env, new_issuer: Address) {
        issuer_only(&env);
        new_issuer.require_auth();
        env.storage().instance().set(&Key::Issuer, &new_issuer);
        IssuerChanged { new_issuer }.publish(&env);
    }

    // --- Pools ---------------------------------------------------------------

    /// Starts protecting a pool. An address that can't report its loans is
    /// refused, because it would block `remove_pool` and `finish_exit` for ever.
    pub fn approve_pool(env: Env, pool: Address) {
        issuer_only(&env);
        let mut all = pools(&env);
        if all.contains_key(pool.clone()) {
            panic_with_error!(&env, Error::PoolAlreadyApproved);
        }
        if all.len() >= MAX_POOLS {
            panic_with_error!(&env, Error::TooManyPools);
        }
        require_no_loans(&env, &pool);
        all.set(pool.clone(), true);
        save_pools(&env, &all);
        pool_changed(&env, pool, true, true);
    }

    /// Stops new loans. Existing loans stay protected.
    pub fn close_pool(env: Env, pool: Address) {
        issuer_only(&env);
        let mut all = pools(&env);
        if !all.contains_key(pool.clone()) {
            panic_with_error!(&env, Error::PoolNotApproved);
        }
        all.set(pool.clone(), false);
        save_pools(&env, &all);
        pool_changed(&env, pool, true, false);
    }

    /// Ends a closed pool's protection, once every loan is repaid.
    pub fn remove_pool(env: Env, pool: Address) {
        issuer_only(&env);
        let mut all = pools(&env);
        match all.get(pool.clone()) {
            None => panic_with_error!(&env, Error::PoolNotApproved),
            Some(true) => panic_with_error!(&env, Error::PoolStillOpen),
            Some(false) => {}
        }
        require_no_loans(&env, &pool);
        all.remove(pool.clone());
        save_pools(&env, &all);
        pool_changed(&env, pool, false, false);
    }

    // --- Leaving ---------------------------------------------------------------

    /// Announces a move to `new_admin`. New loans stop at once.
    pub fn propose_exit(env: Env, new_admin: Address) {
        issuer_only(&env);
        if exit(&env).is_some() {
            panic_with_error!(&env, Error::ExitAlreadyProposed);
        }
        let notice: u64 = env.storage().instance().get(&Key::NoticeSecs).unwrap();
        let ready_at = env.ledger().timestamp() + notice;
        let e = Exit {
            new_admin: new_admin.clone(),
            ready_at,
        };
        env.storage().instance().set(&Key::Exit, &e);
        ExitProposed {
            new_admin,
            ready_at,
        }
        .publish(&env);
    }

    pub fn cancel_exit(env: Env) {
        issuer_only(&env);
        if exit(&env).is_none() {
            panic_with_error!(&env, Error::NoExitProposed);
        }
        env.storage().instance().remove(&Key::Exit);
        ExitCancelled {}.publish(&env);
    }

    /// Hands the powers over once the notice is over and no loan is open.
    pub fn finish_exit(env: Env) {
        issuer_only(&env);
        let Some(e) = exit(&env) else {
            panic_with_error!(&env, Error::NoExitProposed)
        };
        if env.ledger().timestamp() < e.ready_at {
            panic_with_error!(&env, Error::NoticeNotOver);
        }
        for (pool, _) in pools(&env).iter() {
            require_no_loans(&env, &pool);
        }
        env.storage().instance().remove(&Key::Exit);
        token(&env).set_admin(&e.new_admin);
        ExitFinished {
            new_admin: e.new_admin,
        }
        .publish(&env);
    }

    // --- Views -------------------------------------------------------------------

    /// Whether `pool` may open new loans. Pools must check this before lending.
    pub fn can_lend(env: Env, pool: Address) -> bool {
        exit(&env).is_none() && pools(&env).get(pool).unwrap_or(false)
    }

    pub fn is_protected(env: Env, holder: Address) -> bool {
        pools(&env).contains_key(holder)
    }

    pub fn issuer(env: Env) -> Address {
        env.storage().instance().get(&Key::Issuer).unwrap()
    }

    pub fn token(env: Env) -> Address {
        env.storage().instance().get(&Key::Token).unwrap()
    }

    pub fn pending_exit(env: Env) -> Option<Exit> {
        exit(&env)
    }
}

fn issuer_only(env: &Env) -> Address {
    let s = env.storage().instance();
    s.extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    let issuer: Address = s.get(&Key::Issuer).unwrap();
    issuer.require_auth();
    issuer
}

fn token(env: &Env) -> StellarAssetClient<'_> {
    let id: Address = env.storage().instance().get(&Key::Token).unwrap();
    StellarAssetClient::new(env, &id)
}

fn pools(env: &Env) -> Map<Address, bool> {
    env.storage().instance().get(&Key::Pools).unwrap()
}

fn save_pools(env: &Env, all: &Map<Address, bool>) {
    env.storage().instance().set(&Key::Pools, all);
}

fn exit(env: &Env) -> Option<Exit> {
    env.storage().instance().get(&Key::Exit)
}

fn pool_changed(env: &Env, pool: Address, approved: bool, open: bool) {
    PoolChanged {
        pool,
        approved,
        open,
    }
    .publish(env);
}

fn require_positive(env: &Env, amount: i128) {
    if amount <= 0 {
        panic_with_error!(env, Error::InvalidAmount);
    }
}

fn require_not_pool(env: &Env, holder: &Address) {
    if pools(env).contains_key(holder.clone()) {
        panic_with_error!(env, Error::CollateralPledged);
    }
}

fn require_no_loans(env: &Env, pool: &Address) {
    if PoolClient::new(env, pool).outstanding() > 0 {
        panic_with_error!(env, Error::LoansOutstanding);
    }
}

#[cfg(test)]
mod test;
