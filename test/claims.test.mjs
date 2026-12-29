import test from 'node:test'
import assert from 'node:assert/strict'
import { id, Interface, MaxUint256 as MAX, ZeroAddress as ZERO } from 'ethers'
import { artifacts } from '../lib/build.mjs'
import { abi, directions, encodeSelected, readPairs } from '../lib/claims.mjs'
import { world, C, D, R, O, method } from '../lib/evm.mjs'
import { cases, runCase, wire } from '../lib/vectors.mjs'
import { readFileSync } from 'node:fs'
import { lifecycle } from '../lib/lifecycle.mjs'

const kinds = ['BalanceVault', 'CursorVault']
function rejected(r) {
  assert.equal(r.ok, false, 'expected EVM revert')
  assert.deepEqual(r.logs, [])
}
async function balance(t, a) {
  return t.read('balanceOf', [a])
}
async function observe(w, dep, id, who = C) {
  const { v, asset, share } = w
  return [
    await w.available(dep, id, who),
    await w.pending(dep, id, who),
    await balance(asset, R),
    await balance(share, R),
    await balance(asset, v.at),
    await balance(share, v.at),
    await asset.read('totalSupply'),
    await share.read('totalSupply'),
  ]
}

test('ABI, compiler method identifiers and separately derived selectors agree', () => {
  for (const iface of ['IDepositClaimById', 'IRedeemClaimById']) {
    const file = new URL('../abi/' + iface + '.json', import.meta.url)
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), artifacts()[iface].abi)
  }
  for (const { method, extension } of Object.values(directions)) {
    const sig = method + '(uint256,uint256,address,address)'
    assert.equal(id(sig).slice(0, 10), extension)
    assert.equal(abi.getFunction(method).selector, extension)
    for (const impl of [...kinds, 'UnitVault']) assert.equal('0x' + artifacts()[impl].methods[sig], extension)
  }
  assert.equal(
    abi.getEvent('ClaimRequestId').topicHash,
    '0xd53d8fd954b007cf8ff39df19a91960f87c131553d0cb8be9a01d76c6b2bf5e4',
  )
})

for (const kind of kinds) {
  const partial = kind === 'BalanceVault'
  for (const mask of [1, 2, 3])
    test(kind + ' / discovery mask ' + mask, async () => {
      const w = await world(kind, mask)
      for (const i of ['0x01ffc9a7', '0xe3bc4e65', '0x2f0a18c5']) assert.equal(await w.supports(i), true)
      for (const i of ['0xffffffff', '0x00000000', '0xc972a694'])
        assert.equal(await w.supports(i), false)
      for (const [side, d] of Object.entries(directions)) {
        const dep = side === 'deposit'
        const enabled = (mask & (dep ? 1 : 2)) !== 0
        assert.equal(await w.supports(d.base), enabled)
        assert.equal(await w.supports(d.extension), enabled)
        await w.seed(dep, 7, 10)
        const data = encodeSelected(side, 7n, 10n, R, C, w.supports)
        if (!enabled) {
          await assert.rejects(data, /unavailable/)
          rejected(await w.claim(dep, 7, 10))
        } else {
          const encoded = await data
          const r = await w.claim(dep, 7, 10)
          assert.equal(r.data, encoded)
          assert.equal(r.value, 10n)
        }
      }
    })

  for (const dep of [true, false]) {
    const name = kind + ' / ' + method(dep) + ' / '
    test(name + 'non-default ID, independent rate, caller and direction', async () => {
      const w = await world(kind)
      await w.seed(dep, 7, 40)
      await w.seed(dep, 9, 40, C, 20, 3, 2)
      await w.seed(dep, 9, 20, D, 10, 3, 2)
      await w.seed(!dep, 9, 15)
      await w.v.send('setOperator', [O, true])
      const n = partial ? 30n : 40n,
        out = (n * 3n) / 2n
      const preA = await balance(w.asset, w.v.at),
        preS = await balance(w.share, w.v.at)
      const beforeSupply = await w.share.read('totalSupply')
      const r = await w.claim(dep, 9, n, R, C, O)
      assert.equal(r.value, out)
      assert.equal(await w.available(dep, 7), 40n)
      assert.equal(await w.available(dep, 9), 40n - n)
      assert.equal(await w.available(dep, 9, D), 20n)
      assert.equal(await w.available(!dep, 9), 15n)
      assert.equal(await w.pending(dep, 9), 20n)
      assert.equal(await w.pending(dep, 9, D), 10n)
      assert.equal(await balance(w.asset, w.v.at), preA - (dep ? 0n : out))
      assert.equal(await balance(w.share, w.v.at), preS - (dep ? 0n : n))
      assert.equal(await w.share.read('totalSupply'), beforeSupply + (dep ? out : -n))
      assert.equal(await balance(dep ? w.share : w.asset, R), out)
      for (const a of [C, O, D]) assert.equal(await balance(dep ? w.share : w.asset, a), 0n)
      const event = abi.parseLog(r.logs.at(-2))
      assert.deepEqual([...event.args], dep ? [C, R, n, out] : [O, R, C, out, n])
      assert.equal(event.name, dep ? 'Deposit' : 'Withdraw')
      assert.deepEqual(readPairs(r.logs, w.v.at), [
        {
          side: dep ? 'deposit' : 'redeem',
          requestId: 9n,
          controller: C,
          receiver: R,
          assets: dep ? n : out,
          shares: dep ? out : n,
          baseLog: BigInt(r.logs.length - 2),
        },
      ])
      assert.equal(r.logs.filter((l) => l.address === w.v.at).length, 2)
    })

    test(name + 'no spill, no alias, no pending advance or zero values', async () => {
      const w = await world(kind)
      await w.seed(dep, 7, 100)
      await w.seed(dep, 9, 10, C, 90)
      await w.seed(dep, 11, 0, C, 20)
      const initial = await observe(w, dep, 9)
      const inputs = [
        [9, 11],
        [9, 50],
        [9, MAX],
        [9, 0],
        [0, 10],
        [11, 1],
        [10, 10],
        [9, 10, ZERO],
        [9, 10, R, ZERO, O],
        [9, 10, R, D, C],
        [9, 10, R, C, O],
        [(1n << 200n) + 9n, 10],
      ]
      for (const args of inputs) rejected(await w.claim(dep, ...args))
      assert.deepEqual(await observe(w, dep, 9), initial)
      assert.equal(await w.available(dep, 7), 100n)
      assert.equal(await w.pending(dep, 11), 20n)
    })

    test(name + 'prior allowance, live delegation and revocation', async () => {
      const w = await world(kind)
      await w.seed(dep, 9, 40)
      const token = dep ? w.asset : w.share
      await token.send('approve', [O, MAX])
      rejected(await w.claim(dep, 9, 40, R, C, O))
      await w.v.send('setOperator', [O, true])
      await w.v.send('setOperator', [O, false])
      rejected(await w.claim(dep, 9, 40, R, C, O))
      assert.equal((await w.claim(dep, 9, 40)).value, 40n)
      rejected(await w.claim(dep, 9, 40))
      assert.equal(await token.read('allowance', [C, O]), MAX)
    })

    test(name + 'stale amount after a second allocation', async () => {
      const w = await world(kind)
      await w.seed(dep, 9, 30, C, 20)
      const amount = await w.available(dep, 9)
      await w.v.send('release', [dep, 9, C, 20])
      const r = await w.claim(dep, 9, amount)
      if (partial) assert.equal(r.value, 30n)
      else rejected(r)
      const remaining = partial ? 20n : 50n
      assert.equal(await w.available(dep, 9), remaining)
      assert.equal((await w.claim(dep, 9, remaining)).value, remaining)
      assert.equal(await w.available(dep, 9), 0n)
    })

    test(name + 'all 256 bits select a key and a literal amount', async () => {
      const w = await world(kind)
      const high = (1n << 200n) + 7n
      for (const i of [7n, high, MAX]) await w.seed(dep, i, 9)
      for (const i of [high, MAX]) {
        const r = await w.claim(dep, i, 9)
        assert.equal(readPairs(r.logs, w.v.at)[0].requestId, i)
        assert.equal(await w.available(dep, 7), 9n)
      }
      const fresh = await world(kind)
      await fresh.seed(dep, MAX, MAX)
      assert.equal((await fresh.claim(dep, MAX, MAX)).value, MAX)
    })

    test(name + 'zero proceeds, ordinary pause and atomic rollback', async () => {
      const w = await world(kind)
      await w.seed(dep, 7, 1, C, 0, 1, 3)
      const before = await observe(w, dep, 7)
      rejected(await w.claim(dep, 7, 1))
      assert.deepEqual(await observe(w, dep, 7), before)
      await w.seed(dep, 9, 5, C, 0, 2, 3)
      await w.v.send('pause', [true])
      rejected(await w.claim(dep, 9, 5))
      await w.v.send('pause', [false])
      assert.equal((await w.claim(dep, 9, 5)).value, 3n)
    })

    test(name + 'receiver minimum is a separate atomic control', async () => {
      const w = await world(kind)
      const c = w.controller.at
      await w.seed(dep, 9, 30, c, 0, 2, 3)
      const initial = await observe(w, dep, 9, c)
      const args = [w.v.at, dep, 9, 30, R]
      rejected(await w.controller.call('guarded', [...args, 21]))
      assert.deepEqual(await observe(w, dep, 9, c), initial)
      assert.equal((await w.controller.send('guarded', [...args, 20])).value, 20n)
    })
  }
}

test('a postcondition can reject the default selection but cannot reach ID 9', async () => {
  const w = await world()
  const c = w.controller.at
  for (const i of [7, 9]) await w.seed(true, i, 40, c)
  rejected(await w.controller.call('checkedDefault', [w.v.at, 9, 30, R]))
  assert.equal(await w.available(true, 7, c), 40n)
  assert.equal(await w.available(true, 9, c), 40n)
  assert.equal(await balance(w.share, R), 0n)
  const straight = await w.controller.send('defaultDeposit', [w.v.at, 30, R])
  const selected = await w.controller.send('guarded', [w.v.at, true, 9, 30, R, 30])
  assert.deepEqual(straight.logs, selected.logs.slice(0, -1))
  assert.deepEqual(readPairs(straight.logs, w.v.at), [])
  assert.equal(await w.available(true, 7, c), 10n)
  assert.equal(await w.available(true, 9, c), 10n)
})

test('single receipt with two indistinguishable Deposit events, reversed order', async () => {
  const w = await world()
  const c = w.controller.at
  for (const i of [7, 9]) await w.seed(true, i, 40, c)
  const batch = await w.controller.send('twice', [w.v.at, R, 9, 7, 30])
  assert.equal(batch.value, 60n)
  const logs = batch.logs.map((l, i) => ({ ...l, index: i + 17 }))
  assert.deepEqual(logs[1], { ...logs[4], index: 18 })
  assert.deepEqual(
    readPairs(logs, w.v.at).map((p) => [p.requestId, p.baseLog]),
    [
      [9n, 18n],
      [7n, 21n],
    ],
  )
  assert.deepEqual(readPairs(logs, D), [])
  rejected(await w.controller.call('twice', [w.v.at, R, 9, 9, 10]))
  assert.equal(await w.available(true, 9, c), 10n)
  assert.equal(await balance(w.share, R), 60n)
})

test('two receivers, same standard logs and final balances, different request assignments', async () => {
  const alice = R, bob = D
  const deposit = abi.getEvent('Deposit').topicHash
  const transfer = id('Transfer(address,address,uint256)')
  async function batch(first, second) {
    const w = await world()
    const c = w.controller.at
    for (const key of [7, 9]) await w.seed(true, key, 40, c)
    const { data, result, logs } = await w.controller.send('payTwo', [
      w.v.at, alice, bob, first, second, 30,
    ])
    // The final balances alone cannot detect a swap. Check the debit before Bob's claim.
    const afterAlice = w.controller.iface.decodeFunctionResult('payTwo', result)
    assert.deepEqual([...afterAlice], [10n, 40n]) // In call order, first ID then second ID.
    assert.equal(await w.available(true, 7, c), 10n)
    assert.equal(await w.available(true, 9, c), 10n)
    assert.equal(await balance(w.share, alice), 30n)
    assert.equal(await balance(w.share, bob), 30n)
    const pairs = readPairs(logs, w.v.at)
    assert.deepEqual(
      pairs.map((p) => [p.controller, p.receiver, p.requestId, p.assets, p.shares]),
      [[c, alice, BigInt(first), 30n, 30n], [c, bob, BigInt(second), 30n, 30n]],
    )
    const standard = logs.filter((l) => [transfer, deposit].includes(l.topics[0]))
    assert.deepEqual(standard.map((l) => l.topics[0]), [transfer, deposit, transfer, deposit])
    return { data, standard }
  }
  const a = await batch(9, 7)
  const b = await batch(7, 9)
  assert.notEqual(a.data, b.data)
  assert.deepEqual(a.standard, b.standard)
})

test('repeated IDs in a batch are separate claims', async () => {
  const w = await world()
  await w.seed(true, 7, 60, w.controller.at)
  const r = await w.controller.send('twice', [w.v.at, R, 7, 7, 30])
  assert.deepEqual(
    readPairs(r.logs, w.v.at).map((p) => p.requestId),
    [7n, 7n],
  )
  assert.equal(await w.available(true, 7, w.controller.at), 0n)
})

test('self-contained claim logs identify the epoch but cannot separate a compact marker from Deposit', async () => {
  const events = new Interface([
    'event DepositSharesClaimed(address indexed controller, uint256 indexed epochId, uint256 assets, uint256 shares)',
    'event AsyncDepositSharesClaimed(address indexed controller, address indexed receiver, uint256 indexed epochId, uint256 assets, uint256 shares)',
  ])
  const w = await world()
  await w.seed(true, 7, 40)
  const [transfer, deposit, marker] = (await w.claim(true, 7, 30)).logs
  const claimed = { ...marker, ...events.encodeEventLog('DepositSharesClaimed', [C, 7, 30, 30]) }
  const asyncClaimed = {
    ...marker, index: 3, ...events.encodeEventLog('AsyncDepositSharesClaimed', [C, R, 7, 30, 30]),
  }
  const native = [transfer, deposit, claimed, asyncClaimed]
  assert.equal(events.parseLog(claimed).args.epochId, 7n)
  assert.equal(events.parseLog(asyncClaimed).args.receiver, R)
  assert.deepEqual(readPairs(native, w.v.at), [])
  assert.throws(() => readPairs([...native, { ...marker, index: 4 }], w.v.at), /unrecognized log/)
  assert.equal(readPairs([transfer, deposit, marker], w.v.at)[0].requestId, 7n)
})

test('no inference across missing logs, wrong emitters, malformed data or receipts', async () => {
  const w = await world()
  await w.seed(true, 7, 40)
  const [t, b, m] = (await w.claim(true, 7, 30)).logs
  assert.deepEqual(readPairs([t, b], w.v.at), [])
  assert.deepEqual(readPairs([t, b, { ...m, address: D }], w.v.at), [])
  for (const logs of [
    [m],
    [t, m],
    [b, { ...m, index: 5 }],
    [{ ...b, address: D }, m],
    [b, { ...m, removed: true }],
    [b, { ...m, data: '0x01' }],
    [b, { ...m, topics: [m.topics[0], '0x' + '00'.repeat(32)] }],
    [b, { ...m, topics: m.topics.slice(0, 1) }],
    [b, { ...m, topics: m.topics.concat(m.topics[1]) }],
    [
      { ...b, transactionHash: '0x01' },
      { ...m, transactionHash: '0x02' },
    ],
    [b, { ...t, index: 2 }, { ...m, index: 3 }],
    [b, m, { ...m, index: 3 }],
  ])
    assert.throws(() => readPairs(logs, w.v.at))
})

test('client fails closed for unsupported, broken or ambiguous discovery', async () => {
  const good = (x) => x !== '0xffffffff'
  for (const fn of [
    () => true,
    () => false,
    () => undefined,
    () => {
      throw Error('no reply')
    },
    (x) => (x === '0x51a2a29c' || x === '0xce3bbe50' ? false : good(x)),
    (x) => (x === '0xe3bc4e65' ? false : good(x)),
    (x) => (x === '0x2f0a18c5' ? false : good(x)),
    (x) => (x === '0x51a2a29c' ? false : good(x)),
  ]) {
    await assert.rejects(encodeSelected('deposit', 9n, 30n, R, C, fn))
  }
  for (const args of [
    ['mint', 9n, 30n, R, C],
    ['deposit', 9, 30n, R, C],
    ['deposit', 9n, 0n, R, C],
    ['redeem', 0n, 30n, R, C],
    ['redeem', MAX + 1n, 30n, R, C],
    ['redeem', 9n, 30n, ZERO, C],
  ]) {
    await assert.rejects(encodeSelected(...args, good))
  }
})

test('two vaults can expose the same key without sharing the debit', async () => {
  const a = await world(),
    b = await a.deploy('CursorVault', [3])
  assert.notEqual(a.v.at, b.at)
  await a.seed(false, 7, 40)
  await b.send('seed', [false, 7, C, 40, 0, 1, 1])
  assert.equal((await a.claim(false, 7, 40)).value, 40n)
  assert.equal(await b.read('claimableRedeemRequest', [7, C]), 40n)
})

test('a second credit to a nonzero group is fungible, including after a prior claim', async () => {
  for (const kind of kinds) {
    const w = await world(kind)
    await w.seed(true, 9, 20, C, 30)
    await w.seed(true, 9, 10, C)
    assert.equal((await w.claim(true, 9, 30)).value, 30n)
    rejected(await w.claim(true, 9, 30))
    await w.v.send('release', [true, 9, C, 30])
    assert.equal((await w.claim(true, 9, 30)).value, 30n)
  }
})

// Deterministic, bounded differential trace. All positions start with the same terms
// per ID. Credits in this test represent distinct fresh allocations after settlement.
for (const kind of kinds)
  test(kind + ' / 256 steps against an integer ledger', async (t) => {
    const w = await world(kind)
    let s = 7540,
      paid = 0,
      denied = 0
    const rand = (n) => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0
      return (s >>> 8) % n
    }
    const rows = []
    const totals = new Map([
      [true, 0n],
      [false, 0n],
    ])
    for (const dep of [true, false])
      for (const c of [C, D]) {
        for (const [key, rate] of [
          [7n, 1n],
          [9n, 2n],
          [(1n << 240n) + 7n, 3n],
        ]) {
          rows.push({ dep, c, key, rate, left: 50n })
          await w.seed(dep, key, 50n, c, 0, rate, 1n)
        }
      }
    const auth = new Map([
      [C, false],
      [D, false],
    ])
    for (let step = 0; step < 256; step++) {
      const row = rows[rand(rows.length)]
      const { dep, c, key, rate } = row
      if (step % 5 === 0) {
        auth.set(c, !auth.get(c))
        await w.v.send('setOperator', [O, auth.get(c)], c)
      }
      if (row.left === 0n) {
        const credit = BigInt(rand(100) + 1)
        await w.seed(dep, key, credit, c, 0, rate, 1n)
        row.left += credit
      }
      const caller = [c, c, O, c === C ? D : C][rand(4)]
      const n = [0n, row.left + 1n, row.left, row.left, (row.left + 1n) / 2n, MAX][rand(6)]
      const ok =
        (caller === c || (caller === O && auth.get(c))) &&
        n > 0n &&
        n <= row.left &&
        (kind === 'BalanceVault' || n === row.left)
      const result = await w.claim(dep, key, n, R, c, caller)
      assert.equal(result.ok, ok, 'step ' + step)
      if (ok) {
        paid++
        row.left -= n
        totals.set(dep, totals.get(dep) + n * rate)
        assert.equal(result.value, n * rate)
        assert.equal(readPairs(result.logs, w.v.at)[0].requestId, key)
      } else {
        denied++
        rejected(result)
      }
      assert.equal(await w.available(dep, key, c), row.left)
      if (step % 16 === 15) {
        for (const r of rows) assert.equal(await w.available(r.dep, r.key, r.c), r.left)
        assert.equal(await balance(w.share, R), totals.get(true))
        assert.equal(await balance(w.asset, R), totals.get(false))
      }
    }
    assert.ok(paid > 30 && denied > 30)
    t.diagnostic('seed 7540 / ' + paid + ' successful / ' + denied + ' reverted')
  })

for (const row of cases)
  test('portable vector ' + row.key, async () => {
    await runCase(row, undefined, { marker: true })
  })
test('public ABI and raw-log examples reproduce byte for byte', async () => {
  const stored = JSON.parse(readFileSync(new URL('../vectors/wire.json', import.meta.url), 'utf8'))
  assert.deepEqual(await wire(), stored)
})

test('request through delivery, both ways, with interleaved generic claims', async () => {
  const w = await world('UnitVault')
  await lifecycle({ ...w, C, D, O, R })
})

const plain = async () => ({ ...(await world('PlainBalanceVault')), C, R, O })

test('the two core ABIs promise no request marker', () => {
  for (const type of ['IDepositClaimById', 'IRedeemClaimById'])
    assert.deepEqual(artifacts()[type].abi.map((item) => item.type), ['function'])
})

test('selection vectors also work when the vault emits only the base settlement', async () => {
  for (const row of cases.filter((row) => row.model === 'balance')) {
    const receipt = await runCase(row, plain)
    if (receipt.ok) {
      const name = row.side === 'deposit' ? 'Deposit' : 'Withdraw'
      assert.equal(receipt.logs.at(-1).topics[0], abi.getEvent(name).topicHash)
    }
  }
  await assert.rejects(runCase(cases.find((row) => row.key === 'D1'), plain, { marker: true }), /D1/)
})

for (const dep of [true, false])
  test(method(dep) + ' has the same ERC-165 answer and debit with either receipt', async () => {
    const side = dep ? 'deposit' : 'redeem'
    const observations = []
    for (const kind of ['PlainBalanceVault', 'BalanceVault']) {
      const w = await world(kind)
      for (const key of [7, 9]) await w.seed(dep, key, 40)
      const data = await encodeSelected(side, 9n, 30n, R, C, w.supports)
      const r = await w.claim(dep, 9, 30)
      assert.equal(r.ok, true)
      assert.equal(r.data, data)
      const tagged = kind === 'BalanceVault'
      const pairs = readPairs(r.logs, w.v.at)
      assert.deepEqual(pairs.map((p) => p.requestId), tagged ? [9n] : [])
      const left = [await w.available(dep, 7), await w.available(dep, 9)]
      assert.deepEqual(left, [40n, 10n])
      observations.push({ data, result: r.value, left, logs: tagged ? r.logs.slice(0, -1) : r.logs })
    }
    assert.deepEqual(observations[0], observations[1])
  })

test('the isolated core check accepts trailing native logs and still counts settlements', async () => {
  const row = cases.find((r) => r.key === 'D1')
  const custom = new Interface(['event NativeCredit(uint256 indexed epoch, uint256 amount)'])
  function adapter(duplicate) {
    return async () => {
      const w = await plain()
      const original = w.v.call
      w.v.call = async (...args) => {
        const result = await original(...args)
        const base = result.logs.at(-1)
        const extra = duplicate ? base : custom.encodeEventLog('NativeCredit', [9, 30])
        result.logs.push({ ...extra, address: w.v.at, index: result.logs.length })
        return result
      }
      return w
    }
  }
  // Synthetic receipt variations, independent of the Plether integration.
  await runCase(row, adapter(false))
  await assert.rejects(runCase(row, adapter(true)), /D1/)
})
