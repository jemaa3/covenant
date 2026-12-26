extern crate std;

use crate::{Error, Guard, GuardClient};
use covenant_pool::{Error as PoolError, Pool, PoolClient, Terms, PRICE_SCALE};
use soroban_sdk::{
    testutils::{Address as _, IssuerFlags, Ledger as _, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    Address, Env, IntoVal,
};

const ONE: i128 = 10_000_000;
const NOTICE: u64 = 7 * 86_400;
const TERM: u64 = 30 * 86_400;
const YEAR: u64 = 31_536_000;
/// The most yearly interest the issuer agrees to pay: 120%.
const MAX_RATE: u32 = 12_000;

/// A fund token under a guard, and a pool that lent the borrower $700 against
/// 1,000 tokens worth $1 each.
struct World {
    env: Env,
    issuer: Address,
    lender: Address,
    borrower: Address,
    guard: GuardClient<'static>,
    pool: PoolClient<'static>,
    fund: TokenClient<'static>,
    usd: TokenClient<'static>,
}

fn world(interest_bps: u32) -> World {
    let env = Env::default();
    env.mock_all_auths();
    let [issuer, lender, borrower, old_key, usd_issuer] =
        core::array::from_fn(|_| Address::generate(&env));

    let fund_sac = env.register_stellar_asset_contract_v2(old_key);
    fund_sac.issuer().set_flag(IssuerFlags::RevocableFlag);
    fund_sac.issuer().set_flag(IssuerFlags::ClawbackEnabledFlag);
    let (fund_id, usd_id) = (
        fund_sac.address(),
        env.register_stellar_asset_contract_v2(usd_issuer).address(),
    );

    let guard_id = env.register(Guard, (&issuer, &fund_id, NOTICE));
    let guard = GuardClient::new(&env, &guard_id);
    StellarAssetClient::new(&env, &fund_id).set_admin(&guard_id);

    let terms = Terms {
        price: PRICE_SCALE,
        max_ltv_bps: 7_000,
        interest_bps,
        term_secs: TERM,
    };
    let pool_id = env.register(Pool, (&lender, &guard_id, &fund_id, &usd_id, terms));
    let pool = PoolClient::new(&env, &pool_id);
    crate::pretend_built(&env, &guard_id, &pool_id);
    guard.approve_pool(&pool_id, &MAX_RATE);
    guard.mint(&borrower, &(1_500 * ONE));
    let mint = StellarAssetClient::new(&env, &usd_id);
    mint.mint(&lender, &(5_000 * ONE));
    mint.mint(&issuer, &(5_000 * ONE));
    pool.fund(&(1_000 * ONE));
    pool.borrow(&borrower, &(1_000 * ONE), &(700 * ONE));
    World {
        fund: TokenClient::new(&env, &fund_id),
        usd: TokenClient::new(&env, &usd_id),
        env,
        issuer,
        lender,
        borrower,
        guard,
        pool,
    }
}

/// Approves a pool that runs as Rust, as if the guard had built it.
fn adopt(w: &World, pool: &Address, max_rate: u32) {
    crate::pretend_built(&w.env, &w.guard.address, pool);
    w.guard.approve_pool(pool, &max_rate);
}

fn wait(w: &World, secs: u64) {
    w.env.ledger().with_mut(|l| l.timestamp += secs);
}

macro_rules! refused {
    ($call:expr, $err:expr) => {
        assert_eq!($call.unwrap_err().unwrap(), $err.into())
    };
}

// After the macro, so they can use it.
mod attacks;
mod built_here;
mod liars;
mod loans;
mod part_payments;
mod random;

#[test]
fn seizing_pledged_collateral_is_refused() {
    let w = world(0);
    refused!(
        w.guard.try_seize(&w.pool.address, &ONE),
        Error::CollateralPledged
    );
    assert_eq!(w.fund.balance(&w.pool.address), 1_000 * ONE);
}

#[test]
fn repaying_first_allows_the_seizure() {
    let w = world(0);
    let paid = w
        .guard
        .repay_and_seize(&w.pool.address, &w.borrower, &(1_000 * ONE), &(700 * ONE));
    assert_eq!(paid, 700 * ONE);
    assert_eq!(w.usd.balance(&w.pool.address), 1_000 * ONE);
    assert_eq!(w.usd.balance(&w.issuer), 4_300 * ONE);
    assert_eq!(w.fund.balance(&w.pool.address), 0);
    assert_eq!(w.pool.outstanding(), 0);
    assert_eq!(w.pool.loan(&w.borrower), None);
}

#[test]
fn issuer_pays_interest_too() {
    let w = world(1_000); // 10% a year
    wait(&w, YEAR - 1);
    refused!(
        w.guard
            .try_repay_and_seize(&w.pool.address, &w.borrower, &ONE, &(700 * ONE)),
        Error::RepaymentTooHigh
    );
    let paid = w
        .guard
        .repay_and_seize(&w.pool.address, &w.borrower, &ONE, &(770 * ONE));
    assert_eq!(paid, 770 * ONE);
}

#[test]
fn debt_only_changes_once_a_day() {
    let w = world(1_000);
    let first_day = w.pool.debt(&w.borrower);
    assert!(first_day > 700 * ONE);
    wait(&w, 86_399);
    assert_eq!(w.pool.debt(&w.borrower), first_day);
    wait(&w, 1);
    assert!(w.pool.debt(&w.borrower) > first_day);
}

#[test]
fn a_failed_seizure_moves_no_money() {
    let w = world(0);
    let too_much = 1_000 * ONE + 1;
    assert!(w
        .guard
        .try_repay_and_seize(&w.pool.address, &w.borrower, &too_much, &(700 * ONE))
        .is_err());
    assert_eq!(w.usd.balance(&w.issuer), 5_000 * ONE);
    assert_eq!(w.pool.debt(&w.borrower), 700 * ONE);
}

#[test]
fn partial_seizure_leaves_the_rest_to_the_borrower() {
    let w = world(0);
    w.guard
        .repay_and_seize(&w.pool.address, &w.borrower, &(400 * ONE), &(700 * ONE));
    w.pool.withdraw_collateral(&w.borrower);
    assert_eq!(w.fund.balance(&w.borrower), 1_100 * ONE);
}

#[test]
fn one_borrower_cannot_be_charged_for_another() {
    let w = world(0);
    let other = Address::generate(&w.env);
    w.guard.mint(&other, &(100 * ONE));
    w.pool.borrow(&other, &(100 * ONE), &(70 * ONE));
    assert!(w
        .guard
        .try_repay_and_seize(&w.pool.address, &other, &(101 * ONE), &(700 * ONE))
        .is_err());
    w.guard
        .repay_and_seize(&w.pool.address, &other, &(100 * ONE), &(70 * ONE));
    assert_eq!(w.fund.balance(&w.pool.address), 1_000 * ONE);
    assert_eq!(w.pool.debt(&w.borrower), 700 * ONE);
}

#[test]
fn ordinary_wallets_can_still_be_seized_and_frozen() {
    let w = world(0);
    w.guard.seize(&w.borrower, &(100 * ONE));
    assert_eq!(w.fund.balance(&w.borrower), 400 * ONE);
    w.guard.set_frozen(&w.borrower, &true);
    assert!(w.fund.try_transfer(&w.borrower, &w.lender, &ONE).is_err());
    w.guard.set_frozen(&w.borrower, &false);
    w.fund.transfer(&w.borrower, &w.lender, &ONE);
}

#[test]
fn a_pool_cannot_be_frozen() {
    let w = world(0);
    refused!(
        w.guard.try_set_frozen(&w.pool.address, &true),
        Error::CollateralPledged
    );
}

#[test]
fn removing_a_pool_cannot_be_used_to_dodge_the_rule() {
    let w = world(0);
    refused!(
        w.guard.try_remove_pool(&w.pool.address),
        Error::PoolStillOpen
    );
    w.guard.close_pool(&w.pool.address);
    refused!(
        w.guard.try_remove_pool(&w.pool.address),
        Error::LoansOutstanding
    );
    refused!(
        w.guard.try_seize(&w.pool.address, &ONE),
        Error::CollateralPledged
    );
    w.pool.repay(&w.borrower, &w.borrower);
    w.guard.remove_pool(&w.pool.address);
    assert!(!w.guard.is_protected(&w.pool.address));
}

#[test]
fn leaving_needs_notice_and_no_open_loans() {
    let w = world(0);
    let next = Address::generate(&w.env);
    refused!(w.guard.try_finish_exit(), Error::NoExitProposed);
    w.guard.propose_exit(&next);
    refused!(w.guard.try_propose_exit(&next), Error::ExitAlreadyProposed);
    refused!(w.guard.try_finish_exit(), Error::NoticeNotOver);
    wait(&w, NOTICE);
    refused!(w.guard.try_finish_exit(), Error::LoansOutstanding);
    w.pool.repay(&w.borrower, &w.borrower);
    w.guard.finish_exit();
    let sac = StellarAssetClient::new(&w.env, &w.fund.address);
    assert_eq!(sac.admin(), next);
    // The pool notices that its collateral is no longer protected.
    w.pool.withdraw_collateral(&w.borrower);
    refused!(
        w.pool.try_borrow(&w.borrower, &(100 * ONE), &ONE),
        PoolError::GuardNotInControl
    );
}

#[test]
fn no_new_loans_while_leaving_or_closed() {
    let w = world(0);
    let other = Address::generate(&w.env);
    w.guard.mint(&other, &(100 * ONE));
    let try_loan = || w.pool.try_borrow(&other, &(100 * ONE), &ONE);
    w.guard.propose_exit(&other);
    refused!(try_loan(), PoolError::LendingClosed);
    w.guard.cancel_exit();
    w.guard.close_pool(&w.pool.address);
    refused!(try_loan(), PoolError::LendingClosed);
}

#[test]
fn unknown_pools_are_rejected() {
    let w = world(0);
    let fake = Address::generate(&w.env);
    refused!(
        w.guard
            .try_repay_and_seize(&fake, &w.borrower, &ONE, &(700 * ONE)),
        Error::PoolNotApproved
    );
    refused!(
        w.guard.try_approve_pool(&w.pool.address, &MAX_RATE),
        Error::PoolAlreadyApproved
    );
}

#[test]
fn bad_amounts_are_rejected() {
    let w = world(0);
    for bad in [0, -ONE] {
        refused!(w.guard.try_seize(&w.borrower, &bad), Error::InvalidAmount);
        refused!(
            w.guard
                .try_repay_and_seize(&w.pool.address, &w.borrower, &bad, &(700 * ONE)),
            Error::InvalidAmount
        );
    }
}

#[test]
fn only_the_issuer_can_use_the_guard() {
    let w = world(0);
    let thief = Address::generate(&w.env);
    w.env.set_auths(&[]);
    let g = &w.guard;
    let pool = &w.pool.address;
    assert!(g.try_seize(&w.borrower, &ONE).is_err());
    assert!(g.try_mint(&thief, &ONE).is_err());
    assert!(g
        .try_repay_and_seize(pool, &w.borrower, &ONE, &(700 * ONE))
        .is_err());
    assert!(g.try_set_frozen(&w.borrower, &true).is_err());
    assert!(g.try_approve_pool(&thief, &MAX_RATE).is_err());
    assert!(g.try_close_pool(pool).is_err());
    assert!(g.try_remove_pool(pool).is_err());
    assert!(g.try_propose_exit(&thief).is_err());
    assert!(g.try_cancel_exit().is_err());
    assert!(g.try_finish_exit().is_err());
    // A thief's own signature doesn't help either.
    assert!(g
        .mock_auths(&[MockAuth {
            address: &thief,
            invoke: &MockAuthInvoke {
                contract: &g.address,
                fn_name: "seize",
                args: (&w.borrower, ONE).into_val(&w.env),
                sub_invokes: &[],
            },
        }])
        .try_seize(&w.borrower, &ONE)
        .is_err());
    // And only the guard can release collateral from the pool.
    assert!(w.pool.try_release_to_guard(&w.borrower, &ONE).is_err());
}

#[test]
fn borrower_repays_and_gets_collateral_back() {
    let w = world(0);
    refused!(
        w.pool.try_withdraw_collateral(&w.borrower),
        PoolError::DebtNotRepaid
    );
    w.pool.repay(&w.borrower, &w.borrower);
    refused!(
        w.pool.try_repay(&w.borrower, &w.borrower),
        PoolError::NoLoan
    );
    w.pool.withdraw_collateral(&w.borrower);
    assert_eq!(w.fund.balance(&w.borrower), 1_500 * ONE);
}

#[test]
fn lender_keeps_collateral_only_after_the_due_date() {
    let w = world(0);
    refused!(w.pool.try_claim_default(&w.borrower), PoolError::NotDueYet);
    wait(&w, TERM);
    w.pool.claim_default(&w.borrower);
    assert_eq!(w.fund.balance(&w.lender), 1_000 * ONE);
    assert_eq!(w.pool.outstanding(), 0);
}

#[test]
fn a_buyer_clears_an_overdue_loan() {
    let w = world(0);
    let buyer = Address::generate(&w.env);
    StellarAssetClient::new(&w.env, &w.usd.address).mint(&buyer, &(1_000 * ONE));
    refused!(
        w.pool.try_buy_defaulted(&buyer, &w.borrower),
        PoolError::NotDueYet
    );
    wait(&w, TERM);
    // Overdue collateral is still protected until someone clears the loan.
    refused!(
        w.guard.try_seize(&w.pool.address, &ONE),
        Error::CollateralPledged
    );

    let sold = w.pool.buy_defaulted(&buyer, &w.borrower);
    assert_eq!(sold, 735 * ONE); // $700 plus the 5% bonus
    assert_eq!(w.fund.balance(&buyer), sold);
    assert_eq!(w.usd.balance(&buyer), 300 * ONE);
    assert_eq!(w.usd.balance(&w.pool.address), 1_000 * ONE);
    assert_eq!(w.fund.balance(&w.lender), 0);
    assert_eq!(w.pool.outstanding(), 0);

    // The loan can't be sold twice, and the rest goes back to the borrower.
    refused!(
        w.pool.try_buy_defaulted(&buyer, &w.borrower),
        PoolError::NoLoan
    );
    w.pool.withdraw_collateral(&w.borrower);
    assert_eq!(w.fund.balance(&w.borrower), 765 * ONE);
    assert_eq!(w.fund.balance(&w.pool.address), 0);
}

#[test]
fn a_buyer_never_gets_more_than_the_collateral() {
    let w = world(10_000); // 100% a year, so the debt outgrows the collateral
    let buyer = Address::generate(&w.env);
    StellarAssetClient::new(&w.env, &w.usd.address).mint(&buyer, &(2_000 * ONE));
    wait(&w, YEAR);
    assert_eq!(w.pool.buy_defaulted(&buyer, &w.borrower), 1_000 * ONE);
    assert_eq!(w.pool.loan(&w.borrower), None);
}

#[test]
fn a_buyer_who_cannot_pay_gets_nothing() {
    let w = world(0);
    let buyer = Address::generate(&w.env);
    wait(&w, TERM);
    assert!(w.pool.try_buy_defaulted(&buyer, &w.borrower).is_err());
    assert_eq!(w.pool.debt(&w.borrower), 700 * ONE);
    assert_eq!(w.fund.balance(&w.pool.address), 1_000 * ONE);
}

#[test]
fn loans_are_capped_and_single() {
    let w = world(0);
    refused!(
        w.pool.try_borrow(&w.borrower, &(100 * ONE), &ONE),
        PoolError::LoanExists
    );
    let other = Address::generate(&w.env);
    w.guard.mint(&other, &(100 * ONE));
    refused!(
        w.pool.try_borrow(&other, &(100 * ONE), &(70 * ONE + 1)),
        PoolError::TooLittleCollateral
    );
}

/// The company removes an emptied pool, takes leftover tokens directly, then
/// brings the pool back. The next borrower's collateral must not be used to
/// pay the first borrower.
#[test]
fn a_returning_pool_cannot_lend_with_missing_collateral() {
    let w = world(0);
    w.pool.repay(&w.borrower, &w.borrower);
    w.guard.close_pool(&w.pool.address);
    w.guard.remove_pool(&w.pool.address);
    w.guard.seize(&w.pool.address, &(1_000 * ONE));
    w.guard.approve_pool(&w.pool.address, &MAX_RATE);
    let victim = Address::generate(&w.env);
    w.guard.mint(&victim, &(1_000 * ONE));
    refused!(
        w.pool.try_borrow(&victim, &(1_000 * ONE), &(700 * ONE)),
        PoolError::CollateralMissing
    );
    // Lending works again once the missing tokens are put back.
    w.guard.mint(&w.pool.address, &(1_000 * ONE));
    w.pool.borrow(&victim, &(1_000 * ONE), &(700 * ONE));
    w.pool.withdraw_collateral(&w.borrower);
    assert_eq!(w.fund.balance(&w.pool.address), 1_000 * ONE);
}

/// Approving something that isn't a pool would block the exit for ever.
#[test]
fn only_a_working_pool_can_be_approved() {
    let w = world(0);
    let wallet = Address::generate(&w.env);
    refused!(
        w.guard.try_approve_pool(&wallet, &MAX_RATE),
        Error::NotBuiltHere
    );
}
