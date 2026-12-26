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
| **Hard to cheat** | The guard builds its own lending pools from fixed code, so a company can't bring in a dishonest one. It also keeps its own record of every loan |
| **Evidence** | 123 contract tests, 19 website tests, and 26 recorded transactions on Stellar's test network, 9 of them refusals |
| **Status** | A hackathon prototype on the test network. Not audited, and nobody has committed to using it |

## See it in 20 seconds

**[Play the live demo](https://covenant-stellar.vercel.app)**. No wallet needed. You're the token company: take the tokens back from two lenders and see what happens to each. Then pick another scene: a borrower who never repays, a company and a dishonest pool working together, or a real Blend pool.

[![The Covenant home page, with two real transactions: the company tries to take the tokens and is refused, then repays the lender and gets them.](docs/demo.png)](https://covenant-stellar.vercel.app)

Then explore the rest:

| Page | What you can do |
| --- | --- |
| [Lending](https://covenant-stellar.vercel.app/#/lending) | Take out a loan with a one-click test wallet or your own. Repay it in parts or in full, or try every other ending |
| [Token check](https://covenant-stellar.vercel.app/#/check) | See whether the company behind any real Stellar token can freeze it or take it back |
| [Wallet](https://covenant-stellar.vercel.app/#/wallet) | Make a test wallet, or connect Varial (formerly Freighter) on the test network. Shows your transactions |
| [Proof](https://covenant-stellar.vercel.app/#/proof) | Contract addresses and 26 recorded transactions, checked live by your browser. Also every test result, and what is real or staged |
| [Judges](https://covenant-stellar.vercel.app/#/judges) | The whole project in 60 seconds, then the hard questions |

There's also a [white paper](https://covenant-stellar.vercel.app/#/paper), [docs with deployment steps](https://covenant-stellar.vercel.app/#/docs), [our own audit](docs/AUDIT.md), [the test report](docs/TESTING.md) and [how the Blend adapter works](docs/BLEND.md).

## The problem

Issuers of regulated tokens keep the power to freeze and claw back balances. They often need it for legal reasons. But a lender who accepts such a token as collateral can lose it overnight.

In October 2026, [RedStone Research](https://www.redstone.finance/research/next-phase-rwa-stellar-2026/) counted $3.56 billion of tokenized assets on Stellar, with only $4.2 million (about 0.1%) used as lending collateral. Of the $1.16 billion issued as classic Stellar assets, 97.8% can be clawed back. The report names clawback as one of the reasons for the low use, along with freezing, holder approval and slow redemption. Covenant tackles clawback and freezing, not the other two.

## Who would use it

| Who | What they get | What they do |
| --- | --- | --- |
| Token issuers | Holders can borrow instead of selling, which is a reason to hold the token | Hand the admin role to the guard, lock the old key, have the guard create pools |
| Lending protocols | Collateral they would otherwise have to avoid | On Blend v2: nothing to write, the guard builds the adapter. Elsewhere: [a small adapter](https://covenant-stellar.vercel.app/#/docs), added to a new version of the guard |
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
- [Covenant factory contract](https://stellar.expert/explorer/testnet/contract/CDWA4UTGDGFNXVQ4VUEBGZ3YJKOZBVBZKLG7PBVH6Z5SYNJMOG2WBVSG) `CDWA4UTGDGFNXVQ4VUEBGZ3YJKOZBVBZKLG7PBVH6Z5SYNJMOG2WBVSG`
- [Covenant guard contract](https://stellar.expert/explorer/testnet/contract/CBXE33IQQATQM7BHUJ7LU5YYHTCZT56HOXBHA3FQ7ZGURLC6G4NRUTKK) `CBXE33IQQATQM7BHUJ7LU5YYHTCZT56HOXBHA3FQ7ZGURLC6G4NRUTKK`
- [Lending pool contract](https://stellar.expert/explorer/testnet/contract/CBGZEARUTQZEBAJAAHOURX73ABNZVVKCDDLIBY7EMSI5KR3O5HDUM3LI) `CBGZEARUTQZEBAJAAHOURX73ABNZVVKCDDLIBY7EMSI5KR3O5HDUM3LI`
- [Issuer hands over its powers](https://stellar.expert/explorer/testnet/tx/0081266f656a258ed7744bffe5687a9e7320eb8aa14da20cb4d356bc084c1489)
- [Issuer locks its old key](https://stellar.expert/explorer/testnet/tx/ee276217cfe4a6adbf96a6081473e7bc3a8f5878bec3661788f2cc7772383b4c)
- [Without Covenant: collateral seized](https://stellar.expert/explorer/testnet/tx/5c8b42625a59bb70d9cee07d03c8d6020e399bbe53318b29aa2c4e2cfbc32fb0)
- [With Covenant: seizure refused](https://stellar.expert/explorer/testnet/tx/31cb06e9c21896ba28679846570054fc37f50a76210da6c6c118403fe5820e25)
- [With Covenant: repaid, then seized](https://stellar.expert/explorer/testnet/tx/faca4ff08bf7d66205d198f01ad53172f3463a27b419628e04951f374c9d67e3)
- [Borrower never repays: a buyer pays the lender](https://stellar.expert/explorer/testnet/tx/c33ca69093440510891033b3ab6d14edbdc39da9aef1b1ae023da3b449b4af95)
- [Real Blend v2 pool: repaid, then seized](https://stellar.expert/explorer/testnet/tx/9f0487ff01b18d6ab04aad76bc163b282e312b7ef4d68d4dfcb41b2ac6b766bc)
<!-- links:end -->

The refused seizure is a real failed transaction. Wallets normally stop at simulation and leave no trace, so the demo sends it anyway to give you something to check.

## How it works

<img src="web/src/pages/architecture.svg" width="560" alt="The token company asks the Covenant guard, which is the only admin of the token contract. The guard repays the lending pool, the pool frees the tokens, and the guard takes them. The company's old key is locked.">

| Contract | Job |
| --- | --- |
| [`factory`](contracts/factory/src/lib.rs) | Builds every guard, so lenders can tell a genuine one from a look-alike |
| [`guard`](contracts/guard/src/lib.rs) | Holds the token's admin powers, enforces the rule, and builds the pools |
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
| `create_pool`, `create_blend_adapter` | Builds a pool from fixed code. The issuer picks the lender and the terms, never the code |
| `close_pool`, `remove_pool` | Stops new loans at once. Protection ends only when every loan is closed |
| `propose_exit`, `finish_exit` | Moves the powers elsewhere, after public notice and with no loans open |

## Hard questions

### 1. How does the contract enforce repayment?

The token's admin role belongs to the guard, so only the guard can claw back tokens that a pool holds. Its `seize` function refuses any protected pool. The other route, `repay_and_seize`, does three things in one transaction: it pays the borrower's whole debt from the issuer's account and checks that the money reached the lender, has the pool release the collateral, then claws it back. If any part fails, all of it is undone.

### 2. Can an issuer bypass Covenant?

Not for collateral in a pool that the guard built. We looked for ways around it:

| Attempt | Result |
| --- | --- |
| Seize or freeze the pool directly | The guard refuses |
| Use the token's original key on the pool | Fails. Stellar's built-in clawback only reaches ordinary wallets, and the token contract only obeys the guard |
| Take the admin role back with the original key | Fails. Only the current admin, the guard, can move it |
| Remove the pool, or leave Covenant, during a loan | The guard refuses until every loan is closed |
| Empty a pool, remove it, take leftover tokens, then bring it back | Worked in our first version, and we [fixed it](docs/AUDIT.md#1-a-returning-pool-could-lend-with-collateral-missing). The pool won't lend until it holds every token it has recorded |
| Change the guard's code | It has no upgrade function |
| Bring in a dishonest pool | The guard only accepts pools it built itself. See [question 4](#4-what-if-the-lending-pool-is-malicious) |
| Deploy a look-alike guard | Possible, so lenders should ask the factory: `token_of` answers for genuine guards only |

What the issuer can still do is listed under [Limits](#limits).

### 3. What happens if the borrower defaults?

Until the loan is due, the lender waits. After that, anyone can call `buy_defaulted`: they pay the lender's full debt into the pool and receive collateral worth the debt plus 5%. The rest stays with the borrower. The lender gets money and never holds the token, so the collateral is protected until it's sold.

This depends on a buyer turning up. If none does, the lender can call `claim_default` and keep the collateral instead. **Once it reaches the lender's own wallet, protection ends**, and the issuer could seize it. Our own pool has no price-based liquidations. On Blend, Blend's own liquidations do this job, and they still work.

### 4. What if the lending pool is malicious?

It can't get in, even if the issuer wants it to.

A pool holds the lender's money and the borrower's tokens. If its code is dishonest, it can give both away, and an issuer could write such a pool itself. So the guard builds every pool from code that's fixed inside it, and accepts no other. The issuer picks the lender and the terms, never the code.

| What an issuer and a dishonest pool try together | Result |
| --- | --- |
| Approve the dishonest pool | Refused: the guard didn't build it |
| Give it an exact copy of the honest pool's code, then approve it | Refused: the guard remembers what it built |
| Settle a loan through it without approval | Refused |
| Take the tokens directly | Refused |

All four are recorded on the test network. The second one matters because a contract can plant false records first and switch to honest code later, so comparing code isn't enough.

**A second line of defence.** The guard also writes down every loan, which the borrower has to sign. If a dishonest pool ever got in, the guard would still refuse a debt that's invented, inflated or hidden, and a repayment that didn't reach the lender. The contract tests let one in on purpose to check this.

**What's left.** On Blend, the lenders' money sits in Blend's own pool, so you trust whoever runs that pool and its price feed. The adapter only accepts Blend's official code, but it can't see what a contract ran before. Use pools that Blend itself lists.

### 5. How does this fit with Stellar's own clawback?

Covenant uses it, and doesn't change or replace it. Stellar lets an asset's contract have another contract as its admin. The guard takes that role and calls the standard `clawback` and `set_authorized` functions, with a rule in front. Wallets and apps see an ordinary Stellar asset. The asset must have clawback enabled before the tokens are issued.

## Tests

```sh
cargo test                       # 123 contract tests, 21 of them against the real Blend contracts
cd web && npm test               # 19 website tests
npm run testnet                  # full scenario on the live test network, about five minutes
```

`npm run testnet` uploads the contracts, deploys a real Blend pool, plays every scene of the demo, checks every balance and confirms the refusal on a public server. If everything passes, it saves the run for the website's replay and updates the links above.

One test plays 3,000 random actions and checks after each that no open loan has lost its collateral. We also broke 44 safety rules one at a time. The tests notice 43, and a second check covers the other one. [The test report](docs/TESTING.md) has the results and what isn't covered.

## Deploying

The [docs](https://covenant-stellar.vercel.app/#/docs) have the commands, in the order they must run. For Blend, see [Setting it up](docs/BLEND.md#setting-it-up).

To rebuild the contracts, use [Stellar CLI](https://github.com/stellar/stellar-cli) 30 or newer: `cd web && npm run build:contracts`. It compiles them in order, because each builder contains the code hash of what it builds.

## Limits

This is a hackathon prototype. It has not been audited.

- **Only our pools.** The guard can build our own pool and our Blend adapter. Anything else needs a new version of the guard. That's the price of keeping dishonest pools out.
- **Checking the guard.** Lenders should ask the factory whether it built the guard they're using.
- **Blend.** Loans must go through the adapter, and you trust whoever runs the Blend pool and its price feed. Covenant can't stop them from harming that pool's lenders. More limits are in [BLEND.md](docs/BLEND.md#known-limits).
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
