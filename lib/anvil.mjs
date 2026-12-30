import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { getAddress } from 'ethers'
import assert from 'node:assert/strict'

export async function startAnvil(hardfork) {
  assert.ok(['cancun', 'osaka'].includes(hardfork))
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
      '5',
      '--chain-id',
      '31337',
      '--hardfork',
      hardfork,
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
  async function close() {
    process.off('exit', stop)
    if (proc.pid && proc.exitCode == null && proc.signalCode == null) {
      const ended = once(proc, 'exit')
      stop()
      await ended
    }
  }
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
      if (body.error) {
        const err = Error(method + ' ' + body.error.message)
        err.data = body.error.data
        throw err
      }
      return body.result
    }
    assert.equal(await rpc('eth_chainId'), '0x7a69')
    const accounts = (await rpc('eth_accounts')).map(getAddress)
    const [C, , , F] = accounts
    const clientVersion = await rpc('web3_clientVersion')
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
      async function call(fn, args = [], from = C, gas = 12000000n) {
        const f = iface.getFunction(fn)
        const view = ['view', 'pure'].includes(f.stateMutability)
        const msg = { from, to: at, data: iface.encodeFunctionData(f, args), gas: '0x' + gas.toString(16) }
        let raw, revertData
        try {
          raw = await rpc('eth_call', [msg, 'latest'])
        } catch (e) {
          if (!/revert/i.test(e.message)) throw e
          revertData = e.data
        }
        const receipt = view ? null : await tx(msg)
        const ok = view ? raw !== undefined : receipt.status === '0x1'
        assert.equal(ok, raw !== undefined)
        const value = ok && f.outputs.length ? iface.decodeFunctionResult(f, raw)[0] : undefined
        return {
          ok,
          value,
          data: msg.data,
          result: raw ?? revertData,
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
      return { iface, call, send, read, at: getAddress(at) }
    }
    async function deploy(a, args = [], from = F) {
      const data = a.code + a.iface.encodeDeploy(args).slice(2)
      const rc = await tx({ from, data, gas: '0xb71b00' })
      assert.equal(rc.status, '0x1')
      return bind(a, rc.contractAddress)
    }
    return { bind, deploy, accounts, clientVersion, close }
  } catch (err) {
    await close()
    throw err
  }
}
