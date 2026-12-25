# Covenant

**Some token companies can take their tokens back at any time, so lenders are afraid to accept them. Covenant makes the company repay the lender first.**

Covenant is a smart contract on Stellar. A token's issuer hands it the token's admin powers, then locks its own key. The issuer can still seize tokens. If those tokens back a loan, the lender is repaid in the same transaction, or nothing happens.

**[Try the live demo](https://covenant-stellar.vercel.app)**. No wallet needed.

## The problem

Issuers of regulated tokens keep the power to freeze and claw back balances. They often need it for legal reasons. But a lender who accepts such a token as collateral can lose it overnight.

In October 2026, [RedStone Research](https://www.redstone.finance/research/next-phase-rwa-stellar-2026/) counted $3.56 billion of tokenized assets on Stellar, with only $4.2 million (about 0.1%) used as lending collateral. It names clawback as one of the reasons, along with freezing, holder approval and slow redemption. Covenant tackles clawback and freezing, not the other two.

**Who it's for:** issuers who want their token to be one people can borrow against. An issuer can launch a separate "loan-ready" version and leave its existing token alone.

## Run it yourself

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

**Setup order matters.** The issuer moves the token's admin role to the guard first, then sets its original key's weight to zero. The other way round, the powers would be stuck with a dead key. The lock is needed because on Stellar the issuing account keeps its own clawback power even after the admin role moves.

**What the issuer can do through the guard**

| Action | Rule |
| --- | --- |
| `seize` | Any ordinary wallet. Refused for a protected pool |
| `repay_and_seize` | Repays the loan in full, then seizes. All or nothing, with a cap on what the issuer pays |
| `set_frozen` | Any ordinary wallet. Refused for a protected pool |
| `close_pool`, `remove_pool` | Stops new loans at once. Protection ends only when every loan is closed |
| `propose_exit`, `finish_exit` | Moves the powers elsewhere, after public notice and with no loans open |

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
- **Trusting the issuer.** The issuer can still mint new tokens, which can lower their value. It can also freeze or seize tokens in a lender's own wallet, including collateral the lender kept after a default.
- **Checking the lock.** A contract can't see whether the issuer's old key is locked. Lenders should check the issuing account on a public explorer.
- **The pool is minimal.** One lender, one loan per borrower, full repayment only, and a fixed price. A real one needs a price feed and liquidations.
- **Legal orders.** Repaying first may not suit every court order or sanctions rule. No issuer has reviewed this yet.

## Related work

- [RWA Guard](https://github.com/Khalid-000-ME/RWA-Guard) pauses a lending pool after a freeze or clawback has happened. Covenant acts before, and makes the lender whole.
- [Overdose](https://github.com/EternalZaeron/overdose) works on liquidating restricted collateral through approved liquidators.

## Licence

[MIT](LICENSE)
