//! Everything as it runs on the network: the factory builds the real compiled
//! guard, which builds the real compiled pool.
use crate::{Factory, FactoryClient, GUARD_CODE};
use soroban_sdk::{
    testutils::{Address as _, IssuerFlags},
    token::{StellarAssetClient, TokenClient},
    Address, Env,
};

mod guard {
    soroban_sdk::contractimport!(file = "../../wasm/covenant_guard.wasm");
}
mod pool {
    soroban_sdk::contractimport!(file = "../../wasm/covenant_pool.wasm");
}
mod bad_pool {
    soroban_sdk::contractimport!(file = "../../wasm/covenant_bad_pool.wasm");
}

const ONE: i128 = 10_000_000;

struct World {
    env: Env,
    factory: FactoryClient<'static>,
    issuer: Address,
    lender: Address,
    fund: Address,
    usd: Address,
}

fn world() -> World {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    let [issuer, lender, old_key, bank] = core::array::from_fn(|_| Address::generate(&env));
    let sac = env.register_stellar_asset_contract_v2(old_key);
    sac.issuer().set_flag(IssuerFlags::RevocableFlag);
    sac.issuer().set_flag(IssuerFlags::ClawbackEnabledFlag);
    env.deployer().upload_contract_wasm(guard::WASM);
    env.deployer().upload_contract_wasm(pool::WASM);
    let id = env.register(Factory, ());
    World {
        factory: FactoryClient::new(&env, &id),
        fund: sac.address(),
        usd: env.register_stellar_asset_contract_v2(bank).address(),
        env,
        issuer,
        lender,
    }
}

fn new_guard(w: &World) -> guard::Client<'static> {
    let id = w.factory.create_guard(&w.issuer, &w.fund, &604_800);
    guard::Client::new(&w.env, &id)
}

#[test]
fn the_fixed_guard_code_is_the_published_code() {
    // The hashes are read while compiling. Read one again here, digit by digit.
    let text = "00ff".repeat(16);
    assert_eq!(crate::hash(&text)[..4], [0, 255, 0, 255]);
    let env = Env::default();
    let real = env.deployer().upload_contract_wasm(guard::WASM);
    assert_eq!(real.to_array(), GUARD_CODE);
}

#[test]
fn a_guard_from_the_factory_protects_a_loan() {
    let w = world();
    let g = new_guard(&w);
    assert_eq!(w.factory.token_of(&g.address), Some(w.fund.clone()));
    assert_eq!((g.issuer(), g.token()), (w.issuer.clone(), w.fund.clone()));
    StellarAssetClient::new(&w.env, &w.fund).set_admin(&g.address);

    let terms = guard::Terms {
        price: ONE,
        max_ltv_bps: 7_000,
        interest_bps: 0,
        term_secs: 86_400,
    };
    let p = pool::Client::new(&w.env, &g.create_pool(&w.lender, &w.usd, &terms, &2_000));
    let borrower = Address::generate(&w.env);
    g.mint(&borrower, &(1_000 * ONE));
    let mint = StellarAssetClient::new(&w.env, &w.usd);
    mint.mint(&w.lender, &(700 * ONE));
    mint.mint(&w.issuer, &(700 * ONE));
    p.fund(&(700 * ONE));
    p.borrow(&borrower, &(1_000 * ONE), &(700 * ONE));

    assert!(g.try_seize(&p.address, &ONE).is_err());
    let paid = g.repay_and_seize(&p.address, &borrower, &(1_000 * ONE), &(700 * ONE));
    assert_eq!(paid, 700 * ONE);
    assert_eq!(
        TokenClient::new(&w.env, &w.usd).balance(&p.address),
        700 * ONE
    );
}

/// The compiled guard has no test shortcut: it refuses a dishonest pool.
#[test]
fn the_compiled_guard_refuses_a_dishonest_pool() {
    let w = world();
    let g = new_guard(&w);
    let bad = w
        .env
        .register(bad_pool::WASM, (&g.address, &w.fund, &w.usd, &w.lender));
    assert_eq!(
        g.try_approve_pool(&bad, &2_000).unwrap_err().unwrap(),
        guard::Error::NotBuiltHere.into()
    );
}

/// The same code from anywhere else might have started as something different.
#[test]
fn a_guard_from_elsewhere_is_not_vouched_for() {
    let w = world();
    let other = w
        .env
        .register(guard::WASM, (&w.issuer, &w.fund, 604_800u64));
    assert_eq!(w.factory.token_of(&other), None);
}

#[test]
fn guards_are_separate_and_need_the_companys_signature() {
    let w = world();
    assert_ne!(new_guard(&w).address, new_guard(&w).address);
    w.env.set_auths(&[]);
    assert!(w
        .factory
        .try_create_guard(&w.issuer, &w.fund, &604_800)
        .is_err());
}
