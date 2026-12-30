import assert from 'node:assert/strict'
import { getAddress } from 'ethers'
import { artifacts } from './build.mjs'
import { abi, decodeStrict } from './claims.mjs'
import { getter, waiting } from './evm.mjs'

// One fresh pair of contracts per case, even when the implementations match.
const kinds = ['BalanceVault', 'CursorVault']
export const pairCases = []
for (const dep of [true, false])
  for (const a of kinds)
    for (const b of kinds)
      for (const mode of ['propagate', 'catch', 'both eligible']) {
        const name = [dep ? 'deposit' : 'redeem', a, b, mode].join(' / ')
        pairCases.push({ name, dep, a, b, mode })
      }

async function inspect({ v, asset, share, R }, kind, dep, c) {
  const read = (fn, id) => v.read(fn, [id, c])
  const token = async (t) => [
    await t.read('balanceOf', [R]),
    await t.read('balanceOf', [v.at]),
    await t.read('totalSupply'),
  ]
  if (kind === 'BalanceVault') assert.equal(await v.read('head', [dep, c]), 7n)
  return {
    ready: [await read(getter(dep), 7), await read(getter(dep), 9)],
    pending: [await read(waiting(dep), 7), await read(waiting(dep), 9)],
    assets: await token(asset),
    shares: await token(share),
  }
}

function expected(dep, seven, nine, spend7, spend9) {
  const total = seven + nine
  const paid = spend7 + spend9
  const left = total - paid
  return {
    ready: [seven - spend7, nine - spend9],
    pending: [0n, 0n],
    assets: dep ? [0n, total, total] : [paid, left, total],
    shares: dep ? [paid, 0n, paid] : [0n, left, left],
  }
}

function checkLogs({ v, asset, share, R }, dep, c, amount, logs) {
  const from = (at) => logs.filter((l) => getAddress(l.address) === at)
  if (!amount) {
    for (const x of [v, asset, share]) assert.deepEqual(from(x.at), [])
    return
  }
  const topic = abi.getEvent(dep ? 'Deposit' : 'Withdraw').topicHash
  const events = from(v.at).filter((l) => l.topics[0] === topic)
  assert.equal(events.length, 1)
  assert.deepEqual(
    [...decodeStrict(events[0]).args],
    dep ? [c, R, amount, amount] : [c, R, c, amount, amount],
  )
}

export async function checkPair(row, A, B, controller) {
  const { dep, mode } = row
  const c = controller.at
  assert.equal(A.R, B.R)
  for (const k of ['v', 'asset', 'share']) assert.notEqual(A[k].at, B[k].at)
  const seed = (x, id, q) => x.v.send('seed', [dep, id, c, q, 0, 1, 1])
  await seed(A, 7, 30)
  await seed(B, 7, 100)
  await seed(B, 9, 10)
  const verify = async (paidA, paidB) => {
    assert.deepEqual(await inspect(A, row.a, dep, c), expected(dep, 30n, 0n, paidA, 0n))
    assert.deepEqual(await inspect(B, row.b, dep, c), expected(dep, 100n, 10n, 0n, paidB))
  }
  await verify(0n, 0n)
  const both = mode === 'both eligible'
  const r = await controller.call('pair', [A.v.at, B.v.at, A.R, dep, both ? 10 : 30, mode === 'catch'])
  if (mode === 'propagate') {
    assert.equal(r.ok, false)
    assert.deepEqual(r.logs, [])
    // EthereumJS exposes the revert bytes. Mined receipts expose only the status.
    if (r.result !== undefined) {
      const error = artifacts().Controller.iface.parseError(r.result)
      assert.equal(error.name, 'SecondFailed')
      const expectedError =
        row.b === 'BalanceVault'
          ? artifacts().BalanceVault.iface.getError('InsufficientClaimable').selector
          : '0x'
      assert.equal(error.args[0], expectedError)
    }
    await verify(0n, 0n)
    return
  }
  assert.equal(r.ok, true)
  const paidB = both ? 10n : 0n
  // For Anvil the tuple comes from eth_call. State and logs come from the mined transaction.
  const values = artifacts().Controller.iface.decodeFunctionResult('pair', r.result)
  assert.deepEqual([...values], [both, 30n, paidB])
  await verify(30n, paidB)
  checkLogs(A, dep, c, 30n, r.logs)
  checkLogs(B, dep, c, paidB, r.logs)
}
