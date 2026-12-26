# Covenant and Blend

**Covenant works with Blend v2 through a small adapter.** Blend's contracts are not changed. We tested it against the official compiled Blend contracts, in 21 local tests and on Stellar's test network.

It hasn't run on Stellar's main network or with a pool that anyone else operates.

## Why an adapter is needed

To settle a loan, Covenant's guard must repay it and collect the tokens without the borrower's help. Blend's `submit` only changes a position when its owner signs. A guard can't sign for a borrower, so a Blend pool can't be approved directly.

The adapter solves this by giving each borrower an account contract that owns their Blend position.

```
                     ┌──────────────┐     ┌─────────────────┐     ┌───────────┐
borrower ──────────▶ │ blend-adapter│ ──▶ │ blend-account   │ ──▶ │ Blend pool│
                     │              │     │ one per borrower│     │ unchanged │
company ──▶ guard ─▶ └──────────────┘     └─────────────────┘     └───────────┘
```

| Contract | Job |
| --- | --- |
| [`blend-account`](../contracts/blend-account/src/lib.rs) | Owns one borrower's position in Blend. Takes orders from the adapter only |
| [`blend-adapter`](../contracts/blend-adapter/src/lib.rs) | Speaks the guard's language on one side and Blend's on the other. Built by the guard as its "pool", with Blend named as the vault |

Because Blend is named as the vault, the guard refuses to seize from or freeze the Blend pool itself.

## What happens when the company takes the tokens

All in one transaction:

1. The company calls `repay_and_seize` on the guard.
2. The guard compares the debt with its own record, then asks the adapter to settle.
3. The borrower's account repays Blend with the company's money. Any change goes back to the company.
4. The guard checks that the Blend pool's balance went up by the full repayment, and that nothing is owed.
5. The account withdraws the tokens from Blend to the adapter, and the guard claws them back.

If any step fails, none of them happen.

## Setting it up

1. In the Blend pool, give the token a liability factor (`l_factor`) of 0. Blend then never lends it out, so it's always there. The adapter refuses to lend otherwise.
2. Upload `covenant_blend_adapter.wasm` and `covenant_blend_account.wasm`, if the network doesn't have them yet.
3. The company calls `create_blend_adapter` on the guard, with the Blend pool, the money it lends and the highest yearly interest it agrees to pay.

The guard builds the adapter from fixed code, and the adapter builds the account contracts the same way. So nobody can swap in a dishonest one. The adapter also refuses anything that doesn't run Blend's official pool code.

[`web/scripts/blend.ts`](../web/scripts/blend.ts) does all of this on the test network, including deploying Blend.

## What we tested

| Test | Result |
| --- | --- |
| Borrowing through the adapter makes a real Blend position | Passed |
| Seizing from or freezing the Blend pool | Refused |
| Repaying Blend with 30 days' interest and taking the tokens | Passed |
| A seizure that fails half way | Nothing changed in Blend |
| Part payment, full repayment, withdrawal, borrowing again | Passed |
| A Blend liquidation auction, then settling what's left | Passed |
| Putting the adapter in front of a fake Blend | Refused |
| The same Blend pool without Covenant | The company emptied it, and the debt stayed |

On the test network, the company tried to empty the Blend pool and was refused, then repaid it and got the tokens. The links are in the [README](../README.md#see-it-on-the-ledger).

## Known limits

- **Tokens deposited without the adapter** are protected too, but the company can't settle for them. A test named `known_limit_...` shows it.
- **During a Blend auction**, Blend allows no other change to that position, so the company has to wait.
- **After a liquidation**, anyone can call `sync` to bring the guard's record in line. Until then a settlement is refused. The buyer's tokens are protected while they stay in Blend, but not in an ordinary wallet.
- **Interest above the agreed limit** stops the company from settling until the borrower repays. The lenders stay protected.
- **One currency per adapter.** An adapter handles one token and one kind of money.
- **You still trust** the Blend pool's admin and its price feed, as in any Blend pool. A dishonest operator can harm its lenders, and Covenant can't prevent that.
- **A pool's past.** The adapter checks what code a pool runs now, not what it ran before. Use pools that Blend itself lists.
- **In our tests**, the price feed is a stand-in that we set by hand.
