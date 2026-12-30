import test from 'node:test'
import { C, F, R, world, method } from '../lib/evm.mjs'
import { checkLimit, checkEnvelope } from '../lib/wallet.mjs'

for (const dep of [true, false]) {
  const limit = dep ? 'maxDeposit' : 'maxRedeem'
  test('UnitVault / ' + limit + ' does not give the balance of a chosen ID', async () => {
    await checkLimit(dep, { ...(await world('UnitVault')), C, R })
  })

  test(method(dep) + ' / parent can undo a batch after the child catches a failure', async () => {
    const w = await world('BalanceVault')
    const v = await w.deploy('BalanceVault', [3])
    const asset = w.attach('TestToken', await v.read('asset'))
    const share = w.attach('TestToken', await v.read('share'))
    const envelope = await w.deploy('BatchEnvelope')
    await checkEnvelope(dep, { ...w, R }, { v, asset, share }, envelope, F)
  })
}
