# Submission candidate

[Read the paper](../WORKING-PAPER.md) · [Unnumbered Markdown source](./erc-draft_claim_by_id.md.txt) · [Proposed PR description](./PR.md) · [Forum discussion](https://ethereum-magicians.org/t/matching-erc-7540-claims-to-request-ids-in-a-batch/30996)

This is a working paper. It has no assigned ERC number. The template's Draft field is intended for a future submission. The [ERC repository](https://github.com/ethereum/ERCs) calls for prior discussion and consensus. The open question for wallet implementers is whether per-call selection is sufficient across both partial and whole-balance vaults.

## Editorial checks

* The [manuscript test](../test/manuscript.test.mjs) compares the body with the working paper, checks the Solidity interfaces and verifies the discovery table.
* The text uses [the upstream template](https://github.com/ethereum/ERCs/blob/4392c15445915f6b93a1e68346b3d5fcaa560e9a/erc-template.md). The numbered version was simulated locally with eipw 0.11.0, the [upstream configuration](https://github.com/ethereum/ERCs/blob/4392c15445915f6b93a1e68346b3d5fcaa560e9a/config/eipw.toml) and the four referenced ERCs. A temporary number was used only for that check.
* The extra `.txt` suffix preserves the literal front matter and relative links for the destination repository. Copy the source to `ERCS/erc-draft_claim_by_id.md` in a clean checkout of `ethereum/ERCs`. Include only that file in a new proposal PR. Keep the fixtures, review history and integration notes here.
* The preparation date is provisional. Once an editor assigns a number, follow [EIP-1](https://eips.ethereum.org/EIPS/eip-1#created-header) for the date, add the assigned number, rename the file and rerun upstream checks.
