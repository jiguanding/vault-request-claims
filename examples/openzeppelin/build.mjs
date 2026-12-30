import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import solc from 'solc-oz'
import { Interface } from 'ethers'

export const pin = 'b7be722c5d5f006966283276e445f049a172973e'
const repo = process.env.OZ_REPO || fileURLToPath(new URL('../../.oz-snapshot', import.meta.url))
const file = 'examples/openzeppelin/ThreeEpochs.sol'

export function build() {
  const sources = Object.fromEntries([file, 'src/IRequestClaims.sol'].map((f) => [
    f, { content: readFileSync(new URL('../../' + f, import.meta.url), 'utf8') },
  ]))
  const settings = {
    optimizer: { enabled: true, runs: 200 },
    evmVersion: 'osaka',
    outputSelection: { [file]: { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } },
  }
  const input = { language: 'Solidity', sources, settings }
  const result = JSON.parse(solc.compile(JSON.stringify(input), {
    import(name) {
      if (!/^contracts\/[A-Za-z0-9_/-]+\.sol$/.test(name)) return { error: 'Unexpected source ' + name }
      return { contents: execFileSync('git', ['-C', repo, 'show', pin + ':' + name], { encoding: 'utf8' }) }
    },
  }))
  for (const e of result.errors ?? []) {
    if (e.severity === 'error' || Object.hasOwn(sources, e.sourceLocation?.file)) throw Error(e.formattedMessage)
    console.warn(e.formattedMessage)
  }
  return Object.fromEntries(Object.entries(result.contracts[file]).map(([name, c]) => [
    name,
    {
      iface: new Interface(c.abi),
      code: '0x' + c.evm.bytecode.object,
      size: c.evm.deployedBytecode.object.length / 2,
    },
  ]))
}
