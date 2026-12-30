import assert from 'node:assert/strict'
import { getAddress } from 'ethers'
import { artifacts } from './build.mjs'
import { getter, method } from './evm.mjs'
import { abi, decodeStrict } from './claims.mjs'

// UnitVault aggregates ready balances on its ordinary path. This is fixture-specific.
export async function checkLimit(dep, { v, asset, C, R }) {
  await asset.send('faucet', [110], C)
  await asset.send('approve', [v.at, 110], C)
  if (!dep) {
    const { value: funding } = await v.send('requestDeposit', [110, C, C], C)
    await v.send('release', [true, funding, C, 110])
    await v.send('claimDeposit', [funding, 110, C, C], C)
  }
  const ready = async (amount) => {
    const { value: id } = await v.send(dep ? 'requestDeposit' : 'requestRedeem', [amount, C, C], C)
    await v.send('release', [dep, id, C, amount])
    return id
  }
  const head = await ready(100)
  const chosen = await ready(10)
  const snapshot = async () => [
    await v.read(dep ? 'maxDeposit' : 'maxRedeem', [C]),
    await v.read(getter(dep), [head, C]),
    await v.read(getter(dep), [chosen, C]),
    await (dep ? v : asset).read('balanceOf', [R]),
  ]
  assert.deepEqual(await snapshot(), [110n, 100n, 10n, 0n])
  const r = await v.call(method(dep), [chosen, 30, R, C], C)
  assert.equal(r.ok, false)
  if (r.result !== undefined)
    assert.equal(artifacts().UnitVault.iface.parseError(r.result).name, 'InsufficientClaimable')
  assert.deepEqual(r.logs, [])
  assert.deepEqual(await snapshot(), [110n, 100n, 10n, 0n])
  // The ordinary path can pay 30 from the same state without touching the chosen ID.
  const normal = dep ? 'deposit(uint256,address,address)' : 'redeem'
  assert.equal((await v.send(normal, [30, R, C], C)).value, 30n)
  assert.deepEqual(await snapshot(), [80n, 70n, 10n, 30n])
  assert.equal((await v.send(method(dep), [chosen, 10, R, C], C)).value, 10n)
  assert.deepEqual(await snapshot(), [70n, 70n, 0n, 40n])
}

// An identical inner return is compatible with two different final states.
export async function checkEnvelope(dep, A, B, envelope, owner) {
  const child = await envelope.read('child')
  const seed = (x, id, n) => x.v.send('seed', [dep, id, child, n, 0, 1, 1])
  await seed(A, 7, 30)
  await seed(B, 7, 100)
  await seed(B, 9, 10)
  const { R } = A
  const snapshot = async () => [
    await A.v.read(getter(dep), [7, child]),
    await B.v.read(getter(dep), [7, child]),
    await B.v.read(getter(dep), [9, child]),
    await (dep ? A.share : A.asset).read('balanceOf', [R]),
    await (dep ? B.share : B.asset).read('balanceOf', [R]),
  ]
  const initial = [30n, 100n, 10n, 0n, 0n]
  const inner = [false, 30n, 0n]
  const { iface } = artifacts().BatchEnvelope
  const args = [A.v.at, B.v.at, R, dep]
  assert.deepEqual(await snapshot(), initial)
  const undone = await envelope.call('run', [...args, true], owner)
  assert.equal(undone.ok, false)
  assert.deepEqual(undone.logs, [])
  if (undone.result !== undefined) {
    const e = iface.parseError(undone.result)
    assert.equal(e.name, 'RevertedAfterReturn')
    assert.deepEqual([...e.args], inner)
  }
  assert.deepEqual(await snapshot(), initial)
  const kept = await envelope.send('run', [...args, false], owner)
  assert.deepEqual([...iface.decodeFunctionResult('run', kept.result)], inner)
  assert.deepEqual(await snapshot(), [0n, 100n, 10n, 30n, 0n])
  const topic = abi.getEvent(dep ? 'Deposit' : 'Withdraw').topicHash
  const events = kept.logs.filter((l) => l.topics[0] === topic)
  assert.deepEqual(events.map((l) => getAddress(l.address)), [A.v.at])
  assert.deepEqual(
    [...decodeStrict(events[0]).args],
    dep ? [child, R, 30n, 30n] : [child, R, child, 30n, 30n],
  )
}
