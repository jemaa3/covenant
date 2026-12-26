//! The pool's own rules: who can lend, borrow, repay and withdraw.
use super::*;

/// A new pool under the same guard, with other terms.
fn open_pool(w: &World, terms: Terms) -> PoolClient<'static> {
    let id = w.env.register(
        Pool,
        (
            &w.lender,
            &w.guard.address,
            &w.fund.address,
            &w.usd.address,
            terms,
        ),
    );
    w.guard.approve_pool(&id, &MAX_RATE);
    let pool = PoolClient::new(&w.env, &id);
    pool.fund(&(1_000 * ONE));
    pool
}

const TERMS: Terms = Terms {
    price: PRICE_SCALE,
    max_ltv_bps: 7_000,
    interest_bps: 0,
    term_secs: TERM,
};

fn rejects(terms: Terms) {
    open_pool(&world(0), terms);
}

#[test]
#[should_panic(expected = "Error(Contract, #109)")]
fn a_price_of_zero_is_rejected() {
    rejects(Terms { price: 0, ..TERMS });
}

#[test]
#[should_panic(expected = "Error(Contract, #109)")]
fn lending_nothing_is_rejected() {
    rejects(Terms {
        max_ltv_bps: 0,
        ..TERMS
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #109)")]
fn lending_more_than_the_collateral_is_worth_is_rejected() {
    rejects(Terms {
        max_ltv_bps: 10_001,
        ..TERMS
    });
}

#[test]
#[should_panic(expected = "Error(Contract, #109)")]
fn a_loan_that_is_due_at_once_is_rejected() {
    rejects(Terms {
        term_secs: 0,
        ..TERMS
    });
}

#[test]
fn the_limit_follows_the_price() {
    let w = world(0);
    let pool = open_pool(
        &w,
        Terms {
            price: PRICE_SCALE / 2, // 50 cents
            ..TERMS
        },
    );
    refused!(
        pool.try_borrow(&w.borrower, &(100 * ONE), &(35 * ONE + 1)),
        PoolError::TooLittleCollateral
    );
    pool.borrow(&w.borrower, &(100 * ONE), &(35 * ONE));
}

#[test]
fn a_loan_needs_real_amounts() {
    let w = world(0);
    let other = Address::generate(&w.env);
    for (tokens, dollars) in [(0, ONE), (-ONE, ONE), (ONE, 0), (ONE, -ONE)] {
        refused!(
            w.pool.try_borrow(&other, &tokens, &dollars),
            PoolError::InvalidAmount
        );
    }
    refused!(w.pool.try_fund(&0), PoolError::InvalidAmount);
    refused!(w.pool.try_withdraw(&-ONE), PoolError::InvalidAmount);
}

#[test]
fn a_loan_larger_than_the_pool_fails_cleanly() {
    let w = world(0);
    let other = Address::generate(&w.env);
    w.guard.mint(&other, &(1_000 * ONE));
    // $300 is left in the pool.
    assert!(w
        .pool
        .try_borrow(&other, &(1_000 * ONE), &(301 * ONE))
        .is_err());
    assert_eq!(w.fund.balance(&other), 1_000 * ONE);
    assert_eq!(w.pool.outstanding(), 700 * ONE);
    assert_eq!(w.pool.pledged(), 1_000 * ONE);
}

#[test]
fn a_borrower_without_the_tokens_gets_no_money() {
    let w = world(0);
    let other = Address::generate(&w.env);
    assert!(w.pool.try_borrow(&other, &(100 * ONE), &ONE).is_err());
    assert_eq!(w.usd.balance(&other), 0);
    assert_eq!(w.pool.loan(&other), None);
}

#[test]
fn a_failed_repayment_changes_nothing() {
    let w = world(0);
    w.usd.transfer(&w.borrower, &w.lender, &ONE); // now $1 short
    assert!(w.pool.try_repay(&w.borrower, &w.borrower).is_err());
    assert_eq!(w.pool.debt(&w.borrower), 700 * ONE);
    assert_eq!(w.usd.balance(&w.borrower), 699 * ONE);
    refused!(
        w.pool.try_withdraw_collateral(&w.borrower),
        PoolError::DebtNotRepaid
    );
}

#[test]
fn collateral_can_only_be_withdrawn_once() {
    let w = world(0);
    w.pool.repay(&w.borrower, &w.borrower);
    w.pool.withdraw_collateral(&w.borrower);
    refused!(
        w.pool.try_withdraw_collateral(&w.borrower),
        PoolError::NoLoan
    );
}

#[test]
fn someone_else_can_repay_but_the_borrower_gets_the_tokens() {
    let w = world(0);
    w.pool.repay(&w.lender, &w.borrower);
    refused!(w.pool.try_withdraw_collateral(&w.lender), PoolError::NoLoan);
    w.pool.withdraw_collateral(&w.borrower);
    assert_eq!(w.fund.balance(&w.borrower), 1_500 * ONE);
}

#[test]
fn a_borrower_can_borrow_again_after_closing_a_loan() {
    let w = world(0);
    w.pool.repay(&w.borrower, &w.borrower);
    w.pool.withdraw_collateral(&w.borrower);
    w.pool.borrow(&w.borrower, &(1_000 * ONE), &(700 * ONE));
    assert_eq!(w.pool.outstanding(), 700 * ONE);
}

#[test]
fn the_lender_can_only_withdraw_money_that_is_not_lent() {
    let w = world(0);
    assert!(w.pool.try_withdraw(&(300 * ONE + 1)).is_err());
    w.pool.withdraw(&(300 * ONE));
    assert_eq!(w.usd.balance(&w.pool.address), 0);
    // The withdrawal doesn't stop the loan from being repaid.
    w.pool.repay(&w.borrower, &w.borrower);
    w.pool.withdraw(&(700 * ONE));
}

#[test]
fn a_loan_cannot_default_twice_or_after_repayment() {
    let w = world(0);
    let other = Address::generate(&w.env);
    w.guard.mint(&other, &(100 * ONE));
    w.pool.borrow(&other, &(100 * ONE), &(70 * ONE));
    w.pool.repay(&other, &other);
    wait(&w, TERM);
    refused!(w.pool.try_claim_default(&other), PoolError::NoLoan);
    refused!(
        w.pool.try_buy_defaulted(&w.lender, &other),
        PoolError::NoLoan
    );
    w.pool.claim_default(&w.borrower);
    refused!(w.pool.try_claim_default(&w.borrower), PoolError::NoLoan);
    // The repaid borrower's tokens were never touched.
    w.pool.withdraw_collateral(&other);
    assert_eq!(w.fund.balance(&other), 100 * ONE);
}

#[test]
fn an_overdue_loan_can_still_be_repaid() {
    let w = world(0);
    wait(&w, 2 * TERM);
    w.pool.repay(&w.borrower, &w.borrower);
    w.pool.withdraw_collateral(&w.borrower);
    assert_eq!(w.pool.pledged(), 0);
}

#[test]
fn interest_is_rounded_up_in_the_lenders_favour() {
    let w = world(1); // 0.01% a year
    let other = Address::generate(&w.env);
    w.guard.mint(&other, &(100 * ONE));
    w.pool.borrow(&other, &(100 * ONE), &1);
    assert_eq!(w.pool.debt(&other), 2);
}

#[test]
fn nobody_can_act_for_someone_else() {
    let w = world(0);
    wait(&w, TERM);
    w.env.set_auths(&[]);
    let (b, l, p) = (&w.borrower, &w.lender, &w.pool);
    assert!(p.try_fund(&ONE).is_err());
    assert!(p.try_withdraw(&ONE).is_err());
    assert!(p.try_borrow(l, &ONE, &1).is_err());
    assert!(p.try_repay(b, b).is_err());
    assert!(p.try_withdraw_collateral(b).is_err());
    assert!(p.try_buy_defaulted(l, b).is_err());
    assert!(p.try_claim_default(b).is_err());
    assert_eq!(p.debt(b), 700 * ONE);
}

/// Freezing a borrower or the lender doesn't stop the loan being repaid.
#[test]
fn freezing_people_does_not_trap_the_lender() {
    let w = world(0);
    w.guard.set_frozen(&w.borrower, &true);
    w.guard.set_frozen(&w.lender, &true);
    w.pool.repay(&w.borrower, &w.borrower);
    w.pool.withdraw(&(1_000 * ONE));
    assert_eq!(w.usd.balance(&w.lender), 5_000 * ONE);
}
