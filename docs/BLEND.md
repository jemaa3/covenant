# Covenant and Blend

**Covenant does not work with Blend today.** This page explains why, and what it would take. It is based on reading the [Blend v2 pool contract](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/contract.rs). Nothing here has been built.

## Why it can't be plugged in directly

The guard needs four functions from a pool: `outstanding`, `debt`, `repay` and `release_to_guard`. It must also be able to repay and collect collateral without the borrower's help.

| The guard needs | What Blend v2 does |
| --- | --- |
| To repay someone else's loan | `submit` needs a signature from `from`, the borrower whose position changes, as well as from whoever pays |
| To release that borrower's collateral | The same signature |
| One borrower's debt in one number | `get_positions` returns shares per asset, and a borrower can owe several assets at once |
| The total still lent against this token | Not available, because collateral isn't tied to one loan |

So approving a Blend pool would make its tokens impossible to seize, with no way to settle. The guard refuses this: `approve_pool` calls `outstanding`, which Blend doesn't have.

## A design that could work

A small **adapter contract** could own the Blend position on the borrower's behalf.

```
borrower ──▶ adapter (one per borrower) ──▶ Blend pool
                 ▲
guard ── repay and release ──┘
```

1. The borrower deposits through the adapter, so the adapter is `from` in Blend and can sign for itself.
2. The adapter allows two callers: the borrower, for normal use, and the guard, only to repay in full and release collateral.
3. In one transaction the company pays the adapter, the adapter repays Blend and withdraws the tokens, and the guard takes them.

## What would have to be solved first

- **Tokens deposited without the adapter.** The guard would protect every token in the Blend pool, including ones it can't settle. The company would have to accept that, or the guard would need a separate rule for them.
- **Guard changes.** Today the address that holds tokens and the address that reports debt are the same. They would have to be separated.
- **Liquidations.** Blend can auction the collateral of an unhealthy position. The buyer receives tokens that the company can then seize, like any wallet.
- **Shortages.** If nearly all of a token were borrowed from the pool, it couldn't be withdrawn. The token would have to be collateral only.
- **Prices.** Blend reads its price source, so the token needs one that Blend accepts.

We chose to describe this instead of shipping half of it.
