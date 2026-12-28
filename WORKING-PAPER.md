# Asynchronous Vault Claims by Request ID

Working paper for discussion · No ERC number assigned

## Abstract

An [ERC-7540](https://eips.ethereum.org/EIPS/eip-7540) vault can report a claimable balance for each request ID. Its ordinary claim functions leave the choice of ID to the vault. This proposal lets a controller or its operator spend an exact amount from one nonzero ID. A log next to the settlement event identifies the ID that was charged. Vaults can support deposits, redemptions, or both.

## Motivation

A controller has 40 assets claimable under ID 7 and another 40 under ID 9. Both convert one for one. The controller wants to take 30 from ID 9.

A vault that takes the oldest balance first can deliver exactly 30 shares and emit exactly the `Deposit` event the controller expected. The remaining balances are 10 and 40. The controller wanted 40 and 10.

A contract can read ID 9 before and after the call and revert if the debit is wrong. It still cannot tell this vault to leave ID 7 alone and deliver the shares from ID 9. Off chain, an accountant looking at two identical settlement events in a batch has the same problem in reverse. Which request did each event settle?

## Specification

The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT", "SHOULD", "SHOULD NOT", "RECOMMENDED", "NOT RECOMMENDED", "MAY", and "OPTIONAL" in this document are to be interpreted as described in RFC 2119 and RFC 8174.

### Interfaces

```solidity
interface IClaimRequestEvents {
    event ClaimRequestId(uint256 indexed requestId);
}

interface IDepositClaimById is IClaimRequestEvents {
    function claimDeposit(uint256 requestId, uint256 assets, address receiver, address controller)
        external returns (uint256 shares);
}

interface IRedeemClaimById is IClaimRequestEvents {
    function claimRedeem(uint256 requestId, uint256 shares, address receiver, address controller)
        external returns (uint256 assets);
}
```

A vault MAY support either claim interface or both. For each one it advertises, it MUST implement the corresponding asynchronous flow of ERC-7540. The following [ERC-165](https://eips.ethereum.org/EIPS/eip-165) queries apply to the vault entry point, including when the [ERC-7575](https://eips.ethereum.org/EIPS/eip-7575) share token has a different address.

| Flow | Existing asynchronous interface | Additional interface | Input balance |
| --- | --- | --- | --- |
| Deposit | `0xce3bbe50` | `0x51a2a29c` | `claimableDepositRequest(requestId, controller)` in assets |
| Redemption | `0x620ee8e4` | `0x98d00408` | `claimableRedeemRequest(requestId, controller)` in shares |

For each flow, `supportsInterface` MUST return true for the additional interface if and only if the vault supports all the rules below for that flow. Each additional ID is the selector of one function. There is no combined ID. The existing interface IDs are unchanged. A vault using the ERC-7540 zero-ID convention MUST NOT advertise either additional interface.

A client acting on an instruction to spend from a particular ID MUST NOT silently retry through an unscoped function if discovery or execution fails.

### Selection and authority

Within a vault, a position is the tuple `(flow, controller, requestId)`. It includes all fungible requests at that key. Let `n` be the input amount and `q` the position's claimable balance when the vault processes the call. The input balance in the table above determines `q`. Neither a controller-wide limit nor a quote from an earlier block determines it.

A call MUST revert if any of the following holds.

* `requestId` or `n` is zero, or either address argument is the zero address.
* The caller is neither `controller` nor an operator for which `isOperator(controller, msg.sender)` is true at execution.
* `n > q`, even if the controller has sufficient balances elsewhere.

The vault MUST treat `requestId` and `n` as literal unsigned 256-bit integers. Implementations MUST NOT substitute another ID, treat an amount as a sweep instruction, or satisfy a shortfall from another position.

### Settlement

The vault MUST apply the selected position's ordinary settlement terms, including fees, rounding and restrictions. A vault MAY require the entire currently claimable balance, in which case it MUST revert unless `n == q`. When the full balance is otherwise payable, the vault MUST allow it to be claimed by ID even if the ordinary claim function would choose a different ID first.

On success the vault MUST debit exactly `n` from this position and no other. The debit changes `q` to `q - n`. The vault MUST account for the debit on every path that spends the same balance, including ordinary claims. The claim itself MUST NOT consume pending balances, initiate a new request, or collect the input tokens again. Separate fulfillment and claim operations in the same transaction are accounted for separately.

* `claimDeposit` MUST deliver the shares due for `assets` to `receiver` and return the number of shares delivered.
* `claimRedeem` MUST deliver the assets due for `shares` to `receiver` and return the number of assets delivered. The input shares MUST have been burned by completion of the claim.

If the output is zero or the vault cannot complete the required settlement, the call MUST revert. A revert leaves no debit, delivery or logs from that call.

### Receipt

For each successful call the vault MUST emit exactly one corresponding [ERC-4626](https://eips.ethereum.org/EIPS/eip-4626) settlement event with the input and output above.

| Call | Event and argument order |
| --- | --- |
| `claimDeposit` | `Deposit(controller, receiver, assets, shares)` |
| `claimRedeem` | `Withdraw(msg.sender, receiver, controller, assets, shares)` |

The very next log in the transaction receipt MUST be `ClaimRequestId(requestId)` from the same vault. The vault MUST emit this log exactly once per successful scoped claim and MUST NOT use it for other operations. The vault MUST NOT make an external call between the two emissions.

To attribute a settlement, a consumer MUST verify that the immediately preceding log in the same unfiltered receipt is a `Deposit` or `Withdraw` emitted by that vault. It MUST NOT infer the ID of an untagged settlement from a nearby tagged one.

## Rationale

### Why specify an amount?

Suppose 30 shares are ready when the controller prepares a redemption and another 20 become ready before execution. A function that takes only an ID can sweep 50. The exact-input call spends 30 or reverts. The two inputs use the units already returned by the per-ID getters, so a client need not invert a conversion or ask for an asynchronous preview.

### Why place the ID in a separate log?

The ERC-4626 `Deposit` and `Withdraw` events have no request ID. A single indexed ID alongside the settlement event keeps the amounts in one place. This costs one additional log and requires control over event ordering. In a batch, matching by amount, address or transaction hash alone is ambiguous. The next-log rule also works when a contract makes several claims in one call.

### Why allow whole-balance claims?

A vault may calculate fees or distribute a rounding remainder only once per position. It can support selection without defining how to split that amount. The caller can request the balance it read and handle a revert if that balance changed.

## Backwards Compatibility

The ordinary claim functions keep their selection rules. They see the same remaining balances as the new functions. This proposal changes neither request creation nor the existing preview and limit functions. A vault that aggregates every request under ID zero gains no selection capability. A vault committed to strict claim ordering can omit the extension. Existing functions with matching signatures can opt in after satisfying the behavioral and receipt requirements.

### Existing claim events

Some vaults already emit a self-contained claim event with the request ID and amounts. A consumer can decode that event by vault address, signature and indexed fields without consulting a neighboring log. Count one event family for each claim history. A settlement and its claim event describe the same credit.

Consider a vault that emits `Deposit → A → B`, where A and B are existing claim events. Inserting a marker after `Deposit` could break a consumer that expects A there. Appending a new self-contained event after B preserves the existing sequence. Appending `ClaimRequestId` there, however, produces an invalid pair. A decoder must never scan back over A and B to find a settlement.

If the existing sequence must remain intact, retain it on that path and leave the corresponding extension unadvertised. A separate receipt format carrying its own amounts and ID would need distinct discovery semantics. See the [worked example](./PRIOR-ART.md#existing-claim-events).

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

The operator redemption produces `Withdraw(O, R, C, 45, 30)` immediately followed by `ClaimRequestId(9)`. In a fresh deposit example, claim 30 from ID 9 and then 30 from ID 7 for the same receiver in one transaction. Both `Deposit(C, R, 30, 30)` logs are identical. Their respective next logs carry 9 and 7.

## Security Considerations

An operator can direct proceeds to a different receiver. A token allowance or approval to initiate a request does not authorize a claim. A controller granting operator rights should account for every position the operator can reach.

The amount limits input. It does not lock a rate, guarantee minimum proceeds or identify a particular installment. A later allocation to the same key can make identical calldata valid again. A contract requiring a minimum can check the return value and revert in the same transaction. Signed instructions need their own replay protection and expiry.

A vault should reserve the selected balance before calling out and protect all claim paths that spend it. Otherwise a callback could reach the same balance through an ordinary claim. A residual balance that rounds to zero cannot be cleared through this extension. Vaults should explain any separate procedure for such balances.

An interface response and a pair of logs are assertions by the vault. A ledger check can catch a wrong debit even when the pair identifies the intended position. Consumers still need to assess the implementation. They should retain the chain, vault, flow and controller with the request ID. A receipt log's position distinguishes repeated claims on the same key.

## Copyright

Copyright and related rights waived via [CC0](./LICENSE.md).
