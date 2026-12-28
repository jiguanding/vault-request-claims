import { readFileSync as read } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve, sep } from 'node:path'
import solc from 'solc'
import { Interface } from 'ethers'

const base = fileURLToPath(new URL('../', import.meta.url))
const files = [
  'src/IRequestClaims.sol',
  'src/ClaimById.sol',
  'test/fixtures/Vaults.sol',
  'test/fixtures/Controller.sol',
  'test/fixtures/UnitVault.sol',
]
const opts = {
  optimizer: { enabled: true, runs: 200 },
  evmVersion: 'cancun',
  outputSelection: {
    '*': { '*': ['abi', 'evm.methodIdentifiers', 'evm.bytecode.object', 'evm.deployedBytecode.object'] },
  },
}

export function compile(changes = {}) {
  const sources = Object.fromEntries(
    files.map((f) => [f, { content: changes[f] ?? read(resolve(base, f), 'utf8') }]),
  )
  const deps = resolve(base, 'node_modules/@openzeppelin/contracts')
  const result = JSON.parse(
    solc.compile(JSON.stringify({ language: 'Solidity', sources, settings: opts }), {
      import(name) {
        const path = resolve(base, 'node_modules', name)
        return path.startsWith(deps + sep)
          ? { contents: read(path, 'utf8') }
          : { error: 'Unexpected import' }
      },
    }),
  )
  if (result.errors?.length) throw new Error(result.errors.map((e) => e.formattedMessage).join('\n'))
  const out = {}
  for (const file of files)
    for (const [name, c] of Object.entries(result.contracts[file])) {
      out[name] = {
        abi: c.abi,
        iface: new Interface(c.abi),
        methods: c.evm.methodIdentifiers,
        code: '0x' + c.evm.bytecode.object,
        runtimeSize: c.evm.deployedBytecode.object.length / 2,
      }
    }
  return out
}

export const compilerVersion = solc.version()
let cached
export function artifacts() {
  return (cached ??= compile())
}
