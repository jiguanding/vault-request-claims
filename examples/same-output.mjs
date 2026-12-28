import assert from 'node:assert/strict'
import { world, R } from '../lib/evm.mjs'
import { readPairs, abi } from '../lib/claims.mjs'

const rows = []
for (const route of ['default', 'checked default', 'selected']) {
  const w = await world()
  const c = w.controller.at
  for (const id of [7, 9]) await w.seed(true, id, 40, c)
  const r =
    route === 'default'
      ? await w.controller.call('defaultDeposit', [w.v.at, 30, R])
      : route === 'checked default'
        ? await w.controller.call('checkedDefault', [w.v.at, 9, 30, R])
        : await w.controller.call('guarded', [w.v.at, true, 9, 30, R, 30])
  const base = r.logs.find((l) => l.topics[0] === abi.getEvent('Deposit').topicHash)
  rows.push({
    route,
    outcome: r.ok ? 'paid' : 'revert',
    shares: await w.share.read('balanceOf', [R]),
    id7: await w.available(true, 7, c),
    id9: await w.available(true, 9, c),
    tag: readPairs(r.logs, w.v.at)[0]?.requestId,
    base,
  })
}
assert.deepEqual(
  rows.map((x) => [x.shares, x.id7, x.id9, x.tag]),
  [
    [30n, 10n, 40n, undefined],
    [0n, 40n, 40n, undefined],
    [30n, 40n, 10n, 9n],
  ],
)
assert.deepEqual(rows[0].base, rows[2].base)
console.table(rows.map(({ base, ...row }) => row))
console.log('Both successful calls emitted the same Deposit. Only the last debited ID 9.')
