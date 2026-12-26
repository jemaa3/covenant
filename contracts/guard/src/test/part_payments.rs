//! Paying a loan back in parts, and keeping the guard's record in step.
use super::*;

const DAY: u64 = 86_400;

fn recorded(w: &World) -> i128 {
    w.guard
        .loan(&w.pool.address, &w.borrower)
        .map_or(0, |l| l.principal)
}

#[test]
fn a_part_payment_lowers_the_debt_everywhere() {
    let w = world(0);
    let left = w.pool.repay_part(&w.borrower, &w.borrower, &(200 * ONE));
    assert_eq!(left, 500 * ONE);
    assert_eq!(w.pool.debt(&w.borrower), left);
    assert_eq!(w.pool.outstanding(), left);
    assert_eq!(recorded(&w), left);
    assert_eq!(w.usd.balance(&w.pool.address), 500 * ONE);
}

/// After a part payment the tokens are still protected, and the issuer only
/// owes the lender what's left.
#[test]
fn a_partly_repaid_loan_is_still_protected() {
    let w = world(0);
    w.pool.repay_part(&w.borrower, &w.borrower, &(699 * ONE));
    refused!(
        w.guard.try_seize(&w.pool.address, &ONE),
        Error::CollateralPledged
    );
    refused!(
        w.pool.try_withdraw_collateral(&w.borrower),
        PoolError::DebtNotRepaid
    );
    let paid = w
        .guard
        .repay_and_seize(&w.pool.address, &w.borrower, &(1_000 * ONE), &(700 * ONE));
    assert_eq!(paid, ONE);
    assert_eq!(w.usd.balance(&w.pool.address), 1_000 * ONE);
}

#[test]
fn a_part_payment_must_cover_the_interest_and_leave_some_debt() {
    let w = world(1_000);
    let debt = w.pool.debt(&w.borrower);
    let interest = debt - 700 * ONE;
    let pay = |amount: i128| w.pool.try_repay_part(&w.borrower, &w.borrower, &amount);
    for bad in [-ONE, 0, interest, debt, debt + 1] {
        refused!(pay(bad), PoolError::InvalidAmount);
    }
    assert!(pay(interest + 1).is_ok());
    assert_eq!(recorded(&w), 700 * ONE - 1);
}

/// A day that has been paid for isn't charged again.
#[test]
fn interest_is_never_charged_twice_for_a_day() {
    let w = world(3_650); // 0.1% a day
    wait(&w, 2 * DAY); // the third day has started
    assert_eq!(w.pool.debt(&w.borrower), 7_021_000_000); // $700 and 3 x 70 cents
    let left = w.pool.repay_part(&w.borrower, &w.borrower, &(202_1000000));
    assert_eq!(left, 500 * ONE);
    assert_eq!(w.pool.debt(&w.borrower), left);
    wait(&w, DAY - 1);
    assert_eq!(w.pool.debt(&w.borrower), left);
    wait(&w, 1); // the fourth day
    assert_eq!(w.pool.debt(&w.borrower), 5_005_000_000);
}

#[test]
fn part_payments_need_the_payers_signature_and_money() {
    let w = world(0);
    w.usd.transfer(&w.borrower, &w.lender, &(650 * ONE));
    assert!(w
        .pool
        .try_repay_part(&w.borrower, &w.borrower, &(51 * ONE))
        .is_err());
    assert_eq!(recorded(&w), 700 * ONE);
    w.env.set_auths(&[]);
    assert!(w
        .pool
        .try_repay_part(&w.borrower, &w.borrower, &ONE)
        .is_err());
}

/// Part payments don't move the due date.
#[test]
fn a_partly_repaid_loan_can_still_default() {
    let w = world(0);
    w.pool.repay_part(&w.borrower, &w.borrower, &(300 * ONE));
    wait(&w, TERM);
    let sold = w.pool.buy_defaulted(&w.issuer, &w.borrower);
    assert_eq!(sold, 420 * ONE); // $400 plus 5%
    assert_eq!(recorded(&w), 0);
}

#[test]
fn every_way_of_closing_a_loan_clears_the_record() {
    let closed = |close: &dyn Fn(&World)| {
        let w = world(0);
        assert_eq!(recorded(&w), 700 * ONE);
        assert_eq!(w.guard.pool(&w.pool.address).unwrap().loans, 1);
        wait(&w, TERM);
        close(&w);
        assert_eq!(recorded(&w), 0);
        assert_eq!(w.guard.pool(&w.pool.address).unwrap().loans, 0);
    };
    closed(&|w| {
        let _ = w.pool.repay(&w.borrower, &w.borrower);
    });
    closed(&|w| {
        let _ = w.pool.buy_defaulted(&w.issuer, &w.borrower);
    });
    closed(&|w| w.pool.claim_default(&w.borrower));
    closed(&|w| {
        w.guard
            .repay_and_seize(&w.pool.address, &w.borrower, &ONE, &(700 * ONE));
    });
}

/// The same person can borrow from two pools. Each loan stands alone.
#[test]
fn loans_in_two_pools_are_settled_separately() {
    let w = world(0);
    let id = liars::bad_pool(&w);
    w.guard.approve_pool(&id, &MAX_RATE);
    StellarAssetClient::new(&w.env, &w.usd.address).mint(&id, &(70 * ONE));
    covenant_bad_pool::BadPoolClient::new(&w.env, &id).borrow(
        &w.borrower,
        &(100 * ONE),
        &(70 * ONE),
    );
    w.guard
        .repay_and_seize(&id, &w.borrower, &(100 * ONE), &(70 * ONE));
    assert_eq!(recorded(&w), 700 * ONE);
    refused!(
        w.guard.try_seize(&w.pool.address, &ONE),
        Error::CollateralPledged
    );
}

/// Above the interest the issuer agreed to, it can't settle. The lender is
/// still protected: the tokens stay where they are.
#[test]
fn interest_above_the_agreed_rate_blocks_the_seizure() {
    let w = world(0);
    let terms = Terms {
        price: PRICE_SCALE,
        max_ltv_bps: 7_000,
        interest_bps: 5_000,
        term_secs: TERM,
    };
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
    w.guard.approve_pool(&id, &1_000);
    let pool = PoolClient::new(&w.env, &id);
    pool.fund(&(100 * ONE));
    pool.borrow(&w.borrower, &(100 * ONE), &(70 * ONE));
    wait(&w, YEAR);
    refused!(
        w.guard
            .try_repay_and_seize(&id, &w.borrower, &ONE, &(5_000 * ONE)),
        Error::DebtAboveRecord
    );
    refused!(w.guard.try_seize(&id, &ONE), Error::CollateralPledged);
}
