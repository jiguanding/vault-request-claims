import { createVM } from '@ethereumjs/vm'
import { createAddressFromString, hexToBytes, bytesToHex } from '@ethereumjs/util'
import { Common, Mainnet, Hardfork } from '@ethereumjs/common'
import { getAddress } from 'ethers'
import { artifacts } from './build.mjs'

const address = createAddressFromString
export const [C, R, O, D, F] = ['1', '2', '3', '4', '5'].map((x) => '0x' + x.repeat(40))
export const method = (dep) => (dep ? 'claimDeposit' : 'claimRedeem')
export const getter = (dep) => (dep ? 'claimableDepositRequest' : 'claimableRedeemRequest')
export const waiting = (dep) => (dep ? 'pendingDepositRequest' : 'pendingRedeemRequest')
export const json = (obj) =>
  JSON.stringify(obj, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2) + '\n'

export async function sandbox(compiled, hardfork = Hardfork.Cancun) {
  const vm = await createVM({ common: new Common({ chain: Mainnet, hardfork }) })
  const evm = vm.evm
  async function run(from, to, data, view = false, gasLimit = 12_000_000n) {
    await evm.journal.cleanup()
    const r = await evm.runCall({
      caller: address(from),
      to: to && address(to),
      data: hexToBytes(data),
      gasLimit,
      isStatic: view,
      skipNonceIncrement: view,
    })
    const result = r.execResult
    const error = result.exceptionError?.error
    if (error && error !== 'revert') throw Error('unexpected VM failure ' + error)
    return {
      ok: !error,
      created: r.createdAddress?.toString(),
      data,
      result: bytesToHex(result.returnValue),
      logs: (result.logs ?? []).map(([a, t, d], index) => ({
        address: getAddress(bytesToHex(a)),
        topics: t.map((v) => bytesToHex(v)),
        data: bytesToHex(d),
        index,
      })),
    }
  }

  function attach(type, at) {
    const { iface } = compiled[type]
    async function call(fn, args = [], from = C, gas) {
      const view = ['pure', 'view'].includes(iface.getFunction(fn).stateMutability)
      const r = await run(from, at, iface.encodeFunctionData(fn, args), view, gas)
      if (r.ok && iface.getFunction(fn).outputs.length)
        r.value = iface.decodeFunctionResult(fn, r.result)[0]
      return r
    }
    async function send(...args) {
      const r = await call(...args)
      if (!r.ok) throw Error(type + '.' + args[0] + ' reverted ' + r.result)
      return r
    }
    async function read(...args) {
      return (await send(...args)).value
    }
    return { at: getAddress(at), iface, call, send, read }
  }
  async function deploy(type, args = []) {
    const a = compiled[type]
    const r = await run(
      type === 'Controller' ? C : F,
      undefined,
      a.code + a.iface.encodeDeploy(args).slice(2),
    )
    if (!r.ok) throw Error('deployment failed ' + type)
    return attach(type, r.created)
  }

  return { deploy, attach }
}

export async function world(name = 'BalanceVault', mask = 3, compiled = artifacts()) {
  const { deploy, attach } = await sandbox(compiled)
  const unit = name === 'UnitVault'
  const v = await deploy(name, unit ? [] : [mask])
  const asset = attach(unit ? 'UnitAsset' : 'TestToken', await v.read('asset'))
  const share = unit ? v : attach('TestToken', await v.read('share'))
  const controller = await deploy('Controller')
  const seed = (dep, id, ready, c = C, pending = 0, num = 1, den = 1) =>
    v.send('seed', [dep, id, c, ready, pending, num, den], F)
  const available = (dep, id, c = C) => v.read(getter(dep), [id, c])
  const pending = (dep, id, c = C) => v.read(waiting(dep), [id, c])
  const claim = (dep, id, n, receiver = R, c = C, caller = c) =>
    v.call(method(dep), [id, n, receiver, c], caller)
  const supports = (x) => v.read('supportsInterface', [x], R, 30000n)
  return { v, asset, share, controller, seed, available, pending, claim, supports, deploy, attach }
}
