# Submission record

[Live PR #2456](https://github.com/ethereum/ERCs/pull/2456) · [Initial file](https://github.com/jiguanding/ERCs/blob/1809194d0b671fc07bfbb44ef0828affd4bf13f3/ERCS/erc-9999.md) · [Opening description](./PR.md) · [Forum discussion](https://ethereum-magicians.org/t/matching-erc-7540-claims-to-request-ids-in-a-batch/30996)

Guanding Ji opened the proposal on 30 December 2026. No ERC number has been assigned. The opening file uses `9999` as a placeholder. The `Draft` field records the proposed status. The editor controls number assignment and the [creation date follows that assignment](https://eips.ethereum.org/EIPS/eip-1#created-header).

## What to review

* [Exact debit and whole-balance policies](../WORKING-PAPER.md#settlement). A new allocation between signing and execution can change the balance. A vault can refuse the old instruction but cannot enlarge it. [Would a wallet need separate discovery of partial claims?](https://github.com/jiguanding/vault-request-claims/issues/1#issuecomment-8225185233)
* [Two-vault reproduction](../examples/batch.md). An outer caller can propagate or catch the same failure. Only the first policy rolls back the earlier claim when the second fails.
* [Implementation comparisons](../PRIOR-ART.md). Existing signatures, per-controller queues and native events answer different integration questions.

## What was checked at submission

The [unnumbered source](./erc-draft_claim_by_id.md.txt) preserves the relative links expected by the upstream repository. The opening file adds `eip: 9999`. The [manuscript test](../test/manuscript.test.mjs) compares the body with the [working paper](../WORKING-PAPER.md), checks the Solidity interfaces and verifies the discovery table.

[Local-fixture CI](https://github.com/jiguanding/vault-request-claims/actions/runs/52777166767) ran the executable examples. The [upstream checks](https://github.com/ethereum/ERCs/actions/runs/52777568638) cover the submitted text and site build. Neither run establishes independent implementation or adoption.
