//! The account on its own, with a stand-in for Blend that writes down what it
//! was asked. The adapter's tests run the compiled account with the real Blend.
use crate::{Account, AccountClient, Positions, Request};
use soroban_sdk::{
    contract, contractimpl, symbol_short, testutils::Address as _, vec, Address, Env, Map, Vec,
};

#[contract]
struct Recorder;

#[contractimpl]
impl Recorder {
    pub fn submit(
        env: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<Request>,
    ) -> Positions {
        let asked = (from, spender, to, requests.get_unchecked(0).amount);
        env.storage()
            .instance()
            .set(&symbol_short!("asked"), &asked);
        Positions {
            collateral: Map::new(&env),
            liabilities: Map::new(&env),
            supply: Map::new(&env),
        }
    }
}

fn account(env: &Env) -> (AccountClient<'static>, Address, Address) {
    let adapter = Address::generate(env);
    let blend = env.register(Recorder, ());
    let id = env.register(Account, (&adapter, &blend));
    (AccountClient::new(env, &id), adapter, blend)
}

fn request(env: &Env) -> Vec<Request> {
    vec![
        env,
        Request {
            request_type: 2,
            address: Address::generate(env),
            amount: 7,
        },
    ]
}

#[test]
fn requests_reach_blend_in_the_accounts_own_name() {
    let env = Env::default();
    env.mock_all_auths();
    let (account, adapter, blend) = account(&env);
    let [payer, receiver] = core::array::from_fn(|_| Address::generate(&env));
    account.submit(&payer, &receiver, &request(&env));
    assert_eq!(env.auths()[0].0, adapter);
    let asked: (Address, Address, Address, i128) = env
        .as_contract(&blend, || {
            env.storage().instance().get(&symbol_short!("asked"))
        })
        .unwrap();
    assert_eq!(asked, (account.address.clone(), payer, receiver, 7));
}

#[test]
fn only_the_adapter_can_use_the_account() {
    let env = Env::default();
    let (account, _, blend) = account(&env);
    let stranger = Address::generate(&env);
    assert!(account
        .try_submit(&stranger, &stranger, &request(&env))
        .is_err());
    let asked = env.as_contract(&blend, || {
        env.storage().instance().has(&symbol_short!("asked"))
    });
    assert!(!asked);
}
