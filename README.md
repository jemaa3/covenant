<img src="web/public/logo.svg" width="96" alt="">

# Covenant

**Some token companies can take their tokens back at any time, so lenders are afraid to accept them. Covenant makes the company repay the lender first.**

Covenant is a smart contract on Stellar. A token's issuer hands it the token's admin powers, then locks its own key. The issuer can still seize tokens. If those tokens back a loan, the lender is repaid in the same transaction, or nothing happens.

## In short

| | |
| --- | --- |
| **Problem** | Issuers can claw back tokens that secure a loan. The lender is left with an unpaid debt and nothing behind it |
| **Solution** | A guard contract holds that power. It refuses to touch a loan's tokens unless the lender is repaid in the same transaction |
| **Works with** | Our own lending pool, and **Blend v2** through an adapter. Blend's contracts are unchanged |
| **Hard to fool** | The guard keeps its own record of every loan, so a pool can't invent, inflate or hide a debt |
| **Evidence** | 105 contract tests, 17 website tests, and 25 recorded transactions on Stellar's test network, 9 of them refusals |
| **Status** | A hackathon prototype on the test network. Not audited, and nobody has committed to using it |

## See it in 20 seconds

**[Play the live demo](https://covenant-stellar.vercel.app)**. No wallet needed. You're the token company: take the tokens back from two lenders and see what happens to each. Then pick another scene: a borrower who never repays, a pool that lies, or a real Blend pool.

[![The Covenant home page, with two real transactions: the company tries to take the tokens and is refused, then repays the lender and gets them.](docs/demo.png)](https://covenant-stellar.vercel.app)

Then explore the rest:

| Page | What you can do |
| --- | --- |
| [Lending](https://covenant-stellar.vercel.app/#/lending) | Take out a loan with a one-click test wallet or your own. Repay it in parts or in full, or try every other ending |
| [Token check](https://covenant-stellar.vercel.app/#/check) | See whether the company behind any real Stellar token can freeze it or take it back |
| [Wallet](https://covenant-stellar.vercel.app/#/wallet) | Make a test wallet, or connect Varial (formerly Freighter) on the test network. Shows your transactions |
| [Proof](https://covenant-stellar.vercel.app/#/proof) | Contract addresses and 25 recorded transactions, checked live by your browser. Also every test result, and what is real or staged |
| [Judges](https://covenant-stellar.vercel.app/#/judges) | The whole project in 60 seconds, then the hard questions |

There's also a [white paper](https://covenant-stellar.vercel.app/#/paper), [docs with deployment steps](https://covenant-stellar.vercel.app/#/docs), [our own audit](docs/AUDIT.md), [the test report](docs/TESTING.md) and [how the Blend adapter works](docs/BLEND.md).

## The problem

Issuers of regulated tokens keep the power to freeze and claw back balances. They often need it for legal reasons. But a lender who accepts such a token as collateral can lose it overnight.

In October 2026, [RedStone Research](https://www.redstone.finance/research/next-phase-rwa-stellar-2026/) counted $3.56 billion of tokenized assets on Stellar, with only $4.2 million (about 0.1%) used as lending collateral. It names clawback as one of the reasons, along with freezing, holder approval and slow redemption. Covenant tackles clawback and freezing, not the other two.

## Who would use it

| Who | What they get | What they do |
| --- | --- | --- |
| Token issuers | Holders can borrow instead of selling, which is a reason to hold the token | Hand the admin role to the guard, lock the old key, approve pools |
| Lending protocols | Collateral they would otherwise have to avoid | On Blend v2: deploy the adapter. Elsewhere: add [six small functions](https://covenant-stellar.vercel.app/#/docs) to a pool |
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
- [Covenant guard contract](https://stellar.expert/explorer/testnet/contract/CCHFPWOGWCBJ3JCZ6Z2EMJUHJ3TAPQZ3HIMESGNO2H7YVIIFEQXPDJDA) `CCHFPWOGWCBJ3JCZ6Z2EMJUHJ3TAPQZ3HIMESGNO2H7YVIIFEQXPDJDA`
- [Lending pool contract](https://stellar.expert/explorer/testnet/contract/CAGUOBWDVO3J4BXA644RPO5OQZZ2CFRBQI5MZK7563EDV44EGYQTUWKR) `CAGUOBWDVO3J4BXA644RPO5OQZZ2CFRBQI5MZK7563EDV44EGYQTUWKR`
- [Issuer hands over its powers](https://stellar.expert/explorer/testnet/tx/b9ed2b50850855eba4809bfb7e06812302832fe75068e19b85fd1816ab8b0cdf)
- [Issuer locks its old key](https://stellar.expert/explorer/testnet/tx/ba72adaa8618ceef53f0c7065e8ac5fe2a5501a500d093f2e394f42ad4c5b955)
- [Without Covenant: collateral seized](https://stellar.expert/explorer/testnet/tx/484893cd4e32ae36e6b6144f1f009c933e641b6025b6e89df5a312e4fd08c27e)
- [With Covenant: seizure refused](https://stellar.expert/explorer/testnet/tx/54be02c8dce249c63e8ce83254edf4f670edf0e98ae6323b0077e959c900b7be)
- [With Covenant: repaid, then seized](https://stellar.expert/explorer/testnet/tx/a7abffa5148a4096d3804fbd08ef1f5099e7f99fba643ce32ed03e0f24bd13a8)
- [Borrower never repays: a buyer pays the lender](https://stellar.expert/explorer/testnet/tx/b8fd1f056277075523ee57536b903048552c5a301046ed17c84a216773116eca)
- [Real Blend v2 pool: repaid, then seized](https://stellar.expert/explorer/testnet/tx/e8c9239fbf53e8b2bc5454bed31d7dcc72bc27668ec14a53f4dd4458e82e823e)
<!-- links:end -->

The refused seizure is a real failed transaction. Wallets normally stop at simulation and leave no trace, so the demo sends it anyway to give you something to check.

## How it works

<img src="web/src/pages/architecture.svg" width="560" alt="The token company asks the Covenant guard, which is the only admin of the token contract. The guard repays the lending pool, the pool frees the tokens, and the guard takes them. The company's old key is locked.">

| Contract | Job |
| --- | --- |
| [`guard`](contracts/guard/src/lib.rs) | Holds the token's admin powers and enforces the rule |
| [`pool`](contracts/pool/src/lib.rs) | A small lending pool that only lends when the guard is in control |
| [`blend-adapter`](contracts/blend-adapter/src/lib.rs) | Connects a Blend v2 pool to the guard. [How it works](docs/BLEND.md) |
| [`blend-account`](contracts/blend-account/src/lib.rs) | Owns one borrower's position in Blend, and obeys the adapter only |
| [`bad-pool`](contracts/bad-pool/src/lib.rs) | Test only. A pool that cheats on purpose |
| [`test-oracle`](contracts/test-oracle/src/lib.rs) | Test only. Prices set by hand for the Blend pool |

**The life of a loan**

```mermaid
sequenceDiagram
    participant B as Borrower
    participant P as Pool or Blend adapter
    participant G as Guard
    participant T as Token contract
    participant I as Token company
    B->>P: borrow (tokens in, dollars out)
    P->>G: open_loan (the borrower has to sign)
    I->>G: seize the pool's tokens
    G--xI: refused
    I->>G: repay_and_seize
    G->>G: compare the debt with its own record
    G->>P: settle (the company pays the lender)
    G->>G: check that the lender's balance went up
    G->>P: release_to_guard
    G->>T: clawback
```

Everything from `repay_and_seize` down is one transaction. If any step fails, none of it happens.

**Setup order matters.** The issuer moves the token's admin role to the guard first, then sets its original key's weight to zero. The other way round, the powers would be stuck with a dead key. The guard alone already protects collateral in a pool. The lock closes what's left: on Stellar, the issuing account can still mint tokens, and freeze or claw them back from ordinary wallets, after the admin role moves. See [question 2](#2-can-an-issuer-bypass-covenant).

**What the issuer can do through the guard**

| Action | Rule |
| --- | --- |
| `seize` | Any ordinary wallet. Refused for a protected pool |
| `repay_and_seize` | Checks the debt against its own record, repays it, checks the lender got the money, then seizes. All or nothing, with a cap on what the issuer pays |
| `change_issuer` | Moves the issuer's role to a new key. Both keys must sign |
| `set_frozen` | Any ordinary wallet. Refused for a protected pool |
| `close_pool`, `remove_pool` | Stops new loans at once. Protection ends only when every loan is closed |
| `propose_exit`, `finish_exit` | Moves the powers elsewhere, after public notice and with no loans open |

## Hard questions

### 1. How does the contract enforce repayment?

The token's admin role belongs to the guard, so only the guard can claw back tokens that a pool holds. Its `seize` function refuses any approved pool. The other route, `repay_and_seize`, does three things in one transaction: it pays the borrower's whole debt from the issuer's account and checks that the money reached the lender, has the pool release the collateral, then claws it back. If any part fails, all of it is undone.

### 2. Can an issuer bypass Covenant?

Not for collateral in an approved pool, as long as the pool's own code is sound. We looked for ways around it:

| Attempt | Result |
| --- | --- |
| Seize or freeze the pool directly | The guard refuses |
| Use the token's original key on the pool | Fails. Stellar's built-in clawback only reaches ordinary wallets, and the token contract only obeys the guard |
| Take the admin role back with the original key | Fails. Only the current admin, the guard, can move it |
| Remove the pool, or leave Covenant, during a loan | The guard refuses until every loan is closed |
| Empty a pool, remove it, take leftover tokens, then bring it back | Worked in our first version, and we [fixed it](docs/AUDIT.md#1-a-returning-pool-could-lend-with-collateral-missing). The pool won't lend until it holds every token it has recorded |
| Change the guard's code | It has no upgrade function |

What the issuer can still do is listed under [Limits](#limits).

### 3. What happens if the borrower defaults?

Until the loan is due, the lender waits. After that, anyone can call `buy_defaulted`: they pay the lender's full debt into the pool and receive collateral worth the debt plus 5%. The rest stays with the borrower. The lender gets money and never holds the token, so the collateral is protected until it's sold.

This depends on a buyer turning up. If none does, the lender can call `claim_default` and keep the collateral instead. **Once it reaches the lender's own wallet, protection ends**, and the issuer could seize it. Our own pool has no price-based liquidations. On Blend, Blend's own liquidations do this job, and they still work.

### 4. What if the lending pool is malicious?

The guard doesn't take a pool's word for it. It keeps its own record of every loan, which the borrower has to sign.

| What a bad pool tries | Result |
| --- | --- |
| Charge the issuer for a loan nobody took | Refused: there's no such record |
| Claim a debt bigger than the loan and the agreed interest | Refused |
| Hide a debt, so the issuer can take the tokens for free | Refused: the record says it's still owed |
| Keep the repayment | Refused: the guard measures the lender's balance |
| Swap its code after it was approved | It can't open or close loans any more. Its tokens stay protected |
| Reach another pool's tokens or loans | Not possible |

The first three and the code swap are also recorded on the test network. The other two run in the contract tests.

**What's left.** Some code has to say that a loan was repaid, and that code is the pool. So a dishonest pool and the issuer, working together, can still release that pool's own tokens. Read a pool's code before you lend through it. The guard shows the hash of the code it approved. A bad pool can also refuse to cooperate, which blocks a seizure and keeps the issuer from leaving while that pool has loans.

### 5. How does this fit with Stellar's own clawback?

Covenant uses it, and doesn't change or replace it. Stellar lets an asset's contract have another contract as its admin. The guard takes that role and calls the standard `clawback` and `set_authorized` functions, with a rule in front. Wallets and apps see an ordinary Stellar asset. The asset must have clawback enabled before the tokens are issued.

## Tests

```sh
cargo test                       # 105 contract tests, 16 of them against the real Blend contracts
cd web && npm test               # 17 website tests
npm run testnet                  # full scenario on the live test network, about five minutes
```

`npm run testnet` uploads the contracts, deploys a real Blend pool, plays every scene of the demo, checks every balance and confirms the refusal on a public server. If everything passes, it saves the run for the website's replay and updates the links above.

One test plays 3,000 random actions and checks after each that no open loan has lost its collateral. We also broke 35 safety rules one at a time. The tests notice 34, and a second check covers the other one. [The test report](docs/TESTING.md) has the results and what isn't covered.

## Deploying

The [docs](https://covenant-stellar.vercel.app/#/docs) have the commands, in the order they must run. For Blend, see [Setting it up](docs/BLEND.md#setting-it-up).

To rebuild the contracts, use [Stellar CLI](https://github.com/stellar/stellar-cli) 30 or newer: `stellar contract build --out-dir wasm`

## Limits

This is a hackathon prototype. It has not been audited.

- **Trusting the pool.** The guard checks what a pool claims, but approved code can still close its own loans early. See [question 4](#4-what-if-the-lending-pool-is-malicious).
- **Blend.** Loans must go through the adapter. More limits are in [BLEND.md](docs/BLEND.md#known-limits).
- **Trusting the issuer.** The issuer can still mint new tokens, which can lower their value, and it isn't required to redeem them. It can also freeze or seize tokens in a lender's own wallet, including collateral the lender kept after a default.
- **Trusting the dollars.** Whoever issues the money being lent may be able to freeze it or claw it back. Covenant only protects the collateral.
- **Stray tokens.** Tokens sent straight to a pool, without a loan, are stuck while the pool is protected.
- **Finding a buyer.** Selling an overdue loan only works if someone wants the token at that price.
- **Checking the lock.** A contract can't see whether the issuer's old key is locked. Lenders should check it with [Token check](https://covenant-stellar.vercel.app/#/check) or a public explorer. An unlocked key can't touch a pool's collateral, but it can act on ordinary wallets without going through the guard.
- **Our own pool is minimal.** One lender, one loan per borrower and a fixed price. Blend has prices and liquidations.
- **Legal orders.** Repaying first may not suit every court order or sanctions rule. No issuer has reviewed this yet.

## How it's different

| | [RWA Guard](https://github.com/Khalid-000-ME/RWA-Guard) | [Overdose](https://github.com/EternalZaeron/overdose) | Covenant |
| --- | --- | --- | --- |
| Main problem | The issuer freezes or claws back collateral | Unapproved buyers can't take restricted collateral in a liquidation | The issuer claws back collateral |
| When it acts | After, by pausing the pool | During a liquidation | Before, by refusing |
| Lender after a clawback | Protected from new losses, but the seized tokens are gone | Not its focus | Repaid in full in the same transaction |
| Needs from the issuer | No change to its powers | Approval of the liquidator | Handing over its admin role |
| Works with Blend | Yes | Yes | Yes, through an adapter, on the test network |

Covenant's difference is that it limits the issuer's power itself, instead of reacting once it's used. The three could work together.

## Roadmap

1. Feedback from a token issuer and its lawyers.
2. A Blend pool run with a partner, with a real price feed.
3. An independent audit, before any real money.

## Licence

[MIT](LICENSE)
