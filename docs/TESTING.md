# Test report

Results from 25 December 2026. Everything here can be repeated.

| Check | Result | Command |
| --- | --- | --- |
| Contract tests | **62 passed, 0 failed** | `cargo test` |
| Full scenario on Stellar's test network | **16 checks passed, 0 failed** | `cd web && npm run testnet` |
| Safety rules broken on purpose | **19 of 20 noticed**, see below | by hand |
| Formatting and strict warnings | Clean | `cargo fmt --check`, `cargo clippy` |
| Website types and build | Clean | `cd web && npm run build` |
| Coverage of the two contracts | **99.3% of lines** (449 of 452). Measured on GitHub in [this run](https://github.com/jemaa3/covenant/actions/runs/51831417601). Every run fails below 95% | `cargo llvm-cov --workspace` |

## What the contract tests cover

| Area | Examples |
| --- | --- |
| The rule itself | A direct seizure is refused. Repaying first allows it. A failed seizure moves no money |
| Getting around it | Removing the pool, leaving Covenant, freezing the pool, seizing twice, coming back with missing collateral |
| Signatures | Nobody can act for someone else. The company signs for an exact payment. A new company key needs both signatures |
| Bad pools | One that keeps the debt open, one that charges more than it quoted, one that tries to reach another pool |
| Loans | Several borrowers at once, limits that follow the price, failed repayment, double repayment, borrowing again |
| Default | Too early, sold once only, a buyer who can't pay, a debt larger than the collateral |
| Bad settings | A price of zero, lending more than the collateral is worth, loans due at once, amounts of zero or less |
| Known limits | Four tests named `known_limit_...` show what Covenant does **not** prevent |

## 3,000 random actions

`random_actions_never_leave_a_loan_without_collateral` plays 12 games of 250 random actions: borrowing, repaying, seizing, freezing, defaulting, removing the pool, bringing it back and letting time pass. After every action it checks that:

- the pool's totals match its loans,
- while any loan is open, the pool holds all recorded collateral and is still protected,
- a company that takes tokens has paid exactly what was owed.

The seeds are fixed, so any failure can be replayed.

## Breaking the rules on purpose

Passing tests prove little if they would pass anyway. We removed 20 safety rules from the contracts, one at a time, and ran the tests each time.

The first round caught 18. The two it missed:

| Rule removed | Why the tests missed it | Now |
| --- | --- | --- |
| Only the guard may release collateral from the pool | A real gap. The old test failed for a different reason, so it proved nothing | Added `a_stranger_cannot_release_collateral`, which catches it |
| Compare the quoted debt with the company's cap before paying | Nothing gets through: the guard compares the amount again after paying, and undoes everything | Left as it is. The two checks overlap |

The 18 caught at once were: seizing a pool, freezing a pool, charging over the cap, taking tokens while a debt remains, approving a non-pool, removing a pool with loans, leaving with loans open, leaving without notice, changing the key without the new key's signature, acting without the company's signature, lending with collateral missing, lending without the guard in control, lending when closed, releasing collateral during a loan, defaulting early, lending over the limit, losing track of collateral, and rounding interest down.

## What isn't covered

- No independent audit and no formal proof.
- The website has no automated tests of its own. We checked it by hand in a browser: every page at ten widths in both themes, the demo and loans on the live test network.
- Approving a loan with a real browser wallet hasn't been tested. The one-click test wallet has.
- The tests run against Stellar's local simulator. The test network run covers the main scenarios, not every test.
- Nothing has been tested on Stellar's main network.
