//! A dishonest pool and the company work together against a lender. The guard
//! only accepts pools that it built itself, so they never get started. Pools
//! here run their real compiled code.
use super::*;
use covenant_bad_pool::BadPoolClient;
use soroban_sdk::{BytesN, Executable};

const POOL: &[u8] = include_bytes!("../../../../wasm/covenant_pool.wasm");
const ADAPTER: &[u8] = include_bytes!("../../../../wasm/covenant_blend_adapter.wasm");
const BAD_POOL: &[u8] = include_bytes!("../../../../wasm/covenant_bad_pool.wasm");

fn terms() -> crate::Terms {
    crate::Terms {
        price: PRICE_SCALE,
        max_ltv_bps: 7_000,
        interest_bps: 1_000,
        term_secs: TERM,
    }
}

/// Uploads our pool's code and has the guard build one.
fn built(w: &World) -> PoolClient<'static> {
    w.env.deployer().upload_contract_wasm(POOL);
    let id = w
        .guard
        .create_pool(&w.lender, &w.usd.address, &terms(), &MAX_RATE);
    PoolClient::new(&w.env, &id)
}

fn dishonest(w: &World) -> BadPoolClient<'static> {
    let id = w.env.register(
        BAD_POOL,
        (&w.guard.address, &w.fund.address, &w.usd.address, &w.lender),
    );
    BadPoolClient::new(&w.env, &id)
}

#[test]
fn the_fixed_code_is_the_published_code() {
    // The hashes are read while compiling. Read one again here, digit by digit.
    let text = "00ff".repeat(16);
    assert_eq!(crate::hash(&text)[..4], [0, 255, 0, 255]);
    let w = world(0);
    for (code, wasm) in [(crate::POOL_CODE, POOL), (crate::ADAPTER_CODE, ADAPTER)] {
        let real = w.env.deployer().upload_contract_wasm(wasm);
        assert_eq!(real.to_array(), code);
    }
}

#[test]
fn a_pool_the_guard_builds_works_from_start_to_finish() {
    let w = world(0);
    let pool = built(&w);
    assert!(w.guard.is_built_here(&pool.address));
    assert!(w.guard.can_lend(&pool.address));
    assert_eq!(pool.guard(), w.guard.address);
    assert_eq!(pool.cash(), w.usd.address);
    assert_eq!(pool.terms().interest_bps, 1_000);
    assert_eq!(
        w.guard.pool(&pool.address).unwrap().max_interest_bps,
        MAX_RATE
    );

    pool.fund(&(100 * ONE));
    pool.borrow(&w.borrower, &(100 * ONE), &(70 * ONE));
    refused!(
        w.guard.try_seize(&pool.address, &ONE),
        Error::CollateralPledged
    );
    let paid = w
        .guard
        .repay_and_seize(&pool.address, &w.borrower, &(100 * ONE), &(71 * ONE));
    assert!(paid >= 70 * ONE);
    assert_eq!(w.usd.balance(&pool.address), 30 * ONE + paid);
    assert_eq!(w.fund.balance(&pool.address), 0);
}

#[test]
fn every_pool_the_guard_builds_is_a_new_one() {
    let w = world(0);
    assert_ne!(built(&w).address, built(&w).address);
}

/// The company signs, and it still can't let a dishonest pool in.
#[test]
fn a_company_and_a_dishonest_pool_cannot_work_together() {
    let w = world(0);
    let bad = dishonest(&w);
    refused!(
        w.guard.try_approve_pool(&bad.address, &MAX_RATE),
        Error::NotBuiltHere
    );
    // So it can't lend with Covenant's protection, or settle anything.
    StellarAssetClient::new(&w.env, &w.usd.address).mint(&bad.address, &(100 * ONE));
    assert!(bad
        .try_borrow(&w.borrower, &(100 * ONE), &(70 * ONE))
        .is_err());
    refused!(
        w.guard
            .try_repay_and_seize(&bad.address, &w.borrower, &ONE, &(700 * ONE)),
        Error::PoolNotApproved
    );
    assert_eq!(w.fund.balance(&bad.address), 0);
}

/// A harder trick: start with dishonest code, plant false records, then switch
/// to the honest pool's exact code before asking for approval.
#[test]
fn a_dishonest_pool_that_switches_to_honest_code_is_refused() {
    let w = world(0);
    let bad = dishonest(&w);
    let honest = w.env.deployer().upload_contract_wasm(POOL);
    assert_eq!(honest.to_array(), crate::POOL_CODE);
    bad.change_code(&honest);
    let code = Executable::Wasm(BytesN::from_array(&w.env, &crate::POOL_CODE));
    assert_eq!(bad.address.executable(), Some(code)); // looks perfect
    assert!(!w.guard.is_built_here(&bad.address));
    refused!(
        w.guard.try_approve_pool(&bad.address, &MAX_RATE),
        Error::NotBuiltHere
    );
}

/// The company can't write off a loan itself: that needs the pool.
#[test]
fn a_company_cannot_erase_a_loan() {
    let w = world(0);
    let call = MockAuthInvoke {
        contract: &w.guard.address,
        fn_name: "record_payment",
        args: (&w.pool.address, &w.borrower, 0i128).into_val(&w.env),
        sub_invokes: &[],
    };
    assert!(w
        .guard
        .mock_auths(&[MockAuth {
            address: &w.issuer,
            invoke: &call,
        }])
        .try_record_payment(&w.pool.address, &w.borrower, &0)
        .is_err());
    assert_eq!(
        w.guard
            .loan(&w.pool.address, &w.borrower)
            .unwrap()
            .principal,
        700 * ONE
    );
}

/// A removed pool may come back, because the guard remembers building it.
#[test]
fn a_built_pool_can_be_removed_and_approved_again() {
    let w = world(0);
    let pool = built(&w).address;
    w.guard.close_pool(&pool);
    w.guard.remove_pool(&pool);
    assert!(!w.guard.can_lend(&pool));
    w.guard.approve_pool(&pool, &MAX_RATE);
    assert!(w.guard.can_lend(&pool));
}

#[test]
fn only_the_company_can_have_pools_built() {
    let w = world(0);
    w.env.deployer().upload_contract_wasm(POOL);
    // A removed pool, so nothing but the missing signature is in the way.
    w.pool.repay(&w.borrower, &w.borrower);
    w.guard.close_pool(&w.pool.address);
    w.guard.remove_pool(&w.pool.address);
    w.env.set_auths(&[]);
    let (g, cash) = (&w.guard, &w.usd.address);
    assert!(g.try_create_pool(&w.lender, cash, &terms(), &1).is_err());
    assert!(g.try_approve_pool(&w.pool.address, &1).is_err());
    w.env.mock_all_auths();
    g.approve_pool(&w.pool.address, &1);
}
