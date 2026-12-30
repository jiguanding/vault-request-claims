import test from 'node:test'
import assert from 'node:assert/strict'
import { world, C, R, method } from '../lib/evm.mjs'
import { pairCases, checkPair } from '../lib/batch.mjs'

for (const dep of [true, false]) {
  for (const kind of ['BalanceVault', 'CursorVault']) {
    test(`${kind} / ${method(dep)} / 30 from 10 fails, 10 succeeds`, async () => {
      const w = await world(kind)
      await w.seed(dep, 7, 100)
      await w.seed(dep, 9, 10)
      const view = async () => [
        await w.available(dep, 7),
        await w.available(dep, 9),
        await (dep ? w.share : w.asset).read('balanceOf', [R]),
      ]
      const failed = await w.claim(dep, 9, 30)
      assert.equal(failed.ok, false)
      assert.deepEqual(failed.logs, [])
      assert.deepEqual(await view(), [100n, 10n, 0n])
      assert.equal((await w.claim(dep, 9, 10)).value, 10n)
      assert.deepEqual(await view(), [100n, 0n, 10n])
    })
  }
  test(`${method(dep)} / ordinary path can cover the entire 30 from the head`, async () => {
    const w = await world()
    await w.seed(dep, 7, 100)
    await w.seed(dep, 9, 10)
    assert.equal(await w.v.read('head', [dep, C]), 7n)
    const r = await w.v.send(dep ? 'deposit' : 'redeem', [30, R, C])
    assert.equal(r.value, 30n)
    assert.equal(await w.available(dep, 7), 70n)
    assert.equal(await w.available(dep, 9), 10n)
  })
}

for (const row of pairCases) {
  test(row.name, async () => {
    const w = await world(row.a)
    const v = await w.deploy(row.b, [3])
    const asset = w.attach('TestToken', await v.read('asset'))
    const share = w.attach('TestToken', await v.read('share'))
    await checkPair(row, { ...w, R }, { v, asset, share, R }, w.controller)
  })
}
