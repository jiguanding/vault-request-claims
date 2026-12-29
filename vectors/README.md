# Portable cases

[Cases](./cases.json) use base units written as decimal strings to preserve every bit of a `uint256`. [Wire examples](./wire.json) give calldata, successful return data and ordered logs from local execution. The test compares the decoded JSON to freshly executed examples. No revert selector is prescribed.

## Setup for each row

1. Reset the vault. Use distinct controller `C`, receiver `R` and operator `O`. In the wire examples these addresses contain 40 repetitions of `1`, `2` and `3` respectively after the hex prefix. The batch uses a contract as controller.
2. In `side`, set up ID 7 with 40 ready at one for one. Make this the default. Add `id` for the same controller with `ready` currently claimable and `pending` still pending (default zero). Fund the outputs. ID 7 stays untouched in every row.
3. Use `price` as output numerator and input denominator, default `[1,1]`. Round down for this fixture. The `balance` model allows partial claims. The `cursor` model requires the whole currently ready amount. The paper prescribes neither a specific rate nor a universal rounding formula.
4. Move `release` units from pending to ready if present. The chosen `amount` is already fixed. For `operator`, C authorizes O. For `revoked`, C authorizes O and revokes O before execution. In either case O calls. Otherwise C calls.
5. Execute the method for `side` with `(select ?? id, amount, R, C)`. Compare the output and the receiver's increase to `output`. A null output means a revert with no surviving claim logs or balance changes. Check `left` at the original `id`, plus the untouched 40 at ID 7 and the residual pending amount.
6. On success, check the vault’s settlement event and its fields. A delegated deposit records C first. A delegated redemption records O first and C third. The core check accepts a settlement with or without additional events.

## What the cases distinguish

| Pair | Observation |
| --- | --- |
| D1, R1 | Non-default selection, input units and delegated redemption |
| D2, R2 | Whole-balance policy, delegated deposit and rounding |
| D3, R3 | Pending funds and a second ID cannot fill a shortfall |
| D4, R4 | The allocation grows from 30 to 50 after the amount is chosen |
| D5, R5 | Zero amount and revoked operator |
| D6, R6 | Zero ID and zero rounded proceeds |
| D7, R7 | Unknown high-bit alias of 9 and real high-bit neighbor of 7 |
| D8, R8 | A literal maximum amount and a positive rounded output |

D7 selects `2^200 + 9` while only 9 is funded. R7 funds `2^200 + 7` alongside 7 and spends the former. The local suite also uses the maximum unsigned integer as both a valid ID and a fully funded exact amount.

[The adapter](../lib/vectors.mjs) documents the required observations. The fixture-specific `seed` and `release` calls are conveniences for producing an initial state. Replace them with the host's own request and fulfillment machinery. Use only cases whose initial states and pricing policies the host can represent. Remap IDs consistently if the host allocates them.

## Receipt conventions

The wire examples also exercise an **experimental** `ClaimRequestId(uint256 indexed requestId)` event. In this experiment only, each successful scoped call emits one marker immediately after its settlement with no intervening call. Both logs come from the same vault. Parse the unfiltered ordered receipt with [readPairs](../lib/claims.mjs) only for a known user of this convention. An empty result says nothing about which position was charged.

For an isolated call the default `runCase(row, make)` checks the core, including its single settlement, without assuming any particular log position. Pass `{ marker: true }` as the third argument to additionally check the experimental pair. The same ERC-165 answers work in both tests.

Wire log `index` values are local zero-based offsets in the sample. JSON-RPC `logIndex` values may start higher. Keep the original order. The pair's first log contains the financial amounts. Its companion contains a single indexed ID. Do not sum the pair as two settlements or collapse repeated IDs. Store a transaction and log location for each observation, and account for chain reorganizations.
