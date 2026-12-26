//! An approved pool turns bad. What can it do?
use super::*;
use covenant_bad_pool::{BadPool, BadPoolClient, Lie};
use soroban_sdk::BytesN;

pub fn bad_pool(w: &World) -> Address {
    w.env.register(
        BadPool,
        (&w.guard.address, &w.fund.address, &w.usd.address, &w.lender),
    )
}

/// An approved bad pool that lent the borrower $70 against 100 tokens.
fn lent(w: &World) -> BadPoolClient<'static> {
    let id = bad_pool(w);
    w.guard.approve_pool(&id, &MAX_RATE);
    StellarAssetClient::new(&w.env, &w.usd.address).mint(&id, &(100 * ONE));
    let bad = BadPoolClient::new(&w.env, &id);
    bad.borrow(&w.borrower, &(100 * ONE), &(70 * ONE));
    bad
}

/// The issuer tries to settle with a pool that tells `lie`. The refusal must
/// leave everyone's money and tokens where they were.
fn settling_fails(lie: Lie, expected: Error) {
    let w = world(0);
    let bad = lent(&w);
    bad.lie(&lie);
    let before = [&w.issuer, &w.lender, &bad.address].map(|a| w.usd.balance(a));
    refused!(
        w.guard
            .try_repay_and_seize(&bad.address, &w.borrower, &(100 * ONE), &(5_000 * ONE)),
        expected
    );
    let after = [&w.issuer, &w.lender, &bad.address].map(|a| w.usd.balance(a));
    assert_eq!(before, after);
    assert_eq!(w.fund.balance(&bad.address), 100 * ONE);
    assert!(w.guard.loan(&bad.address, &w.borrower).is_some());
}

#[test]
fn without_a_lie_the_same_settlement_works() {
    let w = world(0);
    let bad = lent(&w);
    let before = w.usd.balance(&w.lender);
    let paid = w
        .guard
        .repay_and_seize(&bad.address, &w.borrower, &(100 * ONE), &(5_000 * ONE));
    assert_eq!(paid, 70 * ONE);
    assert_eq!(w.usd.balance(&w.lender), before + 70 * ONE);
    assert_eq!(w.guard.loan(&bad.address, &w.borrower), None);
}

#[test]
fn an_inflated_debt_is_refused() {
    settling_fails(Lie::InflateDebt, Error::DebtAboveRecord);
}

#[test]
fn a_hidden_debt_is_refused() {
    settling_fails(Lie::HideDebt, Error::DebtBelowRecord);
}

#[test]
fn a_repayment_that_misses_the_lender_is_refused() {
    settling_fails(Lie::KeepMoney, Error::LenderNotPaid);
}

#[test]
fn a_pool_that_keeps_the_debt_open_is_refused() {
    settling_fails(Lie::KeepDebt, Error::DebtNotCleared);
}

#[test]
fn a_pool_that_claims_more_than_it_took_is_refused() {
    settling_fails(Lie::Overcharge, Error::LenderNotPaid);
}

#[test]
fn a_pool_that_charges_more_than_the_cap_is_refused() {
    let w = world(0);
    let bad = lent(&w);
    bad.lie(&Lie::Overcharge);
    refused!(
        w.guard
            .try_repay_and_seize(&bad.address, &w.borrower, &ONE, &(70 * ONE)),
        Error::RepaymentTooHigh
    );
}

#[test]
fn an_invented_debt_is_refused() {
    let w = world(0);
    let bad = lent(&w);
    bad.lie(&Lie::InventDebt);
    let stranger = Address::generate(&w.env);
    refused!(
        w.guard
            .try_repay_and_seize(&bad.address, &stranger, &ONE, &(5_000 * ONE)),
        Error::DebtNotRecorded
    );
}

/// Recording a loan needs the borrower's own signature.
#[test]
fn a_pool_cannot_record_a_loan_nobody_took() {
    let w = world(0);
    let bad = lent(&w);
    let stranger = Address::generate(&w.env);
    w.env.set_auths(&[]);
    assert!(bad.try_forge_loan(&stranger, &(700 * ONE)).is_err());
    assert_eq!(w.guard.loan(&bad.address, &stranger), None);
}

#[test]
fn a_loan_cannot_be_recorded_twice() {
    let w = world(0);
    let bad = lent(&w);
    refused!(
        w.guard.try_open_loan(&bad.address, &w.borrower, &ONE),
        Error::LoanAlreadyRecorded
    );
}

/// Nobody but the pool itself can touch its records.
#[test]
fn a_stranger_cannot_change_the_records() {
    let w = world(0);
    w.env.set_auths(&[]);
    let (pool, who) = (&w.pool.address, &w.borrower);
    assert!(w.guard.try_record_payment(pool, who, &0).is_err());
    assert!(w.guard.try_open_loan(pool, &w.lender, &ONE).is_err());
    assert_eq!(w.guard.loan(pool, who).unwrap().principal, 700 * ONE);
}

#[test]
fn an_unapproved_pool_cannot_record_anything() {
    let w = world(0);
    let bad = bad_pool(&w);
    refused!(
        w.guard.try_open_loan(&bad, &w.borrower, &ONE),
        Error::PoolNotApproved
    );
    refused!(
        w.guard.try_record_payment(&bad, &w.borrower, &0),
        Error::PoolNotApproved
    );
}

#[test]
fn a_record_can_only_go_down() {
    let w = world(0);
    let set = |left: i128| {
        w.guard
            .try_record_payment(&w.pool.address, &w.borrower, &left)
    };
    refused!(set(700 * ONE + 1), Error::InvalidAmount);
    refused!(set(-1), Error::InvalidAmount);
    refused!(
        w.guard.try_record_payment(&w.pool.address, &w.lender, &0),
        Error::NoLoanRecorded
    );
}

/// The issuer approved one piece of code. A pool that swaps it can't open new
/// loans, and can't drop the ones it has to help the issuer.
#[test]
fn a_pool_that_changes_its_code_loses_its_rights_but_not_its_lenders() {
    let w = world(0);
    let bad = lent(&w);
    assert!(w.guard.can_lend(&bad.address));
    let other = w.env.deployer().upload_contract_wasm(
        include_bytes!("../../../../wasm/covenant_blend_account.wasm").as_slice(),
    );
    assert_ne!(other, BytesN::from_array(&w.env, &[0; 32]));
    bad.change_code(&other);

    assert!(!w.guard.can_lend(&bad.address));
    refused!(
        w.guard.try_open_loan(&bad.address, &w.lender, &ONE),
        Error::PoolCodeChanged
    );
    refused!(
        w.guard.try_record_payment(&bad.address, &w.borrower, &0),
        Error::PoolCodeChanged
    );
    w.guard.close_pool(&bad.address);
    refused!(
        w.guard.try_remove_pool(&bad.address),
        Error::LoansOutstanding
    );
    refused!(
        w.guard.try_seize(&bad.address, &ONE),
        Error::CollateralPledged
    );
}

/// The vault behind a pool is protected as well as the pool.
#[test]
fn the_vault_behind_a_pool_is_protected() {
    let w = world(0);
    w.guard.seize(&w.borrower, &ONE); // an ordinary wallet, for comparison
    let bad = lent(&w); // names the lender's wallet as its vault
    assert!(w.guard.is_protected(&w.lender));
    refused!(w.guard.try_seize(&w.lender, &ONE), Error::CollateralPledged);
    refused!(
        w.guard.try_set_frozen(&w.lender, &true),
        Error::CollateralPledged
    );
    assert_eq!(w.guard.pool(&bad.address).unwrap().vault, w.lender);
}

/// One bad pool can't stop the issuer from closing another, honest one.
#[test]
fn a_bad_pool_cannot_touch_another_pool() {
    let w = world(0);
    let bad = lent(&w);
    bad.lie(&Lie::InflateDebt);
    w.guard
        .repay_and_seize(&w.pool.address, &w.borrower, &(1_000 * ONE), &(700 * ONE));
    w.guard.close_pool(&w.pool.address);
    w.guard.remove_pool(&w.pool.address);
    assert!(w.guard.loan(&bad.address, &w.borrower).is_some());
}

/// The limit that's left: approved code can still close its own loans early.
/// That ends their protection, so the pool's code has to be read before it's
/// trusted.
#[test]
fn known_limit_a_pool_can_give_up_its_own_loans() {
    let w = world(0);
    let bad = lent(&w);
    bad.forget_loan(&w.borrower);
    w.guard.close_pool(&bad.address);
    w.guard.remove_pool(&bad.address);
    w.guard.seize(&bad.address, &(100 * ONE));
    assert_eq!(w.fund.balance(&bad.address), 0);
}

/// The same limit by another route. A company and a dishonest pool working
/// together can settle for someone who owes nothing, and take tokens that
/// belong to another borrower. An honest pool checks whose tokens it releases.
#[test]
fn known_limit_a_company_and_a_dishonest_pool_can_work_together() {
    let w = world(0);
    let bad = lent(&w);
    let stranger = Address::generate(&w.env);
    let paid = w
        .guard
        .repay_and_seize(&bad.address, &stranger, &(100 * ONE), &0);
    assert_eq!(paid, 0);
    assert_eq!(w.fund.balance(&bad.address), 0);
}

#[test]
fn an_honest_pool_releases_only_the_named_borrowers_tokens() {
    let w = world(0);
    let stranger = Address::generate(&w.env);
    assert!(w
        .guard
        .try_repay_and_seize(&w.pool.address, &stranger, &ONE, &0)
        .is_err());
    assert_eq!(w.fund.balance(&w.pool.address), 1_000 * ONE);
}

/// A borrower can't add a loan to a pool's record on their own. A made-up loan
/// would keep the issuer from leaving.
#[test]
fn a_borrower_cannot_record_a_loan_without_the_pool() {
    let w = world(0);
    let stranger = Address::generate(&w.env);
    let call = MockAuthInvoke {
        contract: &w.guard.address,
        fn_name: "open_loan",
        args: (&w.pool.address, &stranger, ONE).into_val(&w.env),
        sub_invokes: &[],
    };
    assert!(w
        .guard
        .mock_auths(&[MockAuth {
            address: &stranger,
            invoke: &call,
        }])
        .try_open_loan(&w.pool.address, &stranger, &ONE)
        .is_err());
    assert_eq!(w.guard.loan(&w.pool.address, &stranger), None);
}
