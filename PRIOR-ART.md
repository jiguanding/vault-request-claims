# What is already implemented?

The [rationale of ERC-7540](https://eips.ethereum.org/EIPS/eip-7540#including-request-ids-but-not-including-a-claim-by-id-method) leaves room for claims against a nonzero request ID. The original discussion also considered [separate claim methods and events](https://ethereum-magicians.org/t/eip-7540-asynchronous-erc-4626-tokenized-vaults/16153/15). Both the idea and the four-argument signatures have precedents.

## Three different choices of input

| Source at a fixed revision | Caller specifies | Consequence for integration |
| --- | --- | --- |
| Plether [interface](https://github.com/Plether-Fi/plether-core/blob/5b84a82e8197fa9ba98c39c07eeda4e48067c39f/packages/perps/src/interfaces/IAsyncTrancheVault.sol#L109-L133) and [entry points](https://github.com/Plether-Fi/plether-core/blob/5b84a82e8197fa9ba98c39c07eeda4e48067c39f/packages/perps/src/TrancheVault.sol#L999-L1069) | ID, amount, receiver, controller | Both signatures match this paper. Its ordinary deposit path selects the controller's head. |
| Altitude [deposit](https://github.com/AltitudeDP/HedgeFundCore/blob/e67b18bc16aa4ee92ac0f9dd135392d4306b4c41/src/HedgeFund.sol#L157-L164) and [redemption](https://github.com/AltitudeDP/HedgeFundCore/blob/e67b18bc16aa4ee92ac0f9dd135392d4306b4c41/src/HedgeFund.sol#L231-L239) | ID alone, or ID, receiver, controller | The implementation reads the amount on chain. These arguments cannot encode a smaller fixed debit. |
| Pharos [deposit](https://github.com/ZengLLQ/pharos-vault/blob/c1693dec22d61fde9a9f07ef2d892f047ab5572f/src/vault/PharosVault.sol#L368-L379) and [redemption](https://github.com/ZengLLQ/pharos-vault/blob/c1693dec22d61fde9a9f07ef2d892f047ab5572f/src/vault/PharosVault.sol#L441-L452), Bulla [redemption interface](https://github.com/bulla-network/factoring-contracts/blob/f4e3b2c71bfc75a1c737133c56058b4141334ab4/contracts/interfaces/ITrancheVault.sol#L333) | ID and receiver | Neither a separate controller nor an exact input is present in those signatures. |

### Existing claim events

At [Plether 5b84a82](https://github.com/Plether-Fi/plether-core/blob/5b84a82e8197fa9ba98c39c07eeda4e48067c39f/packages/perps/src/TrancheVault.sol#L1163-L1165), a deposit claim emits `Deposit`, `DepositSharesClaimed`, then `AsyncDepositSharesClaimed`. Both [claim events](https://github.com/Plether-Fi/plether-core/blob/5b84a82e8197fa9ba98c39c07eeda4e48067c39f/packages/perps/src/TrancheVault.sol#L226-L229) carry the indexed controller and epoch ID plus assets and shares. The latter also indexes the receiver. Either one gives epoch and amounts without log pairing. The [redemption path](https://github.com/Plether-Fi/plether-core/blob/5b84a82e8197fa9ba98c39c07eeda4e48067c39f/packages/perps/src/TrancheVault.sol#L1248-L1260) also has its own events.

[Carlos (Zealynx)](https://ethereum-magicians.org/t/matching-erc-7540-claims-to-request-ids-in-a-batch/30996/2) asked whether the existing event suffices. For this vault it does. There is also a [self-service route](https://github.com/Plether-Fi/plether-core/blob/5b84a82e8197fa9ba98c39c07eeda4e48067c39f/packages/perps/src/TrancheVault.sol#L1014-L1027) that takes the full remaining amount for the caller at a chosen epoch. Both routes require [the controller as receiver](https://github.com/Plether-Fi/plether-core/blob/5b84a82e8197fa9ba98c39c07eeda4e48067c39f/packages/perps/src/TrancheVault.sol#L1738-L1746). See the [local tests](./examples/plether/README.md).

As [Nrknhackall observed in the integration discussion](https://github.com/Plether-Fi/plether-core/discussions/192#discussioncomment-20843391), an external indexer might depend on the existing order. Whether any do remains unknown. The revised proposal allows the existing sequence to remain intact. The [vault's discovery code](https://github.com/Plether-Fi/plether-core/blob/5b84a82e8197fa9ba98c39c07eeda4e48067c39f/packages/perps/src/TrancheVault.sol#L321-L330) uses broader interfaces. Matching function signatures alone do not establish support.

### Reading receipts from the earlier experiment

The [earlier paper](https://github.com/jiguanding/vault-request-claims/blob/dd1a272a939a805f329a2e616cd8cb4a1e06ff66/WORKING-PAPER.md#receipt) required an adjacent marker. Removing it leaves the function selectors unchanged because ERC-165 excludes events. Check the receipt convention separately before using the [experimental decoder](./vectors/README.md#receipt-conventions). Without a documented mapping, leave the ID unresolved.

## When the ordinary limit is smaller than one settled balance

In a [local experiment](https://github.com/jiguanding/vault-claim-progress/blob/4fbc17cc6913e36fa3a68c282f414cf9f5db20c2/lib/scenarios.mjs#L139-L181) on the [OpenZeppelin manual epoch mock](https://github.com/OpenZeppelin/openzeppelin-contracts/blob/b7be722c5d5f006966283276e445f049a172973e/contracts/mocks/token/ERC7540EpochMock.sol), C has 100 pending in A. C and D each have 10 in B. B settles first. Both controllers have 10 claimable at B, but the ordinary input limit is 0 for C and 10 for D. C's queue still starts with A.

Once A settles, C's ordinary limit rises to 110 while B still holds only 10. The same limit can therefore understate or overstate the input available at a particular ID. The result holds for `maxDeposit` in assets and `maxRedeem` in shares. It follows the [documented queue rule](https://github.com/OpenZeppelin/openzeppelin-contracts/blob/b7be722c5d5f006966283276e445f049a172973e/docs/modules/ROOT/pages/erc7540.adoc#L343-L349). The mock does not implement the proposed selectors. [Results shared for discussion](https://github.com/OpenZeppelin/openzeppelin-contracts/issues/6447#issuecomment-8225625993).

## Where selection has little value

[Centrifuge's base vault](https://github.com/centrifuge/protocol/blob/98c2e4b5e07d8e24340f6cf58f88fbfdcb8097c6/src/vaults/BaseVaults.sol#L23-L30) uses a zero request ID. A controller's aggregate balance has no second key to select. The [deposit](https://github.com/hopperlabsxyz/lagoon-v0/blob/eaf5681d10379f3a72634ef2a9a78f0a16cba2b6/src/v1.0.0/libraries/ERC7540Lib.sol#L628-L655) and [redemption](https://github.com/hopperlabsxyz/lagoon-v0/blob/eaf5681d10379f3a72634ef2a9a78f0a16cba2b6/src/v1.0.0/libraries/ERC7540Lib.sol#L781-L807) paths in this revision of Lagoon use a per-controller last ID. Distinct request numbers in a codebase do not establish that a controller can hold two independently claimable IDs. That question should be settled with maintainers before treating a project as a prospective implementer.

## Related proposals

* [ERC-8161](https://eips.ethereum.org/EIPS/eip-8161) moves pending balances between controllers. [ERC-7887](https://eips.ethereum.org/EIPS/eip-7887) specifies cancellation and recovery. This paper spends a settled entitlement.
* [The epoch-based fixed-rate vault proposal](https://github.com/ethereum/ERCs/pull/2009) includes controller-level valuations. A controller-level quote does not choose an ID to debit.
* [Making 7540 Fungible](https://ethereum-magicians.org/t/making-7540-fungible/28253) and [tokenized withdrawal claims](https://ethereum-magicians.org/t/erc-tokenizing-withdrawal-claims-for-async-4626-vaults/28529) explore representing rights as tokens. Here the original controller relationship is retained.
* [ERC-7699](https://eips.ethereum.org/EIPS/eip-7699) is a precedent for associating a reference log with a transfer. Our experimental decoder uses strict adjacency for a pre-existing request ID. There is no dependency on that proposal.
* [OpenZeppelin's epoch design discussion](https://github.com/OpenZeppelin/openzeppelin-contracts/issues/6447) illustrates the range of fulfillment designs. The debit rule here concerns observable balances and works with either stored balances or derived entitlements.

## Scope of the search

The review used the [ERCs tree at ceb9c40](https://github.com/ethereum/ERCs/tree/ceb9c40e2f788b61ae8e4bf2f508f4d7d5844fff/ERCS), public pull requests, Ethereum Magicians threads and selected source revisions. Text matches can miss different names and unpublished work. The links establish source-level precedents. No deployment, project endorsement or adoption of this proposal is implied.
