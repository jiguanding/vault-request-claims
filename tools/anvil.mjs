import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { getAddress } from 'ethers'
import assert from 'node:assert/strict'
import { artifacts, compilerVersion } from '../lib/build.mjs'
import { cases, runCase } from '../lib/vectors.mjs'
import { readPairs } from '../lib/claims.mjs'
import { pairCases, checkPair } from '../lib/batch.mjs'
import { checkLimit, checkEnvelope } from '../lib/wallet.mjs'
import { checkRounds } from '../lib/rounds.mjs'
import { lifecycle } from '../lib/lifecycle.mjs'

// Start a disposable local node, use only its unlocked development accounts, and discard startup output.
// There is no option for a remote endpoint or a fork.
const proc = spawn(
  process.env.ANVIL || 'anvil',
  [
    '--host',
    '127.0.0.1',
    '--port',
    '0',
    '--accounts',
    '4',
    '--chain-id',
    '31337',
    '--hardfork',
    'cancun',
    '--color',
    'never',
  ],
  {
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
  },
)
const stop = () => {
  if (proc.exitCode == null && !proc.killed) proc.kill()
}
process.on('exit', stop)
try {
  const endpoint = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('local node startup timeout')), 15000)
    const finish = (err) => {
      clearTimeout(timer)
      reject(err)
    }
    proc.once('error', finish)
    proc.once('exit', (code) => finish(Error('local node exited ' + code)))
    proc.stdout.on('data', (b) => {
      const match = b.toString().match(/Listening on 127\.0\.0\.1:(\d+)/)
      if (match) {
        clearTimeout(timer)
        resolve('http://127.0.0.1:' + match[1])
      }
    })
  })
  let serial = 0
  async function rpc(method, params = []) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++serial, method, params }),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    if (!res.ok) throw Error('local HTTP ' + res.status)
    const body = await res.json()
    if (body.error) throw Error(method + ' ' + body.error.message)
    return body.result
  }
  assert.equal(await rpc('eth_chainId'), '0x7a69')
  const [C, R, O, F] = (await rpc('eth_accounts')).map(getAddress)
  console.log(await rpc('web3_clientVersion'), 'Cancun / solc', compilerVersion)
  async function tx(call) {
    const hash = await rpc('eth_sendTransaction', [call])
    let rc
    for (let i = 0; i < 100 && !rc; i++) {
      rc = await rpc('eth_getTransactionReceipt', [hash])
      if (!rc) await new Promise((resolve) => setTimeout(resolve, 15))
    }
    if (!rc || rc.transactionHash !== hash) throw Error('missing local receipt')
    return rc
  }
  function bind(a, at) {
    const { iface } = a
    async function call(fn, args = [], from = C) {
      const f = iface.getFunction(fn)
      const view = ['view', 'pure'].includes(f.stateMutability)
      const msg = { from, to: at, data: iface.encodeFunctionData(f, args), gas: '0xb71b00' }
      let raw
      try {
        raw = await rpc('eth_call', [msg, 'latest'])
      } catch (e) {
        if (!/revert/i.test(e.message)) throw e
      }
      const receipt = view ? null : await tx(msg)
      const ok = view ? raw !== undefined : receipt.status === '0x1'
      assert.equal(ok, raw !== undefined)
      const value = ok && f.outputs.length ? iface.decodeFunctionResult(f, raw)[0] : undefined
      return {
        ok,
        value,
        result: raw,
        logs: receipt?.logs ?? [],
        gas: receipt ? Number(BigInt(receipt.gasUsed)) : null,
      }
    }
    async function send(...args) {
      const r = await call(...args)
      assert.ok(r.ok, args[0])
      return r
    }
    async function read(...args) {
      return (await send(...args)).value
    }
    return { call, send, read, at: getAddress(at) }
  }
  async function deploy(a, args = [], from = F) {
    const data = a.code + a.iface.encodeDeploy(args).slice(2)
    const rc = await tx({ from, data, gas: '0xb71b00' })
    assert.equal(rc.status, '0x1')
    return bind(a, rc.contractAddress)
  }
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
  if (proc.pid && proc.exitCode == null && proc.signalCode == null) {
    const ended = once(proc, 'exit')
    stop()
    await ended
  }
}
