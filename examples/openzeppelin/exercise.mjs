import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { Hardfork } from '@ethereumjs/common'
import { ZeroAddress } from 'ethers'
import * as local from '../../lib/evm.mjs'
import { startAnvil } from '../../lib/anvil.mjs'
import { encodeSelected } from '../../lib/claims.mjs'
import { build, pin } from './build.mjs'

const compiled = build()
const engine = process.env.HOST_ENGINE ?? 'ethereumjs'
assert.ok(['ethereumjs', 'anvil'].includes(engine))
const node = engine === 'anvil' ? await startAnvil('osaka') : null
if (node) after(node.close)
const [C, R, O, F, D] = node?.accounts ?? [local.C, local.R, local.O, local.F, local.D]
const deposit = 'deposit(uint256,address,address)'
const flows = [
  { side: 'deposit', open: 'requestDeposit', take: 'claimDeposit', ordinary: deposit,
    inverse: 'mint(uint256,address,address)', ready: 'claimableDepositRequest', wait: 'pendingDepositRequest',
    max: 'maxDeposit', event: 'Deposit' },
  { side: 'redeem', open: 'requestRedeem', take: 'claimRedeem', ordinary: 'redeem',
    inverse: 'withdraw', ready: 'claimableRedeemRequest', wait: 'pendingRedeemRequest',
    max: 'maxRedeem', event: 'Withdraw' },
]

function events(v, tx, name) {
  return tx.logs.filter((l) => l.address.toLowerCase() === v.at.toLowerCase())
    .map((l) => v.iface.parseLog(l)).filter((l) => l?.name === name).map((l) => [...l.args])
}

async function start(escrow, whole) {
  const { deploy, attach } = node ? {
    deploy: (name, args) => node.deploy(compiled[name], args),
    attach: (name, at) => node.bind(compiled[name], at),
  } : await local.sandbox(compiled, Hardfork.Osaka)
  const v = await deploy('ThreeEpochs', [escrow, whole])
  const asset = attach('LocalAsset', await v.read('asset'))
  assert.equal((await v.read('share')).toLowerCase(), v.at.toLowerCase())
  await asset.send('issue', [480], F)
  await asset.send('approve', [v.at, 480], F)
  assert.equal((await v.send('requestDeposit', [240, F, F], F)).value, 1n)
  await v.send('closeEpoch', [], F)
  await v.send('release', [1], F)
  assert.equal((await v.send(deposit, [240, F, F], F)).value, 240n)
  assert.equal(await v.read('balanceOf', [F]), 240n)
  assert.equal(await v.read('totalAssets'), 240n)
  await v.send('setOperator', [O, true], C)
  return { v, asset }
}

async function setup(f, escrow, whole) {
  const { v, asset } = await start(escrow, whole)
  const open = async (n, c, epoch) => assert.equal((await v.send(f.open, [n, c, F], F)).value, epoch)
  await open(100, C, 2n)
  await v.send('closeEpoch', [], F)
  await open(4, C, 3n)
  await open(6, C, 3n)
  await open(10, D, 3n)
  await v.send('closeEpoch', [], F)
  const get = (id, who = C) => v.read(f.ready, [id, who])
  const limit = (who = C) => v.read(f.max, [who])
  const balances = async () => [await get(2), await get(3), await get(3, D), await limit()]
  const output = f.side === 'deposit' ? v : asset
  const paid = () => output.read('balanceOf', [R])
  const state = async () => [
    ...await balances(), await paid(), await v.read(f.wait, [2, C]), await v.read(f.wait, [3, C]),
    await v.read('totalSupply'), await v.read('totalAssets'), await v.read('balanceOf', [v.at]),
    await v.read('totalPendingDepositAssets'), await v.read('totalPendingRedeemShares'),
    await v.read('balanceOf', [F]), await asset.read('balanceOf', [F]), await asset.read('balanceOf', [v.at]),
  ]
  async function reject(fn, args, who, expected) {
    const before = await state()
    const r = await v.call(fn, args, who)
    assert.equal(r.ok, false)
    if (expected) assert.equal(v.iface.parseError(r.result).name, expected)
    assert.deepEqual(r.logs, [])
    assert.deepEqual(await state(), before)
  }
  const take = async (id, n, who = O, controller = C) => {
    const before = await paid()
    const assets = await v.read('totalAssets')
    const supply = await v.read('totalSupply')
    const expected = await encodeSelected(f.side, BigInt(id), BigInt(n), R, controller,
      (x) => v.read('supportsInterface', [x], R, 30000n))
    const tx = await v.send(f.take, [id, n, R, controller], who)
    assert.equal(tx.data, expected)
    assert.equal(tx.value, BigInt(n))
    assert.equal((await paid()) - before, tx.value)
    assert.equal(await v.read('totalAssets'), assets)
    const dep = f.side === 'deposit'
    assert.equal(await v.read('totalSupply'), supply + (dep && !escrow ? tx.value : 0n))
    assert.deepEqual(events(v, tx, f.event),
      [dep ? [controller, R, tx.value, tx.value] : [who, R, controller, tx.value, tx.value]])
    assert.deepEqual(events(v, tx, 'Transfer'),
      dep ? [[escrow ? v.at : ZeroAddress, R, tx.value]] : [])
    assert.deepEqual(events(asset, tx, 'Transfer'), dep ? [] : [[v.at, R, tx.value]])
  }
  return { v, get, balances, paid, take, limit, reject }
}

test('pinned host, deployable runtime size and asynchronous preview behavior', async () => {
  assert.ok(compiled.ThreeEpochs.size > 0 && compiled.ThreeEpochs.size <= 24576)
  const { v } = await start(false, false)
  for (const name of ['previewDeposit', 'previewMint', 'previewWithdraw', 'previewRedeem'])
    assert.equal((await v.call(name, [1])).ok, false)
  console.log(node?.clientVersion ?? 'EthereumJS', 'OpenZeppelin', pin, 'runtime bytes', compiled.ThreeEpochs.size)
})

for (const escrow of [false, true]) {
  for (const f of flows) {
    const label = f.side + (escrow ? ' / escrow' : ' / direct')
    for (const whole of [false, true]) {
      test(label + (whole ? ' / full' : ' / partial') + ' / selected claim can precede a pending head', async () => {
        const { v, get, take, limit, reject, balances } = await setup(f, escrow, whole)
        await reject(f.take, [3, 10, R, C], O, 'Unavailable')
        await v.send('release', [3], F)
        assert.deepEqual(await balances(), [0n, 10n, 10n, 0n])
        assert.equal(await limit(D), 10n)
        await reject(f.ordinary, [10, R, C], O)
        await reject(f.take, [3, 10, R, C], F, 'ERC7540InvalidOperator')
        await reject(f.take, [3, 10, R, D], O, 'ERC7540InvalidOperator')
        await v.send('setOperator', [O, false], C)
        await reject(f.take, [3, 10, R, C], O, 'ERC7540InvalidOperator')
        await v.send('setOperator', [O, true], C)
        await reject(f.take, [3, 0, R, C], C, 'InvalidClaim')
        await reject(f.take, [0, 10, R, C], O, 'InvalidClaim')
        await reject(f.take, [3, 10, ZeroAddress, C], O, 'InvalidClaim')
        if (whole) {
          await reject(f.take, [3, 4, R, C], O, 'Unavailable')
          await take(3, 10)
        } else {
          await take(3, 4)
          assert.equal(await get(3), 6n)
          await take(3, 6, C)
        }
        await reject(f.take, [3, 10, R, C], O, 'Unavailable')
        assert.equal(await v.read(f.wait, [2, C]), 100n)
        assert.deepEqual(await balances(), [0n, 0n, 10n, 0n])
        await v.send('release', [2], F)
        assert.deepEqual(await balances(), [100n, 0n, 10n, 100n])
        await v.send(f.ordinary, [100, R, C], O)
        assert.deepEqual(await balances(), [0n, 0n, 10n, 0n])
        await take(3, 10, D, D)
        assert.equal(await get(3, D), 0n)
      })
    }

    test(label + ' / ordinary input, exact output and ID selection share a balance', async () => {
      const { v, balances, paid, take, reject } = await setup(f, escrow, false)
      await v.send('release', [2], F)
      await v.send('release', [3], F)
      assert.deepEqual(await balances(), [100n, 10n, 10n, 110n])
      await reject(f.take, [3, 30, R, C], O, 'Unavailable')
      await v.send(f.ordinary, [30, R, C], O)
      assert.deepEqual(await balances(), [70n, 10n, 10n, 80n])
      await v.send(f.inverse, [75, R, C], O)
      assert.deepEqual(await balances(), [0n, 5n, 10n, 5n])
      await reject(f.take, [3, 10, R, C], O, 'Unavailable')
      await take(3, 5)
      await reject(f.inverse, [1, R, C], O)
      assert.equal(await paid(), 110n)
      await take(3, 10, D, D)
      assert.deepEqual(await balances(), [0n, 0n, 0n, 0n])
      assert.equal(await paid(), 120n)
      assert.equal(await v.read('totalPendingDepositAssets'), 0n)
      assert.equal(await v.read('totalPendingRedeemShares'), 0n)
      assert.equal(await v.read('balanceOf', [v.at]), 0n)
      const final = f.side === 'deposit' ? 360n : 120n
      assert.equal(await v.read('totalSupply'), final)
      assert.equal(await v.read('totalAssets'), final)
    })
  }

  test((escrow ? 'escrow' : 'direct') + ' / the same ID in both directions keeps separate inputs', async () => {
    const { v } = await start(escrow, false)
    await v.send('requestDeposit', [15, C, F], F)
    await v.send('requestRedeem', [24, C, F], F)
    assert.equal(await v.read('totalSupply'), escrow ? 240n : 216n)
    await v.send('closeEpoch', [], F)
    await v.send('release', [2], F)
    assert.equal(await v.read('totalSupply'), escrow ? 231n : 216n)
    assert.equal(await v.read('totalAssets'), 231n)
    await v.send('claimDeposit', [2, 15, R, C], O)
    assert.equal(await v.read('claimableRedeemRequest', [2, C]), 24n)
    assert.equal(await v.read('claimableDepositRequest', [2, C]), 0n)
    await v.send('claimRedeem', [2, 24, R, C], O)
    assert.equal(await v.read('totalSupply'), 231n)
    assert.equal(await v.read('totalAssets'), 231n)
    assert.equal(await v.read('balanceOf', [v.at]), 0n)
  })
}
