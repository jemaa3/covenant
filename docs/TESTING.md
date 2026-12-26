# Test report

Results from 26 December 2026. Everything here can be repeated.

| Check | Result | Command |
| --- | --- | --- |
| Contract tests | **123 passed, 0 failed** | `cargo test` |
| of which against the real Blend v2 contracts | **21 passed, 0 failed** | `cargo test -p covenant-blend-adapter` |
| Website tests | **19 passed, 0 failed** | `cd web && npm test` |
| Full scenario on Stellar's test network | **27 checks passed, 0 failed** | `cd web && npm run testnet` |
| Safety rules broken on purpose | **43 of 44 noticed.** A second check covers the other one | by hand |
| Formatting and strict warnings | Clean | `cargo fmt --check`, `cargo clippy` |
| Website types and build | Clean | `cd web && npm run build` |
| Coverage | Not measured on our computer. GitHub measures it on every push, and fails below 95% | `cargo llvm-cov --workspace` |

The name and result of every test are on the [Proof page](https://covenant-stellar.vercel.app/#/proof). `npm run test:report` runs them all and saves that list.

## What the contract tests cover

| Area | Examples |
| --- | --- |
| The rule itself | A direct seizure is refused. Repaying first allows it. A failed seizure moves no money |
| Getting around it | Removing the pool, leaving Covenant, freezing the pool, seizing twice, coming back with missing collateral |
| A company and a dishonest pool together | Approving it, disguising it with honest code, settling through it, erasing a loan |
| Building | The factory, guard and pools run as compiled code, and contain the hashes of the code we publish |
| Second line of defence | A dishonest pool that got in anyway: inventing, inflating or hiding a debt, keeping the repayment, changing its code, recording a loan nobody took |
| Unauthorized pools | One that isn't approved, one built by another guard, an ordinary wallet, a fake Blend |
| Signatures | Nobody can act for someone else. The company signs for an exact payment. A new company key needs both signatures |
| Part payments | The debt goes down everywhere, tokens stay protected, no day is charged twice, the due date stays |
| Loans | Several borrowers, two pools at once, failed repayment, double repayment, borrowing again |
| Default | Too early, sold once only, a buyer who can't pay, a debt larger than the collateral |
| Real Blend | Loans, interest, failed seizures, a liquidation auction, and the same Blend pool without Covenant. See [BLEND.md](BLEND.md) |
| Known limits | Tests named `known_limit_...` show what Covenant does **not** prevent |

## What the test network run covers

It makes new accounts, uploads all the contracts, deploys Blend's official contracts, and plays five scenes: with Covenant, without it, a borrower who stops paying, a real Blend pool, and a company working with a dishonest pool. The last run made 26 recorded transactions. Nine are refusals, sent on purpose so anyone can look them up.

## 3,000 random actions

`random_actions_never_leave_a_loan_without_collateral` plays 12 games of 250 random actions: borrowing, repaying in parts or in full, seizing, freezing, defaulting, removing the pool, bringing it back and letting time pass. After every action it checks that:

- the pool's totals match its loans, and the guard's own records match the pool's,
- while any loan is open, the pool holds all recorded collateral and is still protected,
- a company that takes tokens has paid exactly what was owed.

The seeds are fixed, so any failure can be replayed.

## Breaking the rules on purpose

Passing tests prove little if they would pass anyway. We removed safety rules from the guard, the pool and the Blend adapter, one at a time, and ran the tests each time.

At first the tests noticed 40 of the 44. Three misses were gaps in the tests for the newest rules: only the company can approve a pool or have an adapter built, and the adapter refuses a fake Blend. The rules worked, but nothing would have noticed if they broke. We added those tests, broke the rules again, and all three were noticed.

The last one is the limit on the debt a pool quotes. Removing it changes nothing, because a second limit on the amount really charged stops the same payment.

## What isn't covered

- No independent audit and no formal proof.
- Approving a loan with a real browser wallet hasn't been tested. The one-click test wallet has.
- The website's tests cover its data, links and helpers. We checked its pages, the demo and live loans by hand in a browser.
- A Blend liquidation, and the second line of defence against dishonest pools, are tested on a simulated ledger and not on the test network.
- Nothing has been tested on Stellar's main network.
