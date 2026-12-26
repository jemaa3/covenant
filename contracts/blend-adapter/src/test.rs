//! Covenant in front of a real Blend v2 pool. Every Blend contract here is the
//! official compiled one, deployed and activated as it would be on a network.
extern crate std;

use crate::{Adapter, AdapterClient, Error, Position};
use covenant_guard::{Error as GuardError, Guard, GuardClient};
use covenant_test_oracle::{TestOracle, TestOracleClient};
use soroban_sdk::{
    testutils::{Address as _, BytesN as _, IssuerFlags, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, String, Vec,
};

#[allow(clippy::too_many_arguments)]
mod real {
    pub mod backstop {
        soroban_sdk::contractimport!(file = "blend/backstop.wasm");
    }
    pub mod comet {
        soroban_sdk::contractimport!(file = "blend/comet.wasm");
    }
    pub mod emitter {
        soroban_sdk::contractimport!(file = "blend/emitter.wasm");
    }
    pub mod pool_factory {
        soroban_sdk::contractimport!(file = "blend/pool_factory.wasm");
    }
}
use crate::blend::{self, Client as BlendPool, Request, ReserveConfig};
use real::{backstop, comet, emitter, pool_factory};

const ACCOUNT_WASM: &[u8] = include_bytes!("../../../wasm/covenant_blend_account.wasm");
const ADAPTER_WASM: &[u8] = include_bytes!("../../../wasm/covenant_blend_adapter.wasm");
const ONE: i128 = 10_000_000;
const DAY: u64 = 86_400;
const NOTICE: u64 = 7 * DAY;
/// The most yearly interest the issuer agrees to pay: 200%.
const MAX_RATE: u32 = 20_000;

/// Opens the calls that a fixed signature would refuse, as Blend's own tests do.
struct World {
    env: Env,
    issuer: Address,
    lender: Address,
    borrower: Address,
    oracle: TestOracleClient<'static>,
    guard: GuardClient<'static>,
    adapter: AdapterClient<'static>,
    pool: BlendPool<'static>,
    fund: TokenClient<'static>,
    usd: TokenClient<'static>,
}

fn reserve(l_factor: u32) -> ReserveConfig {
    ReserveConfig {
        decimals: 7,
        c_factor: 8_000_000,
        l_factor,
        util: 7_500_000,
        max_util: 9_500_000,
        r_base: 100_000,
        r_one: 500_000,
        r_two: 5_000_000,
        r_three: 15_000_000,
        reactivity: 20,
        index: 0,
        supply_cap: 100_000_000 * ONE,
        enabled: true,
    }
}

/// Deploys Blend's own contracts and a pool that lends dollars against FUND.
fn real_blend(
    env: &Env,
    admin: &Address,
    oracle: &Address,
    fund: &Address,
    usd: &Address,
    fund_l_factor: u32,
) -> Address {
    let blnd = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let [backstop_id, factory_id] = core::array::from_fn(|_| Address::generate(env));
    let emitter_id = env.register(emitter::WASM, ());
    let comet_id = env.register(comet::WASM, ());
    StellarAssetClient::new(env, &blnd).mint(admin, &(2_001_000 * ONE));
    StellarAssetClient::new(env, usd).mint(admin, &(50_025 * ONE));
    let comet = comet::Client::new(env, &comet_id);
    comet.init(
        admin,
        &vec![env, blnd.clone(), usd.clone()],
        &vec![env, 8_000_000, 2_000_000],
        &vec![env, 1_000 * ONE, 25 * ONE],
        &30_000,
    );
    comet.join_pool(
        &(199_900 * ONE),
        &vec![env, 2_000_000 * ONE, 50_000 * ONE],
        admin,
    );
    emitter::Client::new(env, &emitter_id).initialize(&blnd, &backstop_id, &comet_id);
    env.register_at(
        &backstop_id,
        backstop::WASM,
        (
            comet_id,
            emitter_id,
            blnd.clone(),
            usd.clone(),
            factory_id.clone(),
            Vec::<(Address, i128)>::new(env),
        ),
    );
    let pool_hash = env.deployer().upload_contract_wasm(blend::WASM);
    env.register_at(
        &factory_id,
        pool_factory::WASM,
        (pool_factory::PoolInitMeta {
            backstop: backstop_id.clone(),
            blnd_id: blnd,
            pool_hash,
        },),
    );
    let id = pool_factory::Client::new(env, &factory_id).deploy(
        admin,
        &String::from_str(env, "Covenant"),
        &BytesN::<32>::random(env),
        oracle,
        &1_000_000,
        &4,
        &ONE,
    );
    let pool = BlendPool::new(env, &id);
    for (token, l_factor) in [(usd, 9_000_000), (fund, fund_l_factor)] {
        pool.queue_set_reserve(token, &reserve(l_factor));
        pool.set_reserve(token);
    }
    backstop::Client::new(env, &backstop_id).deposit(admin, &id, &(50_000 * ONE));
    pool.set_status(&3);
    pool.update_status();
    id
}

/// A FUND token under a guard, a real Blend pool with $10,000 in it, and a
/// borrower with 1,500 tokens. `fund_l_factor` of zero means that Blend never
/// lends FUND out.
fn world_with(fund_l_factor: u32) -> World {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().with_mut(|l| {
        l.timestamp = 1_790_000_000;
        l.sequence_number = 100;
        l.max_entry_ttl = 3_110_400;
    });
    let [issuer, lender, borrower, old_key, admin] =
        core::array::from_fn(|_| Address::generate(&env));
    let fund_sac = env.register_stellar_asset_contract_v2(old_key);
    fund_sac.issuer().set_flag(IssuerFlags::RevocableFlag);
    fund_sac.issuer().set_flag(IssuerFlags::ClawbackEnabledFlag);
    let fund_id = fund_sac.address();
    let usd_id = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();

    let guard_id = env.register(Guard, (&issuer, &fund_id, NOTICE));
    let guard = GuardClient::new(&env, &guard_id);
    StellarAssetClient::new(&env, &fund_id).set_admin(&guard_id);

    let oracle_id = env.register(TestOracle, (&admin,));
    let oracle = TestOracleClient::new(&env, &oracle_id);
    oracle.set_price(&fund_id, &ONE);
    oracle.set_price(&usd_id, &ONE);
    let pool_id = real_blend(&env, &admin, &oracle_id, &fund_id, &usd_id, fund_l_factor);

    env.deployer().upload_contract_wasm(ACCOUNT_WASM);
    let adapter_id = env.register(Adapter, (&guard_id, &pool_id, &fund_id, &usd_id));
    covenant_guard::pretend_built(&env, &guard_id, &adapter_id);
    guard.approve_pool(&adapter_id, &MAX_RATE);

    guard.mint(&borrower, &(1_500 * ONE));
    let mint = StellarAssetClient::new(&env, &usd_id);
    mint.mint(&lender, &(10_000 * ONE));
    mint.mint(&issuer, &(5_000 * ONE));
    mint.mint(&borrower, &(100 * ONE));
    let w = World {
        oracle,
        guard,
        adapter: AdapterClient::new(&env, &adapter_id),
        pool: BlendPool::new(&env, &pool_id),
        fund: TokenClient::new(&env, &fund_id),
        usd: TokenClient::new(&env, &usd_id),
        env,
        issuer,
        lender,
        borrower,
    };
    direct(&w, &w.lender, 0, &w.usd.address, 10_000 * ONE);
    w
}

/// Someone uses Blend without the adapter.
fn direct(w: &World, who: &Address, request_type: u32, token: &Address, amount: i128) {
    let request = Request {
        request_type,
        address: token.clone(),
        amount,
    };
    w.pool.submit(who, who, who, &vec![&w.env, request]);
}

/// The borrower has a $500 loan against 1,000 tokens.
fn world() -> World {
    let w = world_with(0);
    w.adapter.borrow(&w.borrower, &(1_000 * ONE), &(500 * ONE));
    w
}

fn wait(w: &World, secs: u64) {
    w.env.ledger().with_mut(|l| {
        l.timestamp += secs;
        l.sequence_number += (secs / 5) as u32;
    });
}

fn recorded(w: &World) -> i128 {
    w.guard
        .loan(&w.adapter.address, &w.borrower)
        .map_or(0, |l| l.principal)
}

macro_rules! refused {
    ($call:expr, $err:expr) => {
        assert_eq!($call.unwrap_err().unwrap(), $err.into())
    };
}

#[test]
fn a_loan_through_the_adapter_is_a_real_blend_loan() {
    let w = world();
    assert_eq!(w.fund.balance(&w.pool.address), 1_000 * ONE);
    assert_eq!(w.usd.balance(&w.borrower), 600 * ONE);
    assert_eq!(recorded(&w), 500 * ONE);
    let p = w.adapter.position(&w.borrower);
    assert_eq!(p.collateral, 1_000 * ONE);
    assert_eq!(p.debt, 500 * ONE);
    // Blend itself agrees.
    let held = w.pool.get_positions(&w.adapter.account(&w.borrower));
    assert_eq!((held.collateral.len(), held.liabilities.len()), (1, 1));
}

#[test]
fn tokens_in_blend_cannot_be_seized_or_frozen() {
    let w = world();
    for holder in [&w.pool.address, &w.adapter.address] {
        refused!(
            w.guard.try_seize(holder, &ONE),
            GuardError::CollateralPledged
        );
        refused!(
            w.guard.try_set_frozen(holder, &true),
            GuardError::CollateralPledged
        );
    }
    assert_eq!(w.fund.balance(&w.pool.address), 1_000 * ONE);
}

/// The whole point: Blend's lenders are repaid with interest, and the issuer
/// gets the tokens, in one call.
#[test]
fn the_issuer_repays_blend_and_gets_the_tokens() {
    let w = world();
    wait(&w, 30 * DAY);
    let debt = w.adapter.position(&w.borrower).debt;
    assert!(debt > 500 * ONE);
    let cash = w.usd.balance(&w.pool.address);

    let paid = w.guard.repay_and_seize(
        &w.adapter.address,
        &w.borrower,
        &(1_000 * ONE),
        &(510 * ONE),
    );
    assert_eq!(paid, debt);
    assert_eq!(w.usd.balance(&w.pool.address), cash + debt);
    assert_eq!(w.usd.balance(&w.issuer), 5_000 * ONE - debt);
    assert_eq!(w.fund.balance(&w.pool.address), 0);
    assert_eq!(w.fund.balance(&w.adapter.address), 0);
    assert_eq!(w.usd.balance(&w.adapter.address), 0);
    assert_eq!(recorded(&w), 0);
    let empty = Position {
        collateral: 0,
        debt: 0,
    };
    assert_eq!(w.adapter.position(&w.borrower), empty);
}

/// For comparison: the same Blend pool without Covenant. The issuer empties it
/// and the lenders are left with a loan that nothing backs.
#[test]
fn without_covenant_the_issuer_empties_the_blend_pool() {
    let w = world_with(0);
    let sac = w.env.register_stellar_asset_contract_v2(w.issuer.clone());
    sac.issuer().set_flag(IssuerFlags::RevocableFlag);
    sac.issuer().set_flag(IssuerFlags::ClawbackEnabledFlag);
    let plain = StellarAssetClient::new(&w.env, &sac.address());
    w.oracle.set_price(&plain.address, &ONE);
    w.pool.set_status(&0);
    w.pool.queue_set_reserve(&plain.address, &reserve(0));
    wait(&w, 8 * DAY);
    w.pool.set_reserve(&plain.address);
    plain.mint(&w.borrower, &(1_000 * ONE));
    direct(&w, &w.borrower, 2, &plain.address, 1_000 * ONE);
    direct(&w, &w.borrower, 4, &w.usd.address, 500 * ONE);

    plain.clawback(&w.pool.address, &(1_000 * ONE));
    let held = w.pool.get_positions(&w.borrower);
    assert_eq!(held.liabilities.len(), 1);
    assert_eq!(
        TokenClient::new(&w.env, &plain.address).balance(&w.pool.address),
        0
    );
}

#[test]
fn a_seizure_that_fails_leaves_blend_untouched() {
    let w = world();
    let seize = |amount: i128, max: i128| {
        w.guard
            .try_repay_and_seize(&w.adapter.address, &w.borrower, &amount, &max)
    };
    let cash = w.usd.balance(&w.pool.address);
    assert!(seize(1_000 * ONE + 1, 510 * ONE).is_err()); // more than there is
    refused!(seize(1_000 * ONE, 499 * ONE), GuardError::RepaymentTooHigh);
    w.usd.transfer(&w.issuer, &w.lender, &(4_900 * ONE)); // now it can't pay
    assert!(seize(1_000 * ONE, 510 * ONE).is_err());
    assert_eq!(w.usd.balance(&w.pool.address), cash);
    assert_eq!(w.adapter.position(&w.borrower).debt, 500 * ONE);
    assert_eq!(w.fund.balance(&w.pool.address), 1_000 * ONE);
}

#[test]
fn the_borrower_repays_and_gets_everything_back() {
    let w = world();
    refused!(
        w.adapter.try_withdraw_collateral(&w.borrower),
        Error::DebtNotRepaid
    );
    wait(&w, 10 * DAY);
    let debt = w.adapter.position(&w.borrower).debt;
    let before = w.usd.balance(&w.borrower);
    assert_eq!(w.adapter.repay(&w.borrower, &w.borrower), debt);
    assert_eq!(w.usd.balance(&w.borrower), before - debt); // change returned
    assert_eq!(recorded(&w), 0);
    assert_eq!(w.adapter.withdraw_collateral(&w.borrower), 1_000 * ONE);
    assert_eq!(w.fund.balance(&w.borrower), 1_500 * ONE);
    refused!(
        w.adapter.try_withdraw_collateral(&w.borrower),
        Error::NoLoan
    );
    refused!(w.adapter.try_repay(&w.borrower, &w.borrower), Error::NoLoan);
    // The same account is used again for the next loan.
    w.adapter.borrow(&w.borrower, &(100 * ONE), &(50 * ONE));
    assert_eq!(recorded(&w), 50 * ONE);
}

#[test]
fn a_part_payment_lowers_the_debt_and_the_record() {
    let w = world();
    w.adapter.repay_part(&w.borrower, &w.borrower, &(200 * ONE));
    let debt = w.adapter.position(&w.borrower).debt;
    assert!((debt - 300 * ONE).abs() <= 1);
    assert_eq!(recorded(&w), debt.min(500 * ONE));
    let too_much = w
        .adapter
        .try_repay_part(&w.borrower, &w.borrower, &(400 * ONE));
    refused!(too_much, Error::InvalidAmount);
    let paid = w.guard.repay_and_seize(
        &w.adapter.address,
        &w.borrower,
        &(1_000 * ONE),
        &(301 * ONE),
    );
    assert_eq!(paid, debt);
}

#[test]
fn two_borrowers_have_separate_positions() {
    let w = world();
    let other = Address::generate(&w.env);
    w.guard.mint(&other, &(200 * ONE));
    w.adapter.borrow(&other, &(200 * ONE), &(100 * ONE));
    assert_ne!(w.adapter.account(&other), w.adapter.account(&w.borrower));
    w.guard
        .repay_and_seize(&w.adapter.address, &other, &(200 * ONE), &(101 * ONE));
    assert_eq!(w.adapter.position(&w.borrower).debt, 500 * ONE);
    assert_eq!(w.fund.balance(&w.pool.address), 1_000 * ONE);
}

/// The price falls and Blend sells part of the position, the way it always
/// does. Covenant doesn't get in the way, and settles what's left.
#[test]
fn blend_can_still_liquidate_and_the_rest_can_be_settled() {
    let w = world();
    w.oracle.set_price(&w.fund.address, &(ONE * 6 / 10));
    let account = w.adapter.account(&w.borrower);
    w.pool.new_auction(
        &0,
        &account,
        &vec![&w.env, w.usd.address.clone()],
        &vec![&w.env, w.fund.address.clone()],
        &80,
    );
    // While the auction is open, Blend allows no other change.
    assert!(w
        .guard
        .try_repay_and_seize(&w.adapter.address, &w.borrower, &ONE, &(510 * ONE))
        .is_err());
    wait(&w, 200 * 5);
    let buyer = Address::generate(&w.env);
    StellarAssetClient::new(&w.env, &w.usd.address).mint(&buyer, &(1_000 * ONE));
    let request = |request_type, address: &Address, amount| Request {
        request_type,
        address: address.clone(),
        amount,
    };
    w.pool.submit(
        &buyer,
        &buyer,
        &buyer,
        &vec![
            &w.env,
            request(6, &account, 100),
            request(5, &w.usd.address, 500 * ONE),
            request(3, &w.fund.address, 1_000 * ONE),
        ],
    );
    let left = w.adapter.position(&w.borrower);
    assert!(left.debt < 260 * ONE && left.collateral < 1_000 * ONE);
    assert!(w.fund.balance(&buyer) > 0);

    // The record still says $500 until someone brings it up to date.
    refused!(
        w.guard
            .try_repay_and_seize(&w.adapter.address, &w.borrower, &ONE, &(510 * ONE)),
        GuardError::DebtBelowRecord
    );
    w.env.set_auths(&[]);
    w.adapter.sync(&w.borrower);
    assert_eq!(recorded(&w), left.debt);
    w.env.mock_all_auths();
    w.guard.repay_and_seize(
        &w.adapter.address,
        &w.borrower,
        &left.collateral,
        &(510 * ONE),
    );
    assert_eq!(recorded(&w), 0);
}

/// If Blend could lend the tokens out, they might be gone when needed.
#[test]
fn a_blend_pool_that_lends_the_tokens_out_is_refused() {
    let w = world_with(9_000_000);
    refused!(
        w.adapter
            .try_borrow(&w.borrower, &(1_000 * ONE), &(500 * ONE)),
        Error::CollateralIsLent
    );
}

#[test]
fn blend_decides_how_much_can_be_borrowed() {
    let w = world_with(0);
    // 1,000 tokens x 0.8 x 0.9 allows a little under $720.
    assert!(w
        .adapter
        .try_borrow(&w.borrower, &(1_000 * ONE), &(721 * ONE))
        .is_err());
    assert_eq!(recorded(&w), 0);
    w.adapter.borrow(&w.borrower, &(1_000 * ONE), &(719 * ONE));
}

#[test]
fn no_new_loans_once_the_issuer_closes_the_adapter() {
    let w = world();
    let other = Address::generate(&w.env);
    w.guard.mint(&other, &(100 * ONE));
    w.guard.close_pool(&w.adapter.address);
    refused!(
        w.adapter.try_borrow(&other, &(100 * ONE), &(50 * ONE)),
        Error::LendingClosed
    );
    refused!(
        w.guard.try_remove_pool(&w.adapter.address),
        GuardError::LoansOutstanding
    );
    w.adapter.repay(&w.borrower, &w.borrower);
    w.guard.remove_pool(&w.adapter.address);
}

#[test]
fn only_the_right_people_can_use_the_adapter() {
    let w = world();
    let thief = Address::generate(&w.env);
    w.env.set_auths(&[]);
    let (a, b) = (&w.adapter, &w.borrower);
    assert!(a.try_borrow(b, &ONE, &ONE).is_err());
    assert!(a.try_repay(b, b).is_err());
    assert!(a.try_repay_part(b, b, &ONE).is_err());
    assert!(a.try_withdraw_collateral(b).is_err());
    assert!(a.try_settle(&thief, b).is_err());
    assert!(a.try_release_to_guard(b, &ONE).is_err());
    // The borrower's account answers to the adapter alone.
    let withdraw = Request {
        request_type: 3,
        address: w.fund.address.clone(),
        amount: ONE,
    };
    let account = a.account(b);
    assert!(crate::AccountClient::new(&w.env, &account)
        .try_submit(&account, &thief, &vec![&w.env, withdraw])
        .is_err());
}

/// Tokens that someone puts in Blend without the adapter are protected too, but
/// the issuer has no way to settle for them.
#[test]
fn known_limit_tokens_supplied_without_the_adapter_cannot_be_settled() {
    let w = world_with(0);
    direct(&w, &w.borrower, 2, &w.fund.address, 100 * ONE);
    refused!(
        w.guard.try_seize(&w.pool.address, &(100 * ONE)),
        GuardError::CollateralPledged
    );
    assert!(w
        .guard
        .try_repay_and_seize(&w.adapter.address, &w.borrower, &(100 * ONE), &ONE)
        .is_err());
}

/// Even with nothing owed, only the guard may move a borrower's tokens out.
#[test]
fn a_stranger_cannot_release_tokens_from_blend() {
    let w = world();
    w.adapter.repay(&w.borrower, &w.borrower);
    w.env.set_auths(&[]);
    assert!(w.adapter.try_release_to_guard(&w.borrower, &ONE).is_err());
    assert_eq!(w.fund.balance(&w.pool.address), 1_000 * ONE);
}

/// Settling skips the guard's own record, so it needs the guard's signature.
#[test]
fn settling_on_blend_needs_the_guard() {
    let w = world();
    w.env.mock_all_auths_allowing_non_root_auth();
    w.adapter.settle(&w.issuer, &w.borrower);
    let signers: std::vec::Vec<_> = w.env.auths().into_iter().map(|(who, _)| who).collect();
    assert!(signers.contains(&w.guard.address));
    w.env.set_auths(&[]);
    assert!(w.adapter.try_settle(&w.issuer, &w.borrower).is_err());
}

/// The path a company really uses: the guard builds the compiled adapter.
#[test]
fn the_guard_builds_an_adapter_that_works() {
    let w = world_with(0);
    w.env.deployer().upload_contract_wasm(ADAPTER_WASM);
    let id = w
        .guard
        .create_blend_adapter(&w.pool.address, &w.usd.address, &MAX_RATE);
    let adapter = AdapterClient::new(&w.env, &id);
    adapter.borrow(&w.borrower, &(1_000 * ONE), &(500 * ONE));
    refused!(
        w.guard.try_seize(&w.pool.address, &ONE),
        GuardError::CollateralPledged
    );
    w.guard
        .repay_and_seize(&id, &w.borrower, &(1_000 * ONE), &(501 * ONE));
    assert_eq!(w.fund.balance(&w.pool.address), 0);
}

/// An adapter in front of a fake Blend would let its owner invent debts.
#[test]
fn a_fake_blend_is_refused() {
    let w = world_with(0);
    w.env.deployer().upload_contract_wasm(ADAPTER_WASM);
    let fake = w.env.register(comet::WASM, ()); // real code, but not Blend's pool
    for target in [&fake, &w.usd.address, &w.lender] {
        assert!(w
            .guard
            .try_create_blend_adapter(target, &w.usd.address, &MAX_RATE)
            .is_err());
    }
}

/// The same check in the source itself, with the reason for the refusal.
#[test]
#[should_panic(expected = "Error(Contract, #207)")]
fn the_adapter_says_that_this_is_not_blend() {
    let w = world_with(0);
    let fake = w.env.register(comet::WASM, ());
    let args = (&w.guard.address, &fake, &w.fund.address, &w.usd.address);
    w.env.register(Adapter, args);
}

#[test]
fn only_the_company_can_have_an_adapter_built() {
    let w = world_with(0);
    w.env.deployer().upload_contract_wasm(ADAPTER_WASM);
    let build = || {
        w.guard
            .try_create_blend_adapter(&w.pool.address, &w.usd.address, &MAX_RATE)
            .is_ok()
    };
    w.env.set_auths(&[]);
    assert!(!build());
    w.env.mock_all_auths();
    assert!(build());
}

#[test]
fn the_fixed_code_is_the_published_code() {
    // The hashes are read while compiling. Read one again here, digit by digit.
    let text = "00ff".repeat(16);
    assert_eq!(crate::hash(&text)[..4], [0, 255, 0, 255]);
    let env = Env::default();
    for (code, wasm) in [
        (crate::BLEND_CODE, blend::WASM),
        (crate::ACCOUNT_CODE, ACCOUNT_WASM),
    ] {
        assert_eq!(env.deployer().upload_contract_wasm(wasm).to_array(), code);
    }
}
