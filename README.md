# Covenant

**Some token companies can take their tokens back at any time, so lenders are afraid to accept them. Covenant makes the company repay the lender first.**

Covenant is a smart contract on Stellar. A token's issuer hands it the token's admin powers, then locks its own key. The issuer can still seize tokens. If those tokens back a loan, the lender is repaid in the same transaction, or nothing happens.

## See it in 20 seconds

**[Play the live demo](https://covenant-stellar.vercel.app)**. No wallet needed. You're the token company: take the tokens back from two lenders and see what happens to each.

[![Two lenders after the company takes its tokens back. Without Covenant, the lender has nothing left. With Covenant, the attempt is refused and nothing moves.](docs/demo.png)](https://covenant-stellar.vercel.app)

## The problem

Issuers of regulated tokens keep the power to freeze and claw back balances. They often need it for legal reasons. But a lender who accepts such a token as collateral can lose it overnight.

In October 2026, [RedStone Research](https://www.redstone.finance/research/next-phase-rwa-stellar-2026/) counted $3.56 billion of tokenized assets on Stellar, with only $4.2 million (about 0.1%) used as lending collateral. It names clawback as one of the reasons, along with freezing, holder approval and slow redemption. Covenant tackles clawback and freezing, not the other two.

## Who would use it

| Who | What they get | What they do |
| --- | --- | --- |
| Token issuers | Holders can borrow instead of selling, which is a reason to hold the token | Hand the admin role to the guard, lock the old key, approve pools |
| Lending protocols | Collateral they would otherwise have to avoid | Add four functions to a pool: `outstanding`, `debt`, `repay` and `release_to_guard`, and check `can_lend` before each loan |
| Institutional lenders | A repayment rule enforced by code, which they can check on the ledger before lending | Lend through a protected pool |
| Tokenization platforms | A "loan-ready" option to offer the issuers they serve | Set up the guard when they issue a token |

The issuer decides first, because it gives something up. It does so to make its token more useful. It can start with a separate loan-ready token and leave its existing one alone.

This is our reasoning, not customer feedback. No issuer, protocol or lender has confirmed they would use it yet.

## How to run

You need [Node.js](https://nodejs.org) 24 or newer. You don't need a wallet or any keys.

```sh
cd web
npm install
npm run dev
```

Open the address it prints. **Play the demo** instantly replays a real recorded run. **Run it live** creates two fresh loans on the test network, one without Covenant and one with it. Either way, you play the company and try to take the collateral back.

## See it on the ledger

From the latest recorded run ([all links](web/src/last-run.json)):

<!-- links:start -->
- [Covenant guard contract](https://stellar.expert/explorer/testnet/contract/CAQYWJK5ZSJU3OIIP6QGHTYTKMCYCNO6UFTSEYFDQR3IFUPVR7KAR3WP) `CAQYWJK5ZSJU3OIIP6QGHTYTKMCYCNO6UFTSEYFDQR3IFUPVR7KAR3WP`
- [Lending pool contract](https://stellar.expert/explorer/testnet/contract/CCOTZOPGH2G6U6257Y7JN4OD7KHICZVI5V5ZW46E3NZZ5CUQ33UWQ2ZB) `CCOTZOPGH2G6U6257Y7JN4OD7KHICZVI5V5ZW46E3NZZ5CUQ33UWQ2ZB`
- [Issuer hands over its powers](https://stellar.expert/explorer/testnet/tx/afb5b1254f65278914e78af7e58b399899c26cb5b1568dd127f0f5feb1a3978f)
- [Issuer locks its old key](https://stellar.expert/explorer/testnet/tx/3ab2d52ed1d9be847a689fdc6e2e271b2cd8ad059e09c37f93ca8fbb64aae786)
- [Without Covenant: collateral seized](https://stellar.expert/explorer/testnet/tx/52e0d490f17eea42f74885b1e1e56ced04e0f0f8f3b16ce8f6fa787398d2da41)
- [With Covenant: seizure refused](https://stellar.expert/explorer/testnet/tx/851bd286c3aac4788e81e26e90d14dc6367ca257714f5c447780945952568a32)
- [With Covenant: repaid, then seized](https://stellar.expert/explorer/testnet/tx/0f33f280565d2fba12ec90954154c87d2a1dd8fe0590a49e159bc7290dd6d808)
<!-- links:end -->

The refused seizure is a real failed transaction. Wallets normally stop at simulation and leave no trace, so the demo sends it anyway to give you something to check.

## How it works

```
        issuer ──── seize / freeze / mint ────▶ GUARD ──── admin of ────▶ token (SAC)
      (new key)                                   │
                                                  │ is it pledged? what is owed?
                                                  ▼
       borrower ◀──── loan / collateral ────▶  POOL  ◀──── money ──── lender
```

| Contract | Job |
| --- | --- |
| [`guard`](contracts/guard/src/lib.rs) | Holds the token's admin powers and enforces the rule |
| [`pool`](contracts/pool/src/lib.rs) | A small lending pool that only lends when the guard is in control |

**Setup order matters.** The issuer moves the token's admin role to the guard first, then sets its original key's weight to zero. The other way round, the powers would be stuck with a dead key. The guard alone already protects collateral in a pool. The lock closes what's left: on Stellar, the issuing account can still mint tokens, and freeze or claw them back from ordinary wallets, after the admin role moves. See [question 2](#2-can-an-issuer-bypass-covenant).

**What the issuer can do through the guard**

| Action | Rule |
| --- | --- |
| `seize` | Any ordinary wallet. Refused for a protected pool |
| `repay_and_seize` | Repays the loan in full, then seizes. All or nothing, with a cap on what the issuer pays |
| `set_frozen` | Any ordinary wallet. Refused for a protected pool |
| `close_pool`, `remove_pool` | Stops new loans at once. Protection ends only when every loan is closed |
| `propose_exit`, `finish_exit` | Moves the powers elsewhere, after public notice and with no loans open |

## Hard questions

### 1. How does the contract enforce repayment?

The token's admin role belongs to the guard, so only the guard can claw back tokens that a pool holds. Its `seize` function refuses any approved pool. The other route, `repay_and_seize`, does three things in one transaction: it pays the borrower's whole debt from the issuer's account, has the pool release the collateral, then claws it back. If any part fails, all of it is undone.

### 2. Can an issuer bypass Covenant?

Not for collateral in an approved pool, as long as the pool's own code is sound. We looked for ways around it:

| Attempt | Result |
| --- | --- |
| Seize or freeze the pool directly | The guard refuses |
| Use the token's original key on the pool | Fails. Stellar's built-in clawback only reaches ordinary wallets, and the token contract only obeys the guard |
| Take the admin role back with the original key | Fails. Only the current admin, the guard, can move it |
| Remove the pool, or leave Covenant, during a loan | The guard refuses until every loan is closed |
| Change the guard's code | It has no upgrade function |

What the issuer can still do is listed under [Limits](#limits).

### 3. What happens if the borrower defaults?

Until the loan is due, the lender waits. After that, the lender can call `claim_default` and keep the collateral. Until they claim it, it stays protected. **Once it reaches the lender's own wallet, protection ends**, and the issuer could seize it. A production version should sell or redeem the collateral straight from the pool. There are no price-based liquidations yet.

### 4. What if the lending pool is malicious?

The guard believes the debt a pool reports, so a bad pool can do harm. The issuer has to review a pool's code before approving it. These limit the damage:

- The issuer sets `max_repayment`, and its signature covers the exact amount, so a pool can't take more than it approved.
- A pool can only affect tokens and money placed in it. It can't touch other pools or wallets.
- The issuer can call `close_pool` at any time to stop new loans.

A bad pool can still report a false debt, or block a seizure by refusing to cooperate. Lenders and borrowers must trust the pool's code too, as with any lending app.

### 5. How does this fit with Stellar's own clawback?

Covenant uses it, and doesn't change or replace it. Stellar lets an asset's contract have another contract as its admin. The guard takes that role and calls the standard `clawback` and `set_authorized` functions, with a rule in front. Wallets and apps see an ordinary Stellar asset. The asset must have clawback enabled before the tokens are issued.

## Tests

```sh
cargo test                       # contract tests, including attempts to dodge the rule
cd web && npm run testnet        # full scenario on the live test network, about a minute
```

`npm run testnet` uploads the contracts, plays the whole demo, checks every balance and confirms the refusal on a public server. If everything passes, it saves the run for the website's replay and updates the links above.

To rebuild the contracts, use [Stellar CLI](https://github.com/stellar/stellar-cli) 30 or newer: `stellar contract build --out-dir wasm`

## Limits

This is a hackathon prototype. It has not been audited.

- **Trusting the pool.** The guard believes the debt a pool reports, so the issuer must review a pool's code before approving it. A bad pool could overcharge up to the cap the issuer sets, or block a seizure.
- **Trusting the issuer.** The issuer can still mint new tokens, which can lower their value, and it isn't required to redeem them. It can also freeze or seize tokens in a lender's own wallet, including collateral the lender kept after a default.
- **Checking the lock.** A contract can't see whether the issuer's old key is locked. Lenders should check the issuing account on a public explorer. An unlocked key can't touch a pool's collateral, but it can act on ordinary wallets without going through the guard.
- **The pool is minimal.** One lender, one loan per borrower, full repayment only, and a fixed price. A real one needs a price feed and liquidations.
- **Legal orders.** Repaying first may not suit every court order or sanctions rule. No issuer has reviewed this yet.

## How it's different

| | [RWA Guard](https://github.com/Khalid-000-ME/RWA-Guard) | [Overdose](https://github.com/EternalZaeron/overdose) | Covenant |
| --- | --- | --- | --- |
| Main problem | The issuer freezes or claws back collateral | Unapproved buyers can't take restricted collateral in a liquidation | The issuer claws back collateral |
| When it acts | After, by pausing the pool | During a liquidation | Before, by refusing |
| Lender after a clawback | Protected from new losses, but the seized tokens are gone | Not its focus | Repaid in full in the same transaction |
| Needs from the issuer | No change to its powers | Approval of the liquidator | Handing over its admin role |
| Works with Blend today | Yes | Yes | No, only our small demo pool |

They're further along than Covenant as lending products. Covenant's difference is that it limits the issuer's power itself, instead of reacting once it's used. The three could work together.

## Licence

[MIT](LICENSE)
