// SPDX-License-Identifier: CC0-1.0
import assert from 'node:assert/strict'
import { getter, method, waiting } from './evm.mjs'

// Both holders get the same fraction of their pending inputs in a single call.
// One claims between allocations. No special receipt format is needed.
export async function checkRounds(dep, { v, asset, share, C, D }) {
  const output = dep ? share : asset
  const position = async (who) => [
    await v.read(waiting(dep), [9, who]),
    await v.read(getter(dep), [9, who]),
    await output.read('balanceOf', [who]),
  ]
  const state = async (c, d) => {
    assert.deepEqual(await position(C), c)
    assert.deepEqual(await position(D), d)
  }
  const take = (who, n) => v.send(method(dep), [9, n, who, who], who)
  for (const [who, n] of [[C, 60], [D, 120]]) {
    await v.send('seed', [dep, 9, who, 0, n, 1, 1])
  }
  await v.send('releasePair', [dep, 9, [C, D], 2])
  await state([30n, 30n, 0n], [60n, 60n, 0n])
  assert.equal((await take(C, 30)).value, 30n)
  await state([30n, 0n, 30n], [60n, 60n, 0n])

  await v.send('releasePair', [dep, 9, [C, D], 1])
  await state([0n, 30n, 30n], [0n, 120n, 0n])
  const over = await v.call(method(dep), [9, 60, C, C], C)
  assert.equal(over.ok, false)
  assert.deepEqual(over.logs, [])
  await state([0n, 30n, 30n], [0n, 120n, 0n])
  assert.equal((await take(D, 120)).value, 120n)
  await state([0n, 30n, 30n], [0n, 0n, 120n])
  assert.equal((await take(C, 30)).value, 30n)
  await state([0n, 0n, 60n], [0n, 0n, 120n])
}
