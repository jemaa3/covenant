//! Attempts to break the rule, and limits we know about.
use super::*;
use soroban_sdk::{contract, contractimpl, testutils::Events as _};

/// A pool that takes the repayment and then misbehaves.
#[contract]
struct BadPool;

#[contractimpl]
impl BadPool {
    /// `charges` is what `repay` claims to have taken, `after` the debt it
    /// reports once paid.
    pub fn __constructor(env: Env, charges: i128, after: i128) {
        let s = env.storage().instance();
        s.set(&0u32, &(700 * ONE));
        s.set(&1u32, &charges);
        s.set(&2u32, &after);
    }
    pub fn outstanding(_env: Env) -> i128 {
        0
    }
    pub fn debt(env: Env, _borrower: Address) -> i128 {
        env.storage().instance().get(&0u32).unwrap()
    }
    pub fn repay(env: Env, _payer: Address, _borrower: Address) -> i128 {
        let s = env.storage().instance();
        let after: i128 = s.get(&2u32).unwrap();
        s.set(&0u32, &after);
        s.get(&1u32).unwrap()
    }
    pub fn release_to_guard(_env: Env, _borrower: Address, _amount: i128) {}
}

#[test]
fn a_pool_that_keeps_the_debt_open_is_refused() {
    let w = world(0);
    let bad = w.env.register(BadPool, (700 * ONE, ONE));
    w.guard.approve_pool(&bad);
    refused!(
        w.guard
            .try_repay_and_seize(&bad, &w.borrower, &ONE, &(700 * ONE)),
        Error::DebtNotCleared
    );
}

#[test]
fn a_pool_that_charges_more_than_it_quoted_is_refused() {
    let w = world(0);
    let bad = w.env.register(BadPool, (701 * ONE, 0i128));
    w.guard.approve_pool(&bad);
    refused!(
        w.guard
            .try_repay_and_seize(&bad, &w.borrower, &ONE, &(700 * ONE)),
        Error::RepaymentTooHigh
    );
}

#[test]
fn a_bad_pool_cannot_touch_another_pools_collateral() {
    let w = world(0);
    let bad = w.env.register(BadPool, (0i128, 0i128));
    w.guard.approve_pool(&bad);
    // It holds no tokens itself, so there is nothing to take through it.
    assert!(w
        .guard
        .try_repay_and_seize(&bad, &w.borrower, &ONE, &(700 * ONE))
        .is_err());
    assert_eq!(w.fund.balance(&w.pool.address), 1_000 * ONE);
}

#[test]
fn collateral_cannot_be_seized_twice() {
    let w = world(0);
    let seize = |amount: i128| {
        w.guard
            .try_repay_and_seize(&w.pool.address, &w.borrower, &amount, &(700 * ONE))
    };
    assert_eq!(seize(1_000 * ONE).unwrap().unwrap(), 700 * ONE);
    assert!(seize(1_000 * ONE).is_err());
    assert!(seize(1).is_err());
    assert_eq!(w.usd.balance(&w.issuer), 4_300 * ONE);
}

#[test]
fn after_a_partial_seizure_the_issuer_does_not_pay_twice() {
    let w = world(0);
    let seize = |amount: i128| {
        w.guard
            .repay_and_seize(&w.pool.address, &w.borrower, &amount, &(700 * ONE))
    };
    assert_eq!(seize(400 * ONE), 700 * ONE);
    assert_eq!(seize(600 * ONE), 0);
    assert_eq!(w.usd.balance(&w.issuer), 4_300 * ONE);
    assert_eq!(w.pool.pledged(), 0);
}

#[test]
fn an_issuer_who_cannot_pay_gets_nothing() {
    let w = world(0);
    w.usd.transfer(&w.issuer, &w.lender, &(4_301 * ONE));
    assert!(w
        .guard
        .try_repay_and_seize(&w.pool.address, &w.borrower, &ONE, &(700 * ONE))
        .is_err());
    assert_eq!(w.fund.balance(&w.pool.address), 1_000 * ONE);
    assert_eq!(w.pool.debt(&w.borrower), 700 * ONE);
}

/// Even with nothing owed, only the guard may release collateral. Otherwise a
/// stranger could erase a borrower's claim to their tokens.
#[test]
fn a_stranger_cannot_release_collateral() {
    let w = world(0);
    w.pool.repay(&w.borrower, &w.borrower);
    w.env.set_auths(&[]);
    assert!(w.pool.try_release_to_guard(&w.borrower, &ONE).is_err());
    assert_eq!(w.pool.loan(&w.borrower).unwrap().collateral, 1_000 * ONE);
}

/// The issuer's signature covers the exact payment. The same call signed for a
/// different amount is refused.
#[test]
fn the_issuer_signs_for_an_exact_payment() {
    let w = world(0);
    let args = (&w.pool.address, &w.borrower, ONE, 700 * ONE).into_val(&w.env);
    let attempt = |paid: i128| {
        let transfer = MockAuthInvoke {
            contract: &w.usd.address,
            fn_name: "transfer",
            args: (&w.issuer, &w.pool.address, paid).into_val(&w.env),
            sub_invokes: &[],
        };
        let repay = MockAuthInvoke {
            contract: &w.pool.address,
            fn_name: "repay",
            args: (&w.issuer, &w.borrower).into_val(&w.env),
            sub_invokes: &[transfer],
        };
        let all = MockAuthInvoke {
            contract: &w.guard.address,
            fn_name: "repay_and_seize",
            args: soroban_sdk::Vec::clone(&args),
            sub_invokes: &[repay],
        };
        w.guard
            .mock_auths(&[MockAuth {
                address: &w.issuer,
                invoke: &all,
            }])
            .try_repay_and_seize(&w.pool.address, &w.borrower, &ONE, &(700 * ONE))
            .is_ok()
    };
    assert!(!attempt(699 * ONE));
    assert!(attempt(700 * ONE));
}

/// Leaving Covenant and coming back is the other way to reach the hole that
/// `a_returning_pool_cannot_lend_with_missing_collateral` closes.
#[test]
fn a_returning_issuer_cannot_lend_with_missing_collateral() {
    let w = world(0);
    w.pool.repay(&w.borrower, &w.borrower);
    let outside = Address::generate(&w.env);
    w.guard.propose_exit(&outside);
    wait(&w, NOTICE);
    w.guard.finish_exit();
    let sac = StellarAssetClient::new(&w.env, &w.fund.address);
    sac.clawback(&w.pool.address, &(1_000 * ONE));
    sac.set_admin(&w.guard.address);
    let victim = Address::generate(&w.env);
    w.guard.mint(&victim, &(1_000 * ONE));
    refused!(
        w.pool.try_borrow(&victim, &(1_000 * ONE), &(700 * ONE)),
        PoolError::CollateralMissing
    );
}

#[test]
fn changing_the_issuer_needs_both_keys() {
    let w = world(0);
    let next = Address::generate(&w.env);
    let signed_by = |who: &Address| {
        w.guard
            .mock_auths(&[MockAuth {
                address: who,
                invoke: &MockAuthInvoke {
                    contract: &w.guard.address,
                    fn_name: "change_issuer",
                    args: (&next,).into_val(&w.env),
                    sub_invokes: &[],
                },
            }])
            .try_change_issuer(&next)
            .is_ok()
    };
    assert!(!signed_by(&w.issuer));
    assert!(!signed_by(&next));
    w.env.mock_all_auths();
    w.guard.change_issuer(&next);
    assert_eq!(w.guard.issuer(), next);
}

#[test]
fn a_new_issuer_key_is_bound_by_the_same_rule() {
    let w = world(0);
    let next = Address::generate(&w.env);
    w.guard.change_issuer(&next);
    refused!(
        w.guard.try_seize(&w.pool.address, &ONE),
        Error::CollateralPledged
    );
    // The old key is out: only the new one is asked to sign.
    w.guard.seize(&w.borrower, &ONE);
    assert_eq!(w.env.auths()[0].0, next);
}

#[test]
fn a_pool_with_open_loans_cannot_be_approved_by_another_guard() {
    let w = world(0);
    let other = w.env.register(Guard, (&w.issuer, &w.fund.address, NOTICE));
    refused!(
        GuardClient::new(&w.env, &other).try_approve_pool(&w.pool.address),
        Error::LoansOutstanding
    );
}

#[test]
fn there_is_a_limit_on_pools() {
    let w = world(0);
    let add = || w.env.register(BadPool, (0i128, 0i128));
    for _ in 1..crate::MAX_POOLS {
        w.guard.approve_pool(&add());
    }
    refused!(w.guard.try_approve_pool(&add()), Error::TooManyPools);
}

#[test]
fn unknown_pools_and_exits_cannot_be_changed() {
    let w = world(0);
    let fake = Address::generate(&w.env);
    refused!(w.guard.try_close_pool(&fake), Error::PoolNotApproved);
    refused!(w.guard.try_remove_pool(&fake), Error::PoolNotApproved);
    refused!(w.guard.try_cancel_exit(), Error::NoExitProposed);
}

#[test]
fn an_exit_is_public_before_it_happens() {
    let w = world(0);
    let next = Address::generate(&w.env);
    assert_eq!(w.guard.pending_exit(), None);
    w.guard.propose_exit(&next);
    let exit = w.guard.pending_exit().unwrap();
    assert_eq!(exit.new_admin, next);
    assert_eq!(exit.ready_at, w.env.ledger().timestamp() + NOTICE);
}

#[test]
fn a_seizure_is_announced() {
    let w = world(0);
    w.guard
        .repay_and_seize(&w.pool.address, &w.borrower, &ONE, &(700 * ONE));
    let events = w.env.events().all();
    assert_eq!(
        events.filter_by_contract(&w.guard.address).events().len(),
        1
    );
    assert_eq!(events.filter_by_contract(&w.pool.address).events().len(), 1);
}

// --- Things Covenant doesn't prevent -------------------------------------------

#[test]
fn known_limit_collateral_claimed_by_the_lender_can_be_seized() {
    let w = world(0);
    wait(&w, TERM);
    w.pool.claim_default(&w.borrower);
    w.guard.seize(&w.lender, &(1_000 * ONE));
    assert_eq!(w.fund.balance(&w.lender), 0);
}

#[test]
fn known_limit_tokens_a_buyer_received_can_be_seized() {
    let w = world(0);
    wait(&w, TERM);
    let sold = w.pool.buy_defaulted(&w.lender, &w.borrower);
    w.guard.seize(&w.lender, &sold);
    assert_eq!(w.fund.balance(&w.lender), 0);
}

#[test]
fn known_limit_the_issuer_can_mint_without_limit() {
    let w = world(0);
    w.guard.mint(&w.issuer, &(1_000_000_000 * ONE));
    assert_eq!(w.fund.balance(&w.issuer), 1_000_000_000 * ONE);
}

/// Tokens sent straight to a pool belong to no loan, so nobody can take them
/// out while the pool is protected.
#[test]
fn known_limit_tokens_sent_directly_to_a_pool_are_stuck() {
    let w = world(0);
    w.fund.transfer(&w.borrower, &w.pool.address, &(5 * ONE));
    w.pool.repay(&w.borrower, &w.borrower);
    w.pool.withdraw_collateral(&w.borrower);
    assert_eq!(w.fund.balance(&w.pool.address), 5 * ONE);
    refused!(
        w.guard.try_seize(&w.pool.address, &(5 * ONE)),
        Error::CollateralPledged
    );
}
