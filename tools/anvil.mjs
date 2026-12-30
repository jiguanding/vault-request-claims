import { startAnvil } from '../lib/anvil.mjs'
import assert from 'node:assert/strict'
import { artifacts, compilerVersion } from '../lib/build.mjs'
import { cases, runCase } from '../lib/vectors.mjs'
import { readPairs } from '../lib/claims.mjs'
import { pairCases, checkPair } from '../lib/batch.mjs'
import { checkLimit, checkEnvelope } from '../lib/wallet.mjs'
import { checkRounds } from '../lib/rounds.mjs'
import { lifecycle } from '../lib/lifecycle.mjs'

const { bind, deploy, accounts, clientVersion, close } = await startAnvil('cancun')
try {
  const [C, R, O, F] = accounts
  console.log(clientVersion, 'Cancun / solc', compilerVersion)
  async function create(type, build = artifacts()) {
    const v = await deploy(build[type], [3])
    const asset = bind(build.TestToken, await v.read('asset'))
    const share = bind(build.TestToken, await v.read('share'))
    return { v, asset, share, C, R, O }
  }
  for (const row of cases) {
    const r = await runCase(row, create, { marker: true })
    console.log(row.key, r.ok ? 'success' : 'revert', 'matched')
  }
  const unit = await deploy(artifacts().UnitVault)
  await lifecycle({
    v: unit,
    asset: bind(artifacts().UnitAsset, await unit.read('asset')),
    C,
    R,
    O,
    D: F,
  })
  console.log('80-unit round trip through both ordinary and scoped claim paths matched')
  const { v } = await create('BalanceVault')
  const controller = await deploy(artifacts().Controller, [], C)
  for (const key of [7, 9]) await v.send('seed', [true, key, controller.at, 40, 0, 1, 1])
  const result = await controller.send('twice', [v.at, R, 9, 7, 30])
  assert.equal(result.value, 60n)
  const pairs = readPairs(result.logs, v.at)
  assert.deepEqual(
    pairs.map((p) => p.requestId),
    [9n, 7n],
  )
  assert.deepEqual(result.logs[1].topics, result.logs[4].topics)
  assert.equal(result.logs[1].data, result.logs[4].data)
  console.log('batch with two identical Deposit logs and IDs 9, 7 matched')

  for (const row of pairCases) {
    await checkPair(row, await create(row.a), await create(row.b), controller)
    console.log(row.name, 'matched')
  }
  console.log(pairCases.length, 'two-vault cases passed')

  for (const dep of [true, false]) {
    const v = await deploy(artifacts().UnitVault)
    const asset = bind(artifacts().UnitAsset, await v.read('asset'))
    await checkLimit(dep, { v, asset, C, R })
    const envelope = await deploy(artifacts().BatchEnvelope)
    await checkEnvelope(dep, await create('BalanceVault'), await create('BalanceVault'), envelope, F)
    console.log(dep ? 'deposit' : 'redeem', 'per-ID limit and parent rollback checks passed')
  }

  for (const dep of [true, false]) {
    for (const kind of ['BalanceVault', 'CursorVault']) {
      await checkRounds(dep, { ...(await create(kind)), D: F })
      console.log(dep ? 'deposit' : 'redeem', kind, 'two-controller allocations matched')
    }
  }

  // Same claim path, with and without the optional receipt marker.
  for (const dep of [true, false]) {
    const gas = []
    for (const kind of ['PlainBalanceVault', 'BalanceVault']) {
      const { v } = await create(kind)
      await v.send('seed', [dep, 9, C, 40, 0, 1, 1])
      const r = await v.send(dep ? 'claimDeposit' : 'claimRedeem', [9, 30, R, C])
      assert.equal(r.value, 30n)
      assert.equal(readPairs(r.logs, v.at).length, gas.length)
      gas.push(r.gas)
    }
    console.log(
      dep ? 'deposit' : 'redeem',
      'gas without and with marker',
      ...gas,
      'delta',
      gas[1] - gas[0],
    )
  }
  console.log(cases.length, 'portable cases passed')
} finally {
  await close()
}
