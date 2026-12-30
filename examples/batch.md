# What survives a failed claim?

[Carlos (Zealynx) suggested both scenarios](https://ethereum-magicians.org/t/matching-erc-7540-claims-to-request-ids-in-a-batch/30996/4). A wallet can specify the debit on one vault. The contract making the calls determines whether the first settlement survives a failure on the second vault.

## Reproduce

From the repository root with Node.js 22.13 or newer, run the focused suite. It uses local contracts and no accounts with real funds.

```sh
npm ci --ignore-scripts --no-audit --no-fund
node --test test/batch.test.mjs
```

Expect six single-vault checks and 24 two-vault checks. To repeat the 24 on a fresh local node with mined transactions, install Anvil and run `npm run anvil`. Both engines use the [same assertions](../lib/batch.mjs). Independent replication by another reviewer remains open.

## Can another ID make up the difference?

Start with 100 at ID 7 and 10 at ID 9. Both pay one for one. Asking for 30 at ID 9 reverts without logs. Both balances and the receiver's balance stay unchanged. The next call takes 10 at ID 9 and leaves all 100 at ID 7.

* In `BalanceVault` ID 7 is the head. A separate ordinary claim of 30 from the original state succeeds, leaving 70 and 10. This rules out a general inability to pay 30.
* `CursorVault` requires the entire selected balance. It has no head. ID 7 is a second claimable position. Taking 10 proves the chosen position is payable.
* The [Plether example](./plether/README.md) checks a real queue in a local source checkout. It covers deposits and uses the controller as receiver.

## Does the first claim survive?

The [test controller](../test/fixtures/Controller.sol) calls two distinct vaults in a single outer call. A has 30 at ID 7. B has 100 at ID 7 and 10 at ID 9. The first call takes 30 at A's ID 7. Only the caller's treatment of B's failure differs in the first two rows. Each row starts fresh.

| Requested at B's ID 9 | Outer result | A left at 7 | B left at 7, 9 | Receiver gains by token | Settlement emitters |
| --- | --- | ---: | --- | --- | --- |
| 30 | Revert on failure | 30 | 100, 10 | 0, 0 | None |
| 30 | Success, second call reported failed | 0 | 100, 10 | 30, 0 | A |
| 10 | Success, both calls reported successful | 0 | 100, 0 | 30, 10 | A and B |

The [matrix](../test/batch.test.mjs) runs each row for deposits and redemptions with all four ordered pairs of the two local implementations. Each vault issues its own tokens. The receiver's balances are checked separately. The checks also cover pending balances, vault holdings, token supplies and settlement fields. The optional ID marker plays no part in these checks.

In EthereumJS the strict path must report the controller's `SecondFailed` error. That distinguishes a failure on B from an unintended failure on A. The Anvil run checks the transaction status, logs and resulting balances. Its return tuple comes from a separate preflight call. An ordinary transaction receipt carries no return tuple.

## Independent check

A minimal independent run needs only the first two rows. Use a different caller if possible. Record the source revision, which calls ran, A's remaining balance, B's two balances, receiver deltas and settlement emitters. Report which failure policy the caller used. A controller restricted to receiving its own proceeds can serve as the receiver in both calls. No live deployment is needed.
