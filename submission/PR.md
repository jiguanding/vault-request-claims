# Add ERC: Asynchronous Vault Claims by Request ID

A controller has 100 assets claimable at the head of a queue and 10 at a later ID. A wallet asks for 30 from the later ID. An ordinary deposit can deliver 30 shares from the head. The proposed call reverts because only 10 are available at the selected ID.

The two optional interfaces let wallets discover exact-input deposits and redemptions separately. Vaults can keep their existing events, receiver restrictions and whole-balance policies. A zero-ID vault has no second position to select.

[Discussion](https://ethereum-magicians.org/t/matching-erc-7540-claims-to-request-ids-in-a-batch/30996) led to removing a mandatory adjacent event. Carlos (Zealynx) [suggested the shortfall and rollback cases](https://ethereum-magicians.org/t/matching-erc-7540-claims-to-request-ids-in-a-batch/30996/4). The revised text limits the guarantee to one claim and shows what happens when an outer caller propagates or catches the second failure.

The [implementation survey](https://github.com/jiguanding/vault-request-claims/blob/main/PRIOR-ART.md) covers existing signatures. The [two-vault checks](https://github.com/jiguanding/vault-request-claims/blob/main/examples/batch.md) exercise local fixtures. The [Plether example](https://github.com/jiguanding/vault-request-claims/blob/main/examples/plether/README.md) checks a pinned source revision separately. No deployment or adoption is claimed.
