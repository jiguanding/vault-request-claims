import { readFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import { compile } from '../lib/build.mjs'
import { world, C, R, O } from '../lib/evm.mjs'
import { readPairs } from '../lib/claims.mjs'

// Intentional mistakes in the local toy fixture only. No on-disk source is changed.
const host = 'test/fixtures/Vaults.sol',
  core = 'src/ClaimById.sol'
function variant(path, before, after) {
  const original = readFileSync(new URL('../' + path, import.meta.url), 'utf8')
  assert.ok(original.includes(before))
  return compile({ [path]: original.replaceAll(before, after) })
}
async function sample(build, byOperator = false, kind = 'BalanceVault') {
  const w = await world(kind, 3, build)
  for (const id of [7, 9]) await w.seed(true, id, 40)
  if (byOperator) await w.v.send('setOperator', [O, true])
  const r = await w.claim(true, 9, 30, R, C, byOperator ? O : C)
  assert.equal(r.value, 30n)
  return {
    id7: await w.available(true, 7),
    id9: await w.available(true, 9),
    logs: r.logs,
    pairs: readPairs(r.logs, w.v.at),
  }
}

const good = await sample()
assert.deepEqual([good.id7, good.id9], [40n, 10n])
const defaulted = await sample(
  variant(host, 'ready[dep][id][c] -= n;', 'ready[dep][head[dep][c]][c] -= n;'),
)
assert.deepEqual(defaulted.logs, good.logs)
assert.deepEqual([defaulted.id7, defaulted.id9], [10n, 40n])
console.log('Wrong key detected only by balance checks. All logs, including the ID, match.')

const untagged = await sample(undefined, false, 'PlainBalanceVault')
assert.deepEqual([untagged.id7, untagged.id9], [40n, 10n])
assert.equal(untagged.pairs.length, 0)
console.log('Selection succeeds without a marker. The receipt alone leaves the ID unspecified.')

const mislabeled = await sample(
  variant(
    core,
    'emit Deposit(controller, receiver, assets, shares);',
    'emit Deposit(msg.sender, receiver, assets, shares);',
  ),
  true,
)
assert.deepEqual([mislabeled.id7, mislabeled.id9], [40n, 10n])
assert.equal(mislabeled.pairs[0].controller, O)
assert.notEqual(mislabeled.pairs[0].controller, C)
console.log('Wrong controller detected by field checks on a delegated deposit.')
