# Asynchronous Vault Claims by Request ID

Working paper for discussion · No ERC number assigned

[The original thread](https://ethereum-magicians.org/t/matching-erc-7540-claims-to-request-ids-in-a-batch/30996) asked how to recover an ID from a receipt. [Carlos (Zealynx)](https://ethereum-magicians.org/t/matching-erc-7540-claims-to-request-ids-in-a-batch/30996/2) pointed out that Plether already reports it. He then [suggested testing a shortfall and batch rollback](https://ethereum-magicians.org/t/matching-erc-7540-claims-to-request-ids-in-a-batch/30996/4) and later [supported the per-call guarantee and proposed a warning before signing](https://ethereum-magicians.org/t/matching-erc-7540-claims-to-request-ids-in-a-batch/30996/6). See the [executable checks](./examples/batch.md), [event compatibility notes](./PRIOR-ART.md#existing-claim-events) and [submission files](./submission/README.md).

## Abstract

An [ERC-7540](https://eips.ethereum.org/EIPS/eip-7540) vault can report a claimable balance for each request ID. Its ordinary claim functions leave the choice of ID to the vault. This extension lets a controller or its operator specify a nonzero ID and an exact input amount. Each call spends that amount from the selected position or reverts. Vaults advertise support separately for deposits and redemptions.

## Motivation

A controller has 40 assets claimable under ID 7 and another 40 under ID 9. Both convert one for one. The controller wants to take 30 from ID 9.

A vault that takes the oldest balance first can deliver exactly 30 shares and emit exactly the `Deposit` event the controller expected. The remaining balances are 10 and 40. The controller wanted 40 and 10.

A contract can read ID 9 before and after the call and revert if the debit is wrong. It still cannot tell this vault to leave ID 7 alone and deliver the shares from ID 9. The rationale of ERC-7540 leaves selection by nonzero ID to a separate extension.

## Specification

The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT", "SHOULD", "SHOULD NOT", "RECOMMENDED", "NOT RECOMMENDED", "MAY", and "OPTIONAL" in this document are to be interpreted as described in RFC 2119 and RFC 8174.

### Interfaces

```solidity
interface IDepositClaimById {
    function claimDeposit(uint256 requestId, uint256 assets, address receiver, address controller)
        external returns (uint256 shares);
}

interface IRedeemClaimById {
    function claimRedeem(uint256 requestId, uint256 shares, address receiver, address controller)
        external returns (uint256 assets);
}
```

A vault MAY support either claim interface or both. For each one it advertises, it MUST implement the corresponding asynchronous flow of ERC-7540. The following [ERC-165](https://eips.ethereum.org/EIPS/eip-165) queries apply to the vault entry point, including when the [ERC-7575](https://eips.ethereum.org/EIPS/eip-7575) share token has a different address.

| Flow | Existing asynchronous interface | Additional interface | Input balance |
| --- | --- | --- | --- |
| Deposit | `0xce3bbe50` | `0x51a2a29c` | `claimableDepositRequest(requestId, controller)` in assets |
| Redemption | `0x620ee8e4` | `0x98d00408` | `claimableRedeemRequest(requestId, controller)` in shares |

For each flow, the vault MUST return true from `supportsInterface` for the additional ID if and only if it implements the rules in this specification for that flow. Each additional ID is the selector of one function. The existing interface IDs are unchanged. A vault that aggregates requests under ID zero MUST NOT advertise either additional interface.

Clients MUST NOT infer partial-claim support, a request ID event, log order or batch atomicity from these IDs. A client instructed to spend from a particular ID MUST NOT retry through an unscoped function without a new instruction.

### Selection and authority

The position key is `(vault, flow, controller, requestId)`. It includes all fungible requests at that key. The input `n` is measured in assets for deposits and shares for redemptions. Let `q` be the amount the corresponding getter would report when the vault evaluates the claim, after any separate fulfillment and before any debit for this call. A controller-wide limit or an earlier quote cannot substitute for `q`.

A call MUST revert if any of the following holds.

* `requestId` or `n` is zero, or either address argument is the zero address.
* The caller is neither `controller` nor an operator for which `isOperator(controller, msg.sender)` is true at execution.
* `n > q`, even if the controller has sufficient balances elsewhere.

The vault MUST treat `requestId` and `n` as literal unsigned 256-bit integers. Implementations MUST NOT substitute another ID, treat an amount as a sweep instruction, or satisfy a shortfall from another position.

### Settlement

The vault MUST apply the selected position's settlement terms, including fees, rounding and receiver restrictions. If the receiver is ineligible, the call MUST revert. The vault MUST NOT substitute another receiver.

A vault MAY require the entire claimable balance. In that case it MUST revert unless `n == q`. If the full balance is otherwise payable, the vault MUST permit a full claim even when an ordinary claim would select another ID first. No ordering of IDs is implied by their numeric values.

On success the vault MUST debit exactly `n` from this position and no other. The debit changes `q` to `q - n`. The vault MUST account for the debit on every path that spends the same balance, including ordinary claims. The claim itself MUST NOT consume pending balances, initiate a new request, or collect the input tokens again. Separate fulfillment and claim operations in the same transaction are accounted for separately.

* `claimDeposit` MUST deliver the shares due for `assets` to `receiver` and return the number of shares delivered.
* `claimRedeem` MUST deliver the assets due for `shares` to `receiver` and return the number of assets delivered. The input shares MUST have been burned by completion of the claim. Shares burned earlier in the request lifecycle MUST NOT be burned again.

If the output is zero or the vault cannot complete settlement, the call MUST revert. No balance change or log from a reverted call persists.

### Composition

The exact-input guarantee applies to each vault call. A batch can settle in part. If the caller catches a later claim's failure and all enclosing calls succeed, earlier successful claims remain settled. A revert of an enclosing call rolls back every claim within it, including its logs. This extension defines no batch entry point or batch failure policy.

### Receipt

For each successful call the vault MUST emit exactly one corresponding [ERC-4626](https://eips.ethereum.org/EIPS/eip-4626) settlement event with the input and output above.

| Call | Event and argument order |
| --- | --- |
| `claimDeposit` | `Deposit(controller, receiver, assets, shares)` |
| `claimRedeem` | `Withdraw(msg.sender, receiver, controller, assets, shares)` |

This extension requires no additional event and imposes no adjacency rule. Vaults MAY retain their own claim events. Consumers MUST NOT count multiple representations of the same settlement as separate credits.

## Rationale

### Why specify an amount?

Suppose 30 shares are ready when the controller prepares a redemption and another 20 become ready before execution. A function that takes only an ID can sweep 50. The exact-input call spends 30 or reverts. The two inputs use the units already returned by the per-ID getters, so a client need not invert a conversion or ask for an asynchronous preview.

### Why separate selection from indexing?

A wallet needs a guarantee before signing that the vault will charge only the selected position. An indexer needs evidence after settlement. A native event may answer the second question even when the caller had no choice of ID. Conversely, a call can debit the right ID while leaving it out of the logs.

An adjacent marker would impose an extra log and could disrupt an existing sequence. A vault may already report all relevant fields in a native event. Without a documented mapping, two equal settlements to different receivers can leave a receipt-only indexer unable to determine which ID funded each receiver.

### Why allow whole-balance claims?

A vault may calculate fees or distribute a rounding remainder only once per position. It can support selection without defining how to split that amount. The caller can request the balance it read and handle a revert if that balance changed.

## Backwards Compatibility

The ordinary claim functions keep their selection rules. They see the same remaining balances as the new functions. This proposal changes neither request creation nor the existing preview and limit functions. A vault that aggregates every request under ID zero gains no selection capability. A vault committed to strict claim ordering can omit the extension. Existing functions with matching signatures can opt in after satisfying the behavioral, settlement and discovery requirements. A signature by itself gives no assurance about those rules.

A vault may emit more than one native event for the same credit. Indexers can use a single documented event stream and retain each occurrence. Deduplicating by request ID loses repeated payments on one position.

## Test Cases

Each row starts afresh. Controller `C` has 40 units at ID 7 and the listed balance at ID 9 in the tested flow. There are no other changes during the call. Output is one for one unless stated. Successful calls pay `R`. A failed call leaves both balances unchanged and emits no logs.

| Operation at ID 9 | Claimable at execution | Expected result | Remaining at IDs 7, 9 |
| --- | --- | --- | --- |
| Deposit 30, partial claims allowed | 40 assets | 30 shares | 40, 10 |
| Redeem 30 as operator `O` at 3 assets per 2 shares | 40 shares | 45 assets | 40, 10 |
| Deposit 30, another 20 pending | 10 assets | Revert | 40, 10 |
| Deposit 30 after a second allocation of 20 | 50 assets | 30 shares if partial claims allowed | 40, 20 |
| Redeem 30 after the same increase, whole balance required | 50 shares | Revert | 40, 50 |
| Redeem 40 after `C` revokes `O`, called by `O` | 40 shares | Revert | 40, 40 |
| Redeem 1 at 1 asset per 3 shares, rounded down | 40 shares | Revert | 40, 40 |

If another claim has already taken 30 units from the 40 at ID 9, an ordinary claim for the remaining 50 across both IDs can spend 40 and 10 in a vault that aggregates them. No further scoped claim against either ID can succeed without a new allocation.

The operator redemption produces `Withdraw(O, R, C, 45, 30)`. A deposit made by the same operator for 30 assets at one share per asset produces `Deposit(C, R, 30, 30)`.

### Shortfall at a later position

At a vault with 100 available at the ordinary head (ID 7) and 10 at ID 9, ask for 30 from ID 9. Expect a revert with balances of 100 and 10. A valid full claim of 10 from ID 9 then leaves 100 and 0. As a control, start afresh on a vault that permits partial claims from its head. An ordinary claim of 30 leaves 70 and 10.

### Two vaults in one outer call

Reset both vaults for each row. Vault A has 30 at ID 7. Vault B has 100 at ID 7 and 10 at ID 9. Both settle one for one, with different output tokens. Controller C claims 30 from A's ID 7, then requests the indicated amount from B's ID 9 for the same receiver. There are no other state changes. The two outputs are measured separately.

| B input | Outer behavior | A remaining at 7 | B remaining at 7, 9 | Receiver gains A, B | Persisting settlement events |
| --- | --- | --- | --- | --- | --- |
| 30 | Revert on failure | 30 | 100, 10 | 0, 0 | None |
| 30 | Catch failure and return normally | 0 | 100, 10 | 30, 0 | A only |
| 10 | Both calls succeed | 0 | 100, 0 | 30, 10 | A and B |

Run once with deposit inputs in assets and again with redemption inputs in shares. Only the outer failure policy changes between the first two rows.

## Security Considerations

For all-or-nothing execution, the caller should propagate failures to the call enclosing the entire batch. Reverting a batch cannot undo a claim in an earlier transaction.

Before requesting a signature, a wallet should warn the user if some claims can settle while others fail. A successful outer transaction alone does not establish that every claim settled. The wallet should check each outcome before retrying. Repeating the full batch could spend a new allocation at a position already claimed.

Where the host permits, an operator can direct proceeds to a different receiver. A token allowance or approval to initiate a request does not authorize a claim. A controller granting operator rights should account for every position the operator can reach.

An exact input does not guarantee a minimum output. A contract requiring a minimum can check the return value and revert in the same transaction. Signed instructions need their own replay protection and expiry.

A vault should reserve the selected balance before calling out and protect all claim paths that spend it. Otherwise a callback could reach the same balance through an ordinary claim. A residual balance that rounds to zero cannot be cleared through this extension. Vaults should explain any separate procedure for such balances.

An interface response and the emitted logs are assertions by the vault. A ledger check can catch a wrong debit even when a log identifies the intended position. Consumers still need to assess the implementation. They should retain the chain, vault, flow and controller with the request ID. A receipt log's position distinguishes repeated claims on the same key.

## Copyright

Copyright and related rights waived via [CC0](./LICENSE.md).
