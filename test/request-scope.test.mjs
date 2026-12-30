// SPDX-License-Identifier: CC0-1.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { world, C, D, R, O, method } from '../lib/evm.mjs'
import { checkRounds } from '../lib/rounds.mjs'
import { abi, directions } from '../lib/claims.mjs'

for (const dep of [true, false]) {
  const name = method(dep)
  const additional = directions[dep ? 'deposit' : 'redeem'].extension
  test(name + ' / same discovery, different partial policies, full non-head claim', async () => {
    for (const kind of ['BalanceVault', 'CursorVault']) {
      const w = await world(kind)
      assert.equal(await w.supports(additional), true)
      await w.seed(dep, 7, 40, C, 0, 1, 1)
      await w.seed(dep, 9, 40, C, 0, 3, 2)
      await w.seed(dep, 9, 40, D, 0, 3, 2)
      await w.seed(!dep, 9, 40, C)
      await w.v.send('setOperator', [O, true], C)
      const out = dep ? w.share : w.asset
      const state = async () => [
        await w.available(dep, 7, C), await w.available(dep, 9, C),
        await w.available(dep, 9, D), await w.available(!dep, 9, C),
        await out.read('balanceOf', [R]),
      ]
      const r = await w.claim(dep, 9, 30, R, C, O)
      if (kind === 'CursorVault') {
        assert.equal(r.ok, false)
        assert.deepEqual(r.logs, [])
        assert.deepEqual(await state(), [40n,40n,40n,40n,0n])
      } else {
        assert.equal(r.value, 45n)
        assert.deepEqual(await state(), [40n,10n,40n,40n,45n])
      }
      const n = kind === 'CursorVault' ? 40n : 10n
      const full = await w.claim(dep, 9, n, R, C, O)
      assert.equal(full.value, n * 3n / 2n)
      const events = full.logs.filter(l => l.address === w.v.at)
        .map(l => abi.parseLog(l)).filter(l => l?.name === (dep ? 'Deposit' : 'Withdraw'))
      assert.equal(events.length, 1)
      assert.deepEqual([...events[0].args], dep ? [C,R,n,full.value] : [O,R,C,full.value,n])
      assert.deepEqual(await state(), [40n,0n,40n,40n,60n])
    }
  })

  for (const kind of ['BalanceVault', 'CursorVault']) {
    test(name + ' / ' + kind + ' / full claim between two pro-rata allocations', async () => {
      await checkRounds(dep, { ...(await world(kind)), C, D })
    })
  }

  for (const first of ['scoped', 'ordinary']) {
    test(name + ' / same ready amount after ' + first + ' settlement and new fulfillment', async () => {
      const {v, asset} = await world('UnitVault')
      await asset.send('faucet',[60],C)
      await asset.send('approve',[v.at,60],C)
      if (!dep) {
        const {value: funding} = await v.send('requestDeposit',[60,C,C],C)
        await v.send('release',[true,funding,C,60])
        await v.send('claimDeposit',[funding,60,C,C],C)
      }
      const {value: id} = await v.send(dep ? 'requestDeposit' : 'requestRedeem',[60,C,C],C)
      const claimable = dep ? 'claimableDepositRequest' : 'claimableRedeemRequest'
      const pending = dep ? 'pendingDepositRequest' : 'pendingRedeemRequest'
      const output = dep ? v : asset
      const snapshot = async () => [
        await v.read(claimable,[id,C]), await v.read(pending,[id,C]), await output.read('balanceOf',[R]),
      ]
      const args = [id,30,R,C]
      const credit = () => v.send('release',[dep,id,C,30])
      await credit()
      assert.deepEqual(await snapshot(),[30n,30n,0n])
      const prior = first === 'scoped'
        ? await v.send(name,args,C)
        : await v.send(dep ? 'deposit(uint256,address,address)' : 'redeem',[30,R,C],C)
      assert.deepEqual(await snapshot(),[0n,30n,30n])
      const unfilled = await v.call(name,args,C)
      assert.equal(unfilled.ok,false)
      assert.deepEqual(unfilled.logs,[])
      assert.deepEqual(await snapshot(),[0n,30n,30n])
      await credit()
      assert.deepEqual(await snapshot(),[30n,0n,30n])
      const later = await v.send(name,args,C)
      assert.equal(later.data,unfilled.data)
      assert.equal(later.data === prior.data,first === 'scoped')
      assert.deepEqual(await snapshot(),[0n,0n,60n])
    })
  }
}
