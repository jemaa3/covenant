# Project audit

Our own review of our own code. This is **not** an independent security audit. There were three rounds: one on 25 December 2026 (commit `0c5d425`) and two on 26 December 2026 (commits `339cb36` and `e3de944`).

## What was real and what was simulated

| Part | Finding |
| --- | --- |
| Guard, pool and Blend adapter | Real, deployed on Stellar's test network |
| Blend | The official compiled contracts, unchanged. The pool, its tokens and its prices are ours |
| Home page demo | Replays a real recorded run. "Run it live" makes new transactions for the first scene |
| Lending, Wallet, Token check, Proof | Real network calls from the visitor's browser |
| Backend | There isn't one. The site has no server, database or stored secrets |
| Tokens, dollars, buyers | Test assets. The buyer in Lending is a test account that we control |

## Third round: 26 December 2026

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 13 | **High** | A company and a dishonest pool, working together, could cheat that pool's lender | Fixed |
| 14 | **High** | A contract can plant false records, then switch to trusted code. Its code hash looks right | Fixed |
| 15 | Medium | A dishonest pool operator on Blend can harm that pool's lenders | **Not fixed.** Outside Covenant |

**Why 13 was possible.** The company could approve any pool, including one it wrote itself. A pool holds the tokens and the lender's money, so dishonest code can give both away. No check on what a pool *says* can prevent that.

**First idea: a list of allowed code.** The guard would only approve pools whose code hash it knows. While writing it we found 14: a contract can start as something else, store a loan that never happened, and then upgrade to the honest code. The hash would match, and the false loan would still be there.

**The fix.** The guard builds every pool itself, from code hashes fixed in its own source. A new contract starts empty, so nothing can be planted. `approve_pool` only brings back a pool that the guard built.

The same trick works one level up: a company could deploy a guard that started as something else. So a small factory contract builds the guards. Nobody owns it, and it can't be changed. `token_of` tells a lender whether a guard is genuine.

Our own website had the same weakness. Token check called any contract with the guard's code "Protected by Covenant". It now asks the factory, and warns about a copy. We deployed a real look-alike on the test network to check this.

The attacks are now tests: `a_company_and_a_dishonest_pool_cannot_work_together`, `a_dishonest_pool_that_switches_to_honest_code_is_refused` and `a_guard_from_elsewhere_is_not_vouched_for`. The first two also run on the test network.

**What it costs.** A company can't connect a new kind of lending pool on its own. That needs a new version of the guard.

**Why 15 remains.** On Blend, the lenders' money is in Blend's own pool. Whoever runs that pool chooses its price feed, and a false price can harm its lenders with or without Covenant. The adapter refuses a pool that doesn't run Blend's official code, but it can't see what a contract ran before. Use pools that Blend itself lists.

## Second round: 26 December 2026

### State before the changes

| State | What |
| --- | --- |
| Working | Guard, pool, demo, live loans, Token check, Proof |
| Weak | The guard believed any debt a pool reported |
| Weak | A pool could change its code after it was approved |
| Weak | A broken or hostile pool could stop the company from leaving, by always reporting an open loan |
| Missing | Part payments, any support for Blend, automated tests for the website |
| Missing | Default and dishonest-pool scenes in the demo, test results on the Proof page |

### Findings

| # | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| 8 | **High** | An approved pool could report no debt, and let the company take the tokens for free | Fixed |
| 9 | **High** | An approved pool could report a false or bigger debt, up to the company's cap | Fixed |
| 10 | **High** | A pool could keep the repayment instead of passing it to the lender | Fixed |
| 11 | Medium | A pool's code could change after the company had reviewed it | Fixed |
| 12 | Medium | Leaving Covenant depended on what each pool said about its loans | Fixed |

**How 8 to 12 were fixed.** The guard now keeps its own record of every loan.

- A pool reports a loan when it opens. The borrower has to sign, so nobody can be given a debt they didn't take.
- When the company settles, the debt must be at least the recorded amount, and at most that plus the interest the company agreed to when it approved the pool.
- The guard measures the lender's balance before and after the payment, instead of believing the pool.
- It remembers the hash of each pool's code. If that changed, the pool couldn't open or close loans, and its tokens would stay protected.
- Leaving and removing a pool use the guard's own count of open loans.

One limit was left after this round. The third round, above, removed it.

## First round: 25 December 2026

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

An ordinary wallet can't answer the guard's questions, so one typing mistake would have trapped the company. **Fix.** `approve_pool` refuses any address that the guard didn't build a pool at.

### 3. No way to change the working key

**Fix.** `change_issuer` moves the role to a new key. Both keys must sign, so a mistyped address can't take over. The new key is bound by the same rules.

## Looked at, and left alone

| Topic | Why we didn't change it |
| --- | --- |
| Several loans per borrower in one pool | One loan per borrower keeps each debt tied to its own collateral. Many borrowers can use a pool at once, and one person can borrow from several pools |
| Double repayment, double seizure | Already refused, and covered by tests |
| Upgrade function | There is none, on purpose. Nobody can change the rule after lenders rely on it |
| Emergency override | Would be a way around the rule, so there is none |

## Known limits

These are listed, with reasons, on the [security page](https://covenant-stellar.vercel.app/#/security) and in the [README](../README.md#limits). The tests whose names start with `known_limit` show them happening.
