//! Covenant guard: the administrator of a Stellar Asset Contract (SAC).
//!
//! The issuer hands its token powers to this contract and locks its original
//! key. From then on it can still seize tokens, but tokens pledged to an
//! approved lending pool can only be seized by repaying the lender in the same
//! transaction.
//!
//! The guard keeps its own record of every loan. A pool can't invent, inflate
//! or hide a debt when the issuer settles, and it can't change its code
//! unnoticed.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error,
    token::{StellarAssetClient, TokenClient},
    Address, BytesN, Env, Executable, Map,
};

/// Upper bound on registered pools, so every check has a bounded cost.
pub const MAX_POOLS: u32 = 10;

const BPS: i128 = 10_000;
const DAY_SECS: u64 = 86_400;
const DAYS_IN_YEAR: i128 = 365;

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 90 * DAY_IN_LEDGERS;

/// What the guard needs from a lending pool, or from an adapter in front of
/// one. The issuer should review a pool's code before approving it.
///
/// A pool must call `open_loan` when it lends and `record_payment` when a loan
/// shrinks or closes, except inside `settle`: the guard updates its own record
/// there, and Soroban doesn't let a contract be called back while it's running.
#[contractclient(name = "PoolClient")]
pub trait PledgePool {
    /// The guard this pool answers to.
    fn guard(env: Env) -> Address;
    /// Where the pledged tokens and the lenders' money are kept.
    fn vault(env: Env) -> Address;
    /// The token that is lent.
    fn cash(env: Env) -> Address;
    /// Everything `borrower` owes right now, interest included.
    fn debt(env: Env, borrower: Address) -> i128;
    /// Pays off `borrower`'s whole debt from `payer`. Guard only. Returns the
    /// amount paid.
    fn settle(env: Env, payer: Address, borrower: Address) -> i128;
    /// Moves `amount` of `borrower`'s debt-free collateral to the pool's own
    /// address, for the guard to take. Guard only.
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
    /// The pool answers to a different guard.
    WrongGuard = 13,
    /// The pool's code is not the code the issuer approved.
    PoolCodeChanged = 14,
    LoanAlreadyRecorded = 15,
    /// The pool reports a debt that was never recorded here.
    DebtNotRecorded = 16,
    /// The pool reports more than the recorded loan could have grown to.
    DebtAboveRecord = 17,
    /// The pool reports less than the recorded principal.
    DebtBelowRecord = 18,
    /// The repayment didn't reach the place where lenders' money is kept.
    LenderNotPaid = 19,
    NoLoanRecorded = 20,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Exit {
    pub new_admin: Address,
    /// Unix time from which the exit can be finished.
    pub ready_at: u64,
}

/// What the guard remembers about an approved pool. Everything except `open`
/// and `loans` is fixed at approval.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PoolInfo {
    /// Whether it may open new loans.
    pub open: bool,
    /// Loans recorded and not yet closed.
    pub loans: u32,
    /// Hash of the code the issuer approved.
    pub code: BytesN<32>,
    /// Where the pledged tokens and the lenders' money are kept. The pool
    /// itself, or the lending protocol behind an adapter.
    pub vault: Address,
    /// The token that is lent.
    pub cash: Address,
    /// The highest yearly interest the issuer agrees to pay, in basis points.
    pub max_interest_bps: u32,
}

/// The guard's own record of a loan.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LoanRecord {
    /// What is left of the principal.
    pub principal: i128,
    pub opened_at: u64,
}

#[contracttype]
enum Key {
    Issuer,
    Token,
    NoticeSecs,
    /// Pool address -> `PoolInfo`.
    Pools,
    Exit,
    /// (pool, borrower) -> `LoanRecord`.
    Loan(Address, Address),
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

/// `principal` is what is left. Zero means the loan is closed.
#[contractevent]
pub struct LoanRecorded {
    #[topic]
    pub pool: Address,
    #[topic]
    pub borrower: Address,
    pub principal: i128,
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
        s.set(&Key::Pools, &Map::<Address, PoolInfo>::new(&env));
    }

    // --- Issuer powers -----------------------------------------------------

    pub fn mint(env: Env, to: Address, amount: i128) {
        issuer_only(&env);
        token(&env).mint(&to, &amount);
    }

    /// Seizes tokens nobody has lent against. Refused for a lending pool and
    /// for the vault behind it.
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
        let mut info = pool_info(&env, &pool);
        let client = PoolClient::new(&env, &pool);
        let owed = client.debt(&borrower);
        let repaid = match find_loan(&env, &pool, &borrower) {
            None if owed != 0 => panic_with_error!(&env, Error::DebtNotRecorded),
            // Already repaid. The tokens are the borrower's, and free to seize.
            None => 0,
            Some(loan) => {
                require_honest_debt(&env, &info, &loan, owed);
                if owed > max_repayment {
                    panic_with_error!(&env, Error::RepaymentTooHigh);
                }
                let cash = TokenClient::new(&env, &info.cash);
                let before = cash.balance(&info.vault);
                let repaid = client.settle(&issuer, &borrower);
                if repaid > max_repayment {
                    panic_with_error!(&env, Error::RepaymentTooHigh);
                }
                // Don't take the pool's word for it: count the money.
                let received = cash.balance(&info.vault) - before;
                if repaid < loan.principal || received < repaid {
                    panic_with_error!(&env, Error::LenderNotPaid);
                }
                if client.debt(&borrower) != 0 {
                    panic_with_error!(&env, Error::DebtNotCleared);
                }
                set_principal(&env, &pool, &mut info, &borrower, loan, 0);
                repaid
            }
        };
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

    /// Starts protecting a pool. Its code, its vault and its money token are
    /// fixed from here on. An address that isn't a pool for this guard is
    /// refused.
    ///
    /// `max_interest_bps` is the highest yearly interest the issuer agrees to
    /// pay when it settles a loan. Above it the tokens can't be seized until
    /// the borrower repays, so lenders should check that it's high enough.
    pub fn approve_pool(env: Env, pool: Address, max_interest_bps: u32) {
        issuer_only(&env);
        let mut all = pools(&env);
        if all.contains_key(pool.clone()) {
            panic_with_error!(&env, Error::PoolAlreadyApproved);
        }
        if all.len() >= MAX_POOLS {
            panic_with_error!(&env, Error::TooManyPools);
        }
        let client = PoolClient::new(&env, &pool);
        // A pool can only lend through its guard, so a pool that names this one
        // has no loans we don't know about.
        if client.guard() != env.current_contract_address() {
            panic_with_error!(&env, Error::WrongGuard);
        }
        let Some(code) = code_of(&pool) else {
            panic_with_error!(&env, Error::PoolCodeChanged)
        };
        all.set(
            pool.clone(),
            PoolInfo {
                open: true,
                loans: 0,
                code,
                vault: client.vault(),
                cash: client.cash(),
                max_interest_bps,
            },
        );
        save_pools(&env, &all);
        pool_changed(&env, pool, true, true);
    }

    /// Stops new loans. Existing loans stay protected.
    pub fn close_pool(env: Env, pool: Address) {
        issuer_only(&env);
        let mut info = pool_info(&env, &pool);
        info.open = false;
        save_pool(&env, &pool, &info);
        pool_changed(&env, pool, true, false);
    }

    /// Ends a closed pool's protection, once every recorded loan is closed.
    pub fn remove_pool(env: Env, pool: Address) {
        issuer_only(&env);
        let info = pool_info(&env, &pool);
        if info.open {
            panic_with_error!(&env, Error::PoolStillOpen);
        }
        require_no_loans(&env, &info);
        let mut all = pools(&env);
        all.remove(pool.clone());
        save_pools(&env, &all);
        pool_changed(&env, pool, false, false);
    }

    // --- Loan records, written by approved pools -------------------------------

    /// Records a new loan. The pool calls this while lending. The borrower must
    /// have signed, so a pool can't record a loan nobody took.
    pub fn open_loan(env: Env, pool: Address, borrower: Address, principal: i128) {
        pool.require_auth();
        borrower.require_auth();
        require_positive(&env, principal);
        let mut info = pool_info(&env, &pool);
        require_same_code(&env, &pool, &info);
        if !Self::can_lend(env.clone(), pool.clone()) {
            panic_with_error!(&env, Error::PoolNotApproved);
        }
        if find_loan(&env, &pool, &borrower).is_some() {
            panic_with_error!(&env, Error::LoanAlreadyRecorded);
        }
        info.loans += 1;
        let loan = LoanRecord {
            principal,
            opened_at: env.ledger().timestamp(),
        };
        set_principal(&env, &pool, &mut info, &borrower, loan, principal);
    }

    /// Lowers a recorded loan to `principal_left`. Zero closes it. A pool whose
    /// code has changed can't do this, so it can't drop its loans' protection.
    pub fn record_payment(env: Env, pool: Address, borrower: Address, principal_left: i128) {
        pool.require_auth();
        let mut info = pool_info(&env, &pool);
        require_same_code(&env, &pool, &info);
        let Some(loan) = find_loan(&env, &pool, &borrower) else {
            panic_with_error!(&env, Error::NoLoanRecorded)
        };
        if principal_left < 0 || principal_left > loan.principal {
            panic_with_error!(&env, Error::InvalidAmount);
        }
        set_principal(&env, &pool, &mut info, &borrower, loan, principal_left);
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
        // Uses the guard's own records, so a broken pool can't get in the way.
        for (_, info) in pools(&env).iter() {
            require_no_loans(&env, &info);
        }
        env.storage().instance().remove(&Key::Exit);
        token(&env).set_admin(&e.new_admin);
        ExitFinished {
            new_admin: e.new_admin,
        }
        .publish(&env);
    }

    // --- Views -------------------------------------------------------------------

    /// Whether `pool` may open new loans: it's approved and open, it still runs
    /// the approved code, the issuer isn't leaving, and this guard really
    /// controls the token.
    pub fn can_lend(env: Env, pool: Address) -> bool {
        let Some(info) = pools(&env).get(pool.clone()) else {
            return false;
        };
        info.open
            && exit(&env).is_none()
            && code_of(&pool) == Some(info.code)
            && token(&env).admin() == env.current_contract_address()
    }

    /// Whether `holder` is an approved pool, or the vault behind one.
    pub fn is_protected(env: Env, holder: Address) -> bool {
        pools(&env)
            .iter()
            .any(|(pool, info)| pool == holder || info.vault == holder)
    }

    pub fn pool(env: Env, pool: Address) -> Option<PoolInfo> {
        pools(&env).get(pool)
    }

    pub fn loan(env: Env, pool: Address, borrower: Address) -> Option<LoanRecord> {
        find_loan(&env, &pool, &borrower)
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

fn pools(env: &Env) -> Map<Address, PoolInfo> {
    env.storage().instance().get(&Key::Pools).unwrap()
}

fn save_pools(env: &Env, all: &Map<Address, PoolInfo>) {
    env.storage().instance().set(&Key::Pools, all);
}

fn pool_info(env: &Env, pool: &Address) -> PoolInfo {
    pools(env)
        .get(pool.clone())
        .unwrap_or_else(|| panic_with_error!(env, Error::PoolNotApproved))
}

fn save_pool(env: &Env, pool: &Address, info: &PoolInfo) {
    let mut all = pools(env);
    all.set(pool.clone(), info.clone());
    save_pools(env, &all);
}

fn code_of(contract: &Address) -> Option<BytesN<32>> {
    match contract.executable() {
        Some(Executable::Wasm(hash)) => Some(hash),
        _ => None,
    }
}

fn find_loan(env: &Env, pool: &Address, borrower: &Address) -> Option<LoanRecord> {
    let key = Key::Loan(pool.clone(), borrower.clone());
    env.storage().persistent().get(&key)
}

/// Saves what is left of a loan, or closes it when nothing is.
fn set_principal(
    env: &Env,
    pool: &Address,
    info: &mut PoolInfo,
    borrower: &Address,
    mut loan: LoanRecord,
    principal: i128,
) {
    let s = env.storage().persistent();
    let key = Key::Loan(pool.clone(), borrower.clone());
    if principal == 0 {
        s.remove(&key);
        info.loans -= 1;
    } else {
        loan.principal = principal;
        s.set(&key, &loan);
        s.extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    }
    save_pool(env, pool, info);
    LoanRecorded {
        pool: pool.clone(),
        borrower: borrower.clone(),
        principal,
    }
    .publish(env);
}

/// A true debt lies between the recorded principal and the most that principal
/// could have grown to at the interest the issuer agreed to.
fn require_honest_debt(env: &Env, info: &PoolInfo, loan: &LoanRecord, owed: i128) {
    if owed < loan.principal {
        panic_with_error!(env, Error::DebtBelowRecord);
    }
    // One day more than have started, to allow for a pool's rounding.
    let days = i128::from((env.ledger().timestamp() - loan.opened_at) / DAY_SECS + 2);
    let growth = loan.principal * i128::from(info.max_interest_bps) * days;
    if owed > loan.principal + growth / (BPS * DAYS_IN_YEAR) + 1 {
        panic_with_error!(env, Error::DebtAboveRecord);
    }
}

fn require_same_code(env: &Env, pool: &Address, info: &PoolInfo) {
    if code_of(pool).as_ref() != Some(&info.code) {
        panic_with_error!(env, Error::PoolCodeChanged);
    }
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
    if Guard::is_protected(env.clone(), holder.clone()) {
        panic_with_error!(env, Error::CollateralPledged);
    }
}

fn require_no_loans(env: &Env, info: &PoolInfo) {
    if info.loans > 0 {
        panic_with_error!(env, Error::LoansOutstanding);
    }
}

#[cfg(test)]
mod test;
