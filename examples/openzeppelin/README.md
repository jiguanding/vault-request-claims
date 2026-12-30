# Two claim paths on the same ERC-7540 host

A vault can preserve its ordinary queue and still let a caller select a later position. This example builds a [three-epoch strategy](ThreeEpochs.sol) on the unmodified [OpenZeppelin ERC7540 base](https://github.com/OpenZeppelin/openzeppelin-contracts/blob/b7be722c5d5f006966283276e445f049a172973e/contracts/token/ERC20/extensions/ERC7540.sol). The strategy and [tests](exercise.mjs) are local work for [PR #2456](https://github.com/ethereum/ERCs/pull/2456). OpenZeppelin's published code at the pin supplies the base. It does not supply the proposed claim-by-ID methods.

## What changes for a caller

The first epoch funds the experiment. F then funds 100 for controller C in epoch 2. In epoch 3, F funds another 4 and 6 for C and 10 for D. Amounts are assets on deposit and shares on redemption. The first two records for C at epoch 3 are fungible. An operator for C can direct the output to R.

| State before a call | Ordinary input limit for C | C at epoch 3 | Result |
| --- | ---: | ---: | --- |
| Only 3 has settled among the two epochs | 0 | 10 | Ordinary 10 reverts. Selected 10 at 3 succeeds. D retains 10. |
| Both have settled, starting afresh | 110 | 10 | Selected 30 at 3 reverts. Ordinary 30 spends from 2. |
| After that ordinary 30 | 80 | 10 | Minting or withdrawing 75 spends 70 at 2 and 5 at 3. |
| After that 75 | 5 | 5 | Selected 10 at 3 reverts. Selected 5 exhausts C. D retains 10. |

The first two rows show why a controller-wide maximum cannot replace the position check. Compare the [baseline queue experiment](../../PRIOR-ART.md#when-the-ordinary-limit-is-smaller-than-one-settled-balance) on OpenZeppelin's own mock. This example builds a new strategy on the common base, leaving that mock unchanged.

## What an implementer supplies

* Both selected calls use the inherited operator check, then spend only the chosen position. The same internal debit accounts for ordinary deposit, mint, redemption and withdrawal. The local strategy fixes the price at one input unit per output unit.
* The ordinary path stops at the first pending position for the controller. The selected path can reach a later settled epoch. Its optional whole-balance policy applies only to the two new methods.
* The host supplies the token movements and standard events through [the deposit hook](https://github.com/OpenZeppelin/openzeppelin-contracts/blob/b7be722c5d5f006966283276e445f049a172973e/contracts/token/ERC20/extensions/ERC7540.sol#L740-L760) and [the withdrawal hook](https://github.com/OpenZeppelin/openzeppelin-contracts/blob/b7be722c5d5f006966283276e445f049a172973e/contracts/token/ERC20/extensions/ERC7540.sol#L827-L852). The tests check log arguments, recipient balances and supply. No claim marker is added.
* With direct custody the host mints shares on deposit claim and burns them on redemption request. With escrow it mints and burns at fulfillment. Redeeming a settled position never burns again. The same numeric ID can hold both deposit and redemption inputs for C.

## Reproduce

Run from the repository root with Node.js 24 and Git. Use a fresh checkout or point `OZ_REPO` to an existing clone containing the exact commit and skip the two Git commands. The [compiler driver](build.mjs) reads Git objects directly. It does not run upstream build scripts.

```sh
npm ci --ignore-scripts --no-audit --no-fund
git init -q .oz-snapshot
git -C .oz-snapshot fetch --depth=1 https://github.com/OpenZeppelin/openzeppelin-contracts.git b7be722c5d5f006966283276e445f049a172973e
npm run host
HOST_ENGINE=anvil npm run host
```

The last command requires Anvil 1.7.1 on the path or `ANVIL` pointing to the binary. It starts a disposable loopback-only node. The 15 cases run on both EthereumJS and Anvil using solc-js 0.8.39, optimizer 200 and Osaka. The other fixtures in this repository continue to use solc-js 0.8.30 and Cancun.

This is a teaching fixture. Epoch closing and settlement are unrestricted, the test asset can be minted freely, and the queue is capped at three epochs. The fixture does not model real pricing, external token behavior or a deployed vault. The two execution engines exercise the same implementation. No independent reproduction, endorsement or adoption by OpenZeppelin is claimed. The pinned source retains its [MIT license](https://github.com/OpenZeppelin/openzeppelin-contracts/blob/b7be722c5d5f006966283276e445f049a172973e/LICENSE).
