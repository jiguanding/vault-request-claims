import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { method, getter, waiting, C, R, O, world } from './evm.mjs'
import { readPairs, abi, decodeStrict } from './claims.mjs'

export const cases = JSON.parse(readFileSync(new URL('../vectors/cases.json', import.meta.url), 'utf8'))
export const model = { balance: 'BalanceVault', cursor: 'CursorVault' }

export async function runCase(
  row,
  make = async (type) => ({ ...(await world(type)), C, R, O }),
  { marker = false } = {},
) {
  const { v, asset, share, C: c, R: r, O: o } = await make(model[row.model])
  const dep = row.side === 'deposit'
  const key = BigInt(row.id)
  const chosen = BigInt(row.select ?? row.id)
  const n = BigInt(row.amount)
  const caller = row.actor ? o : c
  await v.send('seed', [dep, 7, c, 40, 0, 1, 1])
  await v.send('seed', [dep, key, c, row.ready, row.pending ?? 0, ...(row.price ?? [1, 1])])
  if (row.release) await v.send('release', [dep, key, c, row.release])
  if (row.actor) await v.send('setOperator', [o, true], c)
  if (row.actor === 'revoked') await v.send('setOperator', [o, false], c)

  const receipt = await v.call(method(dep), [chosen, n, r, c], caller)
  assert.equal(receipt.ok, row.output !== null, row.key)
  assert.equal(await v.read(getter(dep), [key, c]), BigInt(row.left), row.key)
  assert.equal(await v.read(getter(dep), [7, c]), 40n, row.key)
  assert.equal(
    await v.read(waiting(dep), [key, c]),
    BigInt(row.pending ?? 0) - BigInt(row.release ?? 0),
    row.key,
  )
  const paid = BigInt(row.output ?? 0)
  assert.equal(await (dep ? share : asset).read('balanceOf', [r]), paid, row.key)
  if (!receipt.ok) assert.deepEqual(receipt.logs, [], row.key)
  else {
    assert.equal(receipt.value, paid, row.key)
    // A single isolated call. Locate the vault's settlement even with native logs after it.
    const topic = abi.getEvent(dep ? 'Deposit' : 'Withdraw').topicHash
    const events = receipt.logs.filter(
      (log) => log.address.toLowerCase() === v.at.toLowerCase() && log.topics[0]?.toLowerCase() === topic,
    )
    assert.equal(events.length, 1, row.key)
    assert.deepEqual(
      [...decodeStrict(events[0]).args],
      dep ? [c, r, n, paid] : [caller, r, c, paid, n],
      row.key,
    )
    if (marker) {
      const pairs = readPairs(receipt.logs, v.at)
      assert.equal(pairs.length, 1, row.key)
      assert.equal(pairs[0].requestId, chosen, row.key)
      assert.equal(pairs[0].side, row.side, row.key)
    }
  }
  return receipt
}

export async function wire() {
  const out = {}
  for (const key of ['D1', 'R1', 'D3', 'R7']) {
    const r = await runCase(cases.find((x) => x.key === key))
    out[key] = { calldata: r.data, success: r.ok, returnData: r.ok ? r.result : null, logs: r.logs }
  }
  const w = await world()
  for (const key of [7, 9]) await w.seed(true, key, 40, w.controller.at)
  const r = await w.controller.send('twice', [w.v.at, R, 9, 7, 30])
  out.batch = { vault: w.v.at, controller: w.controller.at, logs: r.logs }
  return out
}
