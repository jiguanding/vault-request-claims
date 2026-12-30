# Asynchronous Vault Claims by Request ID

**[Submitted to ethereum/ERCs in PR #2456](https://github.com/ethereum/ERCs/pull/2456).** Awaiting an editor-assigned number. The temporary value in the file is a placeholder.

[For wallet implementers](https://github.com/jiguanding/vault-request-claims/issues/1#issuecomment-8225185233) · If a vault accepts only the entire claimable balance, would a wallet need to discover that restriction separately?

[Candidate text](./WORKING-PAPER.md) · [Submission materials](./submission/README.md) · [Two-vault reproduction](./examples/batch.md) · [CI runs](https://github.com/jiguanding/vault-request-claims/actions/workflows/claims.yml)

[Carlos (Zealynx) suggested two checks](https://ethereum-magicians.org/t/matching-erc-7540-claims-to-request-ids-in-a-batch/30996/4). Can a short claim take the difference from the head? What survives a failed second claim? The [tests](./test/batch.test.mjs) distinguish a vault's exact debit from a caller's decision to revert the batch. [Plether at a fixed revision](./examples/plether/README.md) provides a separate test of the first question. Its native claim events can stay in place.

A controller wants to claim 30 assets from request 9. Requests 7 and 9 each have 40 ready. Both pay one share per asset. With the same vault state, a wallet can see the following outcomes.

| Call | Shares received | Left at 7 | Left at 9 | ID in this fixture’s receipt |
| --- | ---: | ---: | ---: | --- |
| Ordinary deposit, oldest first | 30 | 10 | 40 | Unspecified |
| Ordinary deposit with a balance check on 9 | 0, reverted | 40 | 40 | None |
| `claimDeposit(9, 30, receiver, controller)` | 30 | 40 | 10 | 9 |

The two successful calls produce byte-identical `Deposit` logs. The contract in the middle row can reject a debit against the wrong balance. It cannot select the other one.

Read the [working paper](./WORKING-PAPER.md) for the exact rules and [implementation survey](./PRIOR-ART.md) for the existing four-argument ABI and other designs.

## Which request paid Alice?

This example uses a local vault that allows third-party receivers. Plether at the tested revision requires the controller to receive the shares.

The [Ethereum Magicians discussion](https://ethereum-magicians.org/t/matching-erc-7540-claims-to-request-ids-in-a-batch/30996) compares two batches. Each starts with 40 assets at ID 7 and 40 at ID 9. Alice receives 30 shares first, then Bob receives 30. Only the order of the two IDs changes.

| IDs in call order | Assets left at 7 and 9 after Alice | Assets left at 7 and 9 after Bob |
| --- | --- | --- |
| 9, 7 | 40, 10 | 10, 10 |
| 7, 9 | 10, 40 | 10, 10 |

The test controller reads the two balances between calls. These intermediate values are available to the test. An indexer with only the standard `Transfer` and `Deposit` logs and the final balances sees the same result in both runs. The calldata differs, and the experimental `ClaimRequestId` events distinguish the two assignments in the full receipt.

After installing dependencies, run `node --test --test-name-pattern="two receivers" test/claims.test.mjs` to reproduce this case.

## Try it

Use Node.js 22.13 or newer with npm. This repository contains no live endpoints or funded accounts.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run demo
node --test test/batch.test.mjs
npm test
npm run controls
```

The core suite compiles local Solidity with solc 0.8.30, optimizer 200, Cancun. It executes on EthereumJS VM. The controls compare two deliberate mistakes with a valid claim that emits no marker. With Foundry Anvil on the path, `npm run anvil` also runs the portable cases, a complete round trip, the batched receipt check and the two-vault cases against a fresh loopback-only instance. It shuts the instance down afterwards.

## Integration surface

| Choose a position by | Deposit | Redemption |
| --- | --- | --- |
| Exact input | Assets | Shares |
| Output | Shares | Assets |
| Existing asynchronous interface | `0xce3bbe50` | `0x620ee8e4` |
| Additional interface | `0x51a2a29c` | `0x98d00408` |
| Settlement event | `Deposit` | `Withdraw` |

A wallet checks the **vault** at a consistent block, including [ERC-165](https://eips.ethereum.org/EIPS/eip-165) detection, the operator and vault interfaces, and the selected flow and extension. The [client example](./lib/claims.mjs) expects a callback that performs bounded interface queries. It builds calldata only. It does not sign, grant approvals, assess a vault or enforce a minimum output.

A vault has to implement only the direction it advertises. Start with the [interfaces](./src/IRequestClaims.sol) or the compiler-generated JSON ABIs for [deposits](./abi/IDepositClaimById.json) and [redemptions](./abi/IRedeemClaimById.json). The [abstract example](./src/ClaimById.sol) shows where authorization, the debit and the settlement logs fit together for a dual-flow host. Both routes to the same balance need the same accounting and protection against reentry.

## Test another implementation

* Start with [the portable cases](./vectors/README.md). Compare the target key, the other key, the receiver's balance and the receipt. A matching return value alone misses the motivating failure.
* [BalanceVault and CursorVault](./test/fixtures/Vaults.sol) inject pre-claim balances. They exercise partial and whole-balance policies with different ledger layouts. Their base discovery responses are test doubles.
* [UnitVault](./test/fixtures/UnitVault.sol) starts with a local test asset and exercises requests, escrow, partial fulfillment and both claim paths. [The round trip](./lib/lifecycle.mjs) distinguishes the original owner, controller, operator and receiver.
* [A strategy on the OpenZeppelin ERC7540 base](./examples/openzeppelin/README.md) uses inherited authorization, token custody and settlement events. The same 15 cases exercise direct and escrow custody in EthereumJS and Anvil. The new claim methods are local to this experiment.
* [The contract controller](./test/fixtures/Controller.sol) demonstrates a minimum-output check, two claims in one transaction and a checked ordinary claim.

These are local teaching fixtures. They include unrestricted setup functions, a synthetic unit price in the round trip, and a history scan for the ordinary path. They are unsuitable for real assets. The tests cover the proposed extension and selected interactions with the base interfaces. They do not certify a vault or establish third-party adoption.

## What a wallet can infer from the interface

Two vaults can both let a wallet select ID 9. If the wallet asks for 30 and a new allocation raises the balance from 30 to 50, one can pay 30 and the other can revert. Neither can take 50. [The allocation change test](./test/claims.test.mjs#L161-L174) exercises both policies. [The allocation check](./lib/rounds.mjs) follows two controllers through two fulfillment rounds in both flows on EthereumJS and Anvil.

## Questions for implementers

1. Would your wallet need to discover partial-claim support separately, or is an exact input with a possible revert sufficient? What would the wallet do differently before signing?
2. Can you reproduce [the two-vault results](./examples/batch.md) with a different caller or vault? Which claim remains after the second call fails?
3. In your vault, can one controller hold two independently payable nonzero IDs at the same time? What chooses the next one today?
4. Does a claim event already identify the request? If so, which fields do consumers use? Would you need a separate, common receipt format even if your wallet could already select the ID? See the [compatibility example](./PRIOR-ART.md#existing-claim-events).

## License

The original material in this repository is dedicated under [CC0 1.0](./LICENSE.md). Installed dependencies retain their own licenses.
