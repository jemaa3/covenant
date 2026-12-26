//! Thousands of random actions, checking after each one that no loan has lost
//! its collateral. The seeds are fixed, so a failure can be replayed.
use super::*;
use std::vec::Vec;

/// A small random number generator (xorshift), so the tests need no new package.
struct Dice(u64);

impl Dice {
    fn roll(&mut self, below: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % below
    }
}

/// Returns how many actions succeeded, so we know the test isn't idle.
fn play(seed: u64, actions: u32) -> u32 {
    let w = world(1_200);
    w.env.cost_estimate().budget().reset_unlimited();
    let mint_usd = StellarAssetClient::new(&w.env, &w.usd.address);
    let people: Vec<Address> = (0..4).map(|_| Address::generate(&w.env)).collect();
    for p in people.iter().chain([&w.issuer, &w.borrower]) {
        mint_usd.mint(p, &(100_000 * ONE));
        w.guard.mint(p, &(10_000 * ONE));
    }
    w.pool.fund(&(4_000 * ONE));
    let pool = &w.pool.address;
    let mut borrowers = people;
    borrowers.push(w.borrower.clone());

    let mut dice = Dice(seed);
    let mut worked = 0;
    // What the lender should have in the pool: money paid in, money repaid,
    // less money lent. It may only fall when a loan goes out.
    for step in 0..actions {
        let who = &borrowers[dice.roll(5) as usize];
        let tokens = (dice.roll(1_000) as i128 + 1) * ONE;
        let owed = w.pool.debt(who);
        let cash = w.usd.balance(pool);
        let action = dice.roll(16);
        let ok = match action {
            0..=2 => w
                .pool
                .try_borrow(who, &tokens, &(tokens * dice.roll(80) as i128 / 100))
                .is_ok(),
            3 => w.pool.try_repay(who, who).is_ok(),
            4 => w.pool.try_withdraw_collateral(who).is_ok(),
            5 => {
                let ok = w
                    .guard
                    .try_repay_and_seize(pool, who, &tokens, &(2_000 * ONE))
                    .is_ok();
                if ok {
                    assert_eq!(w.usd.balance(pool), cash + owed, "seed {seed} step {step}");
                    assert_eq!(w.pool.debt(who), 0);
                }
                ok
            }
            6 => w.pool.try_buy_defaulted(&w.issuer, who).is_ok(),
            7 => w.pool.try_claim_default(who).is_ok(),
            8 => w.guard.try_seize(pool, &tokens).is_ok(),
            9 => w.guard.try_set_frozen(pool, &true).is_ok(),
            10 => w.guard.try_close_pool(pool).is_ok() && w.guard.try_remove_pool(pool).is_ok(),
            11 => w.guard.try_approve_pool(pool, &MAX_RATE).is_ok(),
            12 => w.guard.try_seize(who, &tokens).is_ok(),
            13 | 14 => {
                let part = tokens.min(owed - 1);
                w.pool.try_repay_part(who, who, &part).is_ok()
            }
            _ => {
                wait(&w, dice.roll(TERM));
                true
            }
        };
        worked += u32::from(ok);

        let loans = borrowers.iter().filter_map(|b| w.pool.loan(b));
        let (mut lent, mut pledged) = (0, 0);
        for l in loans {
            assert!(l.collateral >= 0 && l.principal >= 0);
            lent += l.principal;
            pledged += l.collateral;
        }
        assert_eq!(w.pool.outstanding(), lent, "seed {seed} step {step}");
        assert_eq!(w.pool.pledged(), pledged, "seed {seed} step {step}");
        // The guard's own records agree with the pool's, loan by loan.
        for b in &borrowers {
            let recorded = w.guard.loan(pool, b).map_or(0, |l| l.principal);
            let real = w.pool.loan(b).map_or(0, |l| l.principal);
            assert_eq!(recorded, real, "seed {seed} step {step} action {action}");
        }
        // The promise: while any loan is open, the pool holds all collateral
        // and stays protected.
        if lent > 0 {
            let held = w.fund.balance(pool);
            assert!(held >= pledged, "seed {seed} step {step} action {action}");
            assert!(w.guard.is_protected(pool), "seed {seed} step {step}");
        }
    }
    worked
}

#[test]
fn random_actions_never_leave_a_loan_without_collateral() {
    for seed in 1..=12 {
        assert!(play(seed * 7_919, 250) > 40, "seed {seed} did too little");
    }
}
