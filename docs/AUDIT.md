# Project audit, 25 December 2026

We reviewed our own code before upgrading it. This is **not** an independent security audit. It covers commit `0c5d425`.

## What was real and what was simulated

| Part | Finding |
| --- | --- |
| Guard and pool contracts | Real, deployed on Stellar's test network |
| Home page demo | Replays a real recorded run by default. "Run it live" makes new transactions |
| Lending, Wallet, Token check, Proof | Real network calls from the visitor's browser |
| Backend | There isn't one. The site has no server, database or stored secrets |
| Tokens, dollars, buyers | Test assets. The buyer in Lending is a test account that we control |
| Token price | Fixed in the pool. There is no price feed |

## Findings

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | **High** | A company could get a borrower's collateral without repaying the lender | Fixed |
| 2 | Medium | Approving an address that isn't a pool blocked the company's exit for ever | Fixed |
| 3 | Medium | The company couldn't change its working key, even if it feared a leak | Fixed |
| 4 | Low | The guard didn't check that a pool really cleared the debt it was paid for | Fixed |
| 5 | Low | A pool could be created with loans due the second they opened | Fixed |
| 6 | Quality | No automated checks ran when code was pushed | Fixed |
| 7 | Quality | Tests covered chosen examples only, and nobody had measured coverage | Fixed |

### 1. A returning pool could lend with collateral missing

The pool kept a record per borrower, but never checked that it still held the tokens those records promised.

1. Borrower A repays and leaves 1,000 tokens in the pool. Nothing is owed, so the company may close and remove the pool.
2. The pool is no longer protected. The company takes A's 1,000 tokens directly, which is allowed. The pool still records them as A's.
3. The company approves the pool again. Borrower B deposits 1,000 tokens and borrows $700.
4. A, working with the company, withdraws 1,000 tokens. They are B's. The lender is owed $700 and holds nothing.

Leaving Covenant and coming back had the same effect.

**Fix.** The pool records the total collateral it owes to all borrowers. It refuses a new loan unless it holds at least that much. The attack is now the test `a_returning_pool_cannot_lend_with_missing_collateral`, which failed before the fix.

### 2. Approving a wrong address blocked the exit

`finish_exit` and `remove_pool` ask every approved pool how much it has lent. An ordinary wallet can't answer, so one typing mistake would have trapped the company, and made that wallet impossible to seize from.

**Fix.** `approve_pool` asks the same question first, and refuses an address that can't answer or already has loans.

### 3. No way to change the working key

**Fix.** `change_issuer` moves the role to a new key. Both keys must sign, so a mistyped address can't take over. The new key is bound by the same rules.

## Looked at, and left alone

| Topic | Why we didn't change it |
| --- | --- |
| Partial repayment | A seizure must repay everything anyway, so it wouldn't make lenders safer. It would add interest accounting to the code that matters most. Refused by design |
| Several loans per borrower | One loan per borrower keeps each debt tied to its own collateral. Many borrowers can use a pool at once, and that is tested |
| Double repayment, double seizure | Already refused. Now covered by tests |
| A malicious pool | The guard has to believe the debt a pool reports. The cap, the company's signature and the new check in finding 4 limit the harm, but don't remove it |
| Upgrade function | There is none, on purpose. Nobody can change the rule after lenders rely on it |
| Emergency override | Would be a way around the rule, so there is none |
| Blend | Not possible with a direct connection. See [BLEND.md](BLEND.md) |

## Known limits

These are listed, with reasons, on the [security page](https://covenant-stellar.vercel.app/#/security) and in the [README](../README.md#limits). The tests whose names start with `known_limit` show them happening.
