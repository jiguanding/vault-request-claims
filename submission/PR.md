# Add ERC: Asynchronous Vault Claims by Request ID

A vault has 100 assets ready at the head of a queue and 10 at a later ID. A controller asks for 30 from the later ID. An ordinary deposit could pay 30 from the head. A claim against the selected ID must revert.

[ERC-7540 leaves this choice to an extension](https://eips.ethereum.org/EIPS/eip-7540#including-request-ids-but-not-including-a-claim-by-id-method). This proposal defines two separately discoverable interfaces. A successful call spends exactly the specified assets on deposit or shares on redemption from one nonzero ID. The ordinary entry points continue to spend the same balances.

The [discussion](https://ethereum-magicians.org/t/matching-erc-7540-claims-to-request-ids-in-a-batch/30996) started with receipt attribution. [Carlos pointed out](https://ethereum-magicians.org/t/matching-erc-7540-claims-to-request-ids-in-a-batch/30996/2) that Plether's native event already supplies the ID. The proposed common behavior is what a caller can select **before** settlement. [Shortfall and rollback examples](https://ethereum-magicians.org/t/matching-erc-7540-claims-to-request-ids-in-a-batch/30996/5) led to [agreement on a per-call guarantee](https://ethereum-magicians.org/t/matching-erc-7540-claims-to-request-ids-in-a-batch/30996/6). The draft leaves batch failure handling to the caller and requires no additional event.

The [four-argument signatures have precedents](https://github.com/jiguanding/vault-request-claims/blob/167048a73d5836eaeab06f3057c8d68212af8007/PRIOR-ART.md). The [working repository checks](https://github.com/jiguanding/vault-request-claims/actions/runs/52777166767) use local fixtures. The [separate Plether exercise](https://github.com/jiguanding/vault-request-claims/blob/167048a73d5836eaeab06f3057c8d68212af8007/examples/plether/README.md) covers one deposit configuration at a pinned revision.

[One question for implementers](https://github.com/jiguanding/vault-request-claims/issues/1#issuecomment-8225185233) is whether a wallet needs separate discovery of partial claims. The draft permits whole-balance vaults to advertise the same interface. Neither policy can increase the requested input.

`9999` is a temporary placeholder pending editor assignment.
