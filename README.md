# Covenant

**Some token companies can take their tokens back at any time, so lenders are afraid to accept them. Covenant makes the company repay the lender first.**

Covenant is a smart contract on Stellar. A token's issuer hands it the token's admin powers, then locks its own key. The issuer can still seize tokens. If those tokens back a loan, the lender is repaid in the same transaction, or nothing happens.

## See it in 20 seconds

**[Play the live demo](https://covenant-stellar.vercel.app)**. No wallet needed. You're the token company: take the tokens back from two lenders and see what happens to each.

[![Two lenders after the company takes its tokens back. Without Covenant, the lender has nothing left. With Covenant, the attempt is refused and nothing moves.](docs/demo.png)](https://covenant-stellar.vercel.app)

Then explore the rest:

| Page | What you can do |
| --- | --- |
| [Lending](https://covenant-stellar.vercel.app/#/lending) | Take out a loan with a one-click test wallet or your own, then try every ending |
| [Token check](https://covenant-stellar.vercel.app/#/check) | See whether the company behind any real Stellar token can freeze it or take it back |
| [Wallet](https://covenant-stellar.vercel.app/#/wallet) | Make a test wallet, or connect Varial (formerly Freighter) on the test network |
| [Proof](https://covenant-stellar.vercel.app/#/proof) | Your browser checks our claims against Stellar directly |
| [Judges](https://covenant-stellar.vercel.app/#/judges) | A three-minute path, the scoring criteria and the hard questions |

There's also a [white paper](https://covenant-stellar.vercel.app/#/paper) and [docs](https://covenant-stellar.vercel.app/#/docs).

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
- [Covenant guard contract](https://stellar.expert/explorer/testnet/contract/CD4UZMV5BBDWTJZQ6TFHASAXTCKEX26JLUFH5PCULON2GCM5LWBLROJN) `CD4UZMV5BBDWTJZQ6TFHASAXTCKEX26JLUFH5PCULON2GCM5LWBLROJN`
- [Lending pool contract](https://stellar.expert/explorer/testnet/contract/CALNPZL4RUIGVUDYUOPJWUHIUN3NFJCXOG7JISS7DOOLZ7BU2YZ7ZURO) `CALNPZL4RUIGVUDYUOPJWUHIUN3NFJCXOG7JISS7DOOLZ7BU2YZ7ZURO`
- [Issuer hands over its powers](https://stellar.expert/explorer/testnet/tx/f24e6e97d19f5e47391b7e58e7511093cefb5c9bfb2eb15f929a1227f7e16b34)
- [Issuer locks its old key](https://stellar.expert/explorer/testnet/tx/5c747096295d75c8af2af34ad3fe305ffa65639a1bc43c566dd9c5c1e8619056)
- [Without Covenant: collateral seized](https://stellar.expert/explorer/testnet/tx/aef463364168d731faddcc30f900c8aa21de365ca5aed10ad8a1121556a86640)
- [With Covenant: seizure refused](https://stellar.expert/explorer/testnet/tx/ba99cf9aa7683ffd4fe8e5c8229f6cff55a5339129831692b8a19608a1ec3ab4)
- [With Covenant: repaid, then seized](https://stellar.expert/explorer/testnet/tx/76b362aa08b5d1c427c24aecfdc9ed9c94bd3d77e3f4bc7d7b0d22c1d214ff8f)
- [Borrower never repays: a buyer pays the lender](https://stellar.expert/explorer/testnet/tx/9d60c4748fe34ba21c62c7ccad9668f87ff87bf69083d4440496ae9a5a227c00)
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

Until the loan is due, the lender waits. After that, anyone can call `buy_defaulted`: they pay the lender's full debt into the pool and receive collateral worth the debt plus 5%. The rest stays with the borrower. The lender gets money and never holds the token, so the collateral is protected until it's sold.

This depends on a buyer turning up. If none does, the lender can call `claim_default` and keep the collateral instead. **Once it reaches the lender's own wallet, protection ends**, and the issuer could seize it. There are no price-based liquidations yet.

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
cd web && npm run testnet        # full scenario on the live test network, one to four minutes
```

`npm run testnet` uploads the contracts, plays the whole demo and a borrower who never repays, checks every balance and confirms the refusal on a public server. If everything passes, it saves the run for the website's replay and updates the links above.

To rebuild the contracts, use [Stellar CLI](https://github.com/stellar/stellar-cli) 30 or newer: `stellar contract build --out-dir wasm`

## Limits

This is a hackathon prototype. It has not been audited.

- **Trusting the pool.** The guard believes the debt a pool reports, so the issuer must review a pool's code before approving it. A bad pool could overcharge up to the cap the issuer sets, or block a seizure.
- **Trusting the issuer.** The issuer can still mint new tokens, which can lower their value, and it isn't required to redeem them. It can also freeze or seize tokens in a lender's own wallet, including collateral the lender kept after a default.
- **Finding a buyer.** Selling an overdue loan only works if someone wants the token at that price.
- **Checking the lock.** A contract can't see whether the issuer's old key is locked. Lenders should check it with [Token check](https://covenant-stellar.vercel.app/#/check) or a public explorer. An unlocked key can't touch a pool's collateral, but it can act on ordinary wallets without going through the guard.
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
