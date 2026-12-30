# Which operation chose the epoch?

[Carlos (Zealynx) asked](https://ethereum-magicians.org/t/matching-erc-7540-claims-to-request-ids-in-a-batch/30996/2) whether an indexer could use `DepositSharesClaimed` directly. Yes. On [Plether at 5b84a82](https://github.com/Plether-Fi/plether-core/blob/5b84a82e8197fa9ba98c39c07eeda4e48067c39f/packages/perps/src/TrancheVault.sol#L1163-L1165), the event gives the controller, epoch, assets and shares. Use `AsyncDepositSharesClaimed` for an explicit receiver. Select one stream from the vault and keep each occurrence in that stream. Neither requires a neighboring log.

The question for a wallet comes earlier. Can it take 30 from a later epoch while leaving 100 at the head? The [entry points](https://github.com/Plether-Fi/plether-core/blob/5b84a82e8197fa9ba98c39c07eeda4e48067c39f/packages/perps/src/TrancheVault.sol#L999-L1042) give different answers.

## Reproduce locally

With Git and Foundry available, start at the root of this repository. The commands create a separate checkout and use the upstream test fixture and pinned submodules. No wallet, chain endpoint or deployment is needed.

```sh
work=$(mktemp -d)
git clone --no-checkout https://github.com/Plether-Fi/plether-core.git "$work/plether"
git -C "$work/plether" checkout --detach 5b84a82e8197fa9ba98c39c07eeda4e48067c39f
git -C "$work/plether" submodule update --init --recursive
mkdir -p "$work/plether/review"
cp examples/plether/ClaimRoutes.t.sol "$work/plether/review/"
(cd "$work/plether" && FOUNDRY_TEST=review forge test --match-contract '^ClaimRoutesTest$' -vv)
```

## Local observations

All five tests passed locally with Forge 1.7.1 and solc-js 0.8.39 (via IR, 200 optimizer runs). The [trace excerpt](./trace-excerpt.txt) shows the calls and events for the later epoch. Use `-vvvv` in place of `-vv` for the full trace. In this run the head was 474871 and the later epoch was 474872. The tests derive both IDs from the requests.

Each [test](./ClaimRoutes.t.sol) starts with the same controller and two finalized epochs, each with 100 assets available (six decimals). All quantities in the table are assets.

| Test or step | Head remaining | Later remaining |
| --- | ---: | ---: |
| Ordinary deposit of 30 | 70 | 100 |
| Mint half of the shares available at the head | 50 in this run | 100 |
| Request delivery to a different receiver, expect a revert | 100 | 100 |
| First call to `claimDeposit(later, 30e6, C, C)` | 100 | 70 |
| Then as C, call `claimDepositShares(later)` | 100 | 0 |

The last two steps in the table form one test. The first call fixes the amount. The second takes whatever remains at execution for the caller. Each event stream independently reports the same two credits of 30 and 70 for one epoch. Adding the streams gives 200. Keeping just one record per epoch drops a credit. The share balance increase matches the sum of the two return values.

## Can the later epoch borrow from the head?

[Carlos (Zealynx) suggested this case](https://ethereum-magicians.org/t/matching-erc-7540-claims-to-request-ids-in-a-batch/30996/4). In `test_shortLaterEpochCannotBorrowFromHead`, the controller first claims 90 from the later epoch. The head has 100 and the later epoch has 10. The next request for 30 at the later epoch reverts with [the selected epoch's limit](https://github.com/Plether-Fi/plether-core/blob/5b84a82e8197fa9ba98c39c07eeda4e48067c39f/packages/perps/src/TrancheVault.sol#L1085-L1090), `ERC4626ExceededMaxDeposit(C, 30e6, 10e6)`. Both asset entitlements, the head pointer, the controller's share balance and the later epoch's claimable shares remain unchanged. Claiming exactly 10 then delivers those shares and leaves the head at 100.

The [two-vault rollback checks](../batch.md) use separate local fixtures. This pinned example tests the single-vault shortfall only.

The [receiver rule](https://github.com/Plether-Fi/plether-core/blob/5b84a82e8197fa9ba98c39c07eeda4e48067c39f/packages/perps/src/TrancheVault.sol#L1738-L1746) requires the controller to receive the shares. The two-receiver example in the [main README](../../README.md#which-request-paid-alice) uses a different, local model. These tests cover one source revision and one deposit configuration. They establish neither deployment behavior nor support for the proposed ERC-165 interfaces.
