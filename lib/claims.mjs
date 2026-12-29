import { Interface, ZeroAddress, getAddress, id, MaxUint256 } from 'ethers'

export const abi = new Interface([
  'function claimDeposit(uint256 requestId,uint256 assets,address receiver,address controller) returns (uint256 shares)',
  'function claimRedeem(uint256 requestId,uint256 shares,address receiver,address controller) returns (uint256 assets)',
  'event Deposit(address indexed sender,address indexed owner,uint256 assets,uint256 shares)',
  'event Withdraw(address indexed sender,address indexed receiver,address indexed owner,uint256 assets,uint256 shares)',
  'event ClaimRequestId(uint256 indexed requestId)',
])
export const directions = {
  deposit: { method: 'claimDeposit', base: '0xce3bbe50', extension: '0x51a2a29c' },
  redeem: { method: 'claimRedeem', base: '0x620ee8e4', extension: '0x98d00408' },
}
const marker = id('ClaimRequestId(uint256)')

// Query the vault at one block. The callback supplies the result of a bounded ERC-165 call.
// The caller chooses a trusted vault and independently checks authorization and price.
export async function encodeSelected(side, requestId, amount, receiver, controller, supports) {
  if (!Object.hasOwn(directions, side)) throw Error('unknown direction')
  const { method, base, extension } = directions[side]
  for (const x of [requestId, amount]) {
    if (typeof x !== 'bigint' || x <= 0n || x > MaxUint256)
      throw Error('positive uint256 bigint required')
  }
  if ([receiver, controller].some((a) => getAddress(a) === ZeroAddress)) throw Error('zero address')
  for (const x of ['0x01ffc9a7', '0xffffffff', '0xe3bc4e65', '0x2f0a18c5', base, extension]) {
    if ((await supports(x)) !== (x !== '0xffffffff')) throw Error('unavailable interface ' + x)
  }
  return abi.encodeFunctionData(method, [requestId, amount, receiver, controller])
}

export function decodeStrict(log) {
  const parsed = abi.parseLog(log)
  if (!parsed) throw Error('unrecognized log')
  const encoded = abi.encodeEventLog(parsed.fragment, parsed.args)
  if (
    log.data.toLowerCase() !== encoded.data.toLowerCase() ||
    log.topics.length !== encoded.topics.length ||
    !log.topics.every((t, i) => t.toLowerCase() === encoded.topics[i].toLowerCase())
  ) {
    throw Error('noncanonical event')
  }
  return parsed
}

// Experimental marker format only. Selection support alone says nothing about this format.
// Pass all logs from one successful receipt, in order. Never pass topic-filtered logs.
// Indices count logs across the block in JSON-RPC. The first need not be zero.
export function readPairs(logs, vault) {
  const address = getAddress(vault)
  const out = []
  let last, tx
  for (const [i, log] of logs.entries()) {
    const index = BigInt(log.index ?? log.logIndex)
    if (log.removed || (last != null && last + 1n !== index)) throw Error('incomplete receipt')
    if (tx !== undefined && tx !== log.transactionHash) throw Error('mixed transactions')
    tx = log.transactionHash
    last = index
    if (getAddress(log.address) !== address || log.topics[0]?.toLowerCase() !== marker) continue
    const prev = logs[i - 1]
    if (!prev || getAddress(prev.address) !== address) throw Error('missing same-vault event')
    const tagged = decodeStrict(log)
    const { name, args } = decodeStrict(prev)
    const requestId = tagged.args[0]
    if (requestId === 0n || !['Deposit', 'Withdraw'].includes(name)) throw Error('invalid pair')
    if (
      !args.assets ||
      !args.shares ||
      args.owner === ZeroAddress ||
      args.sender === ZeroAddress ||
      (name === 'Withdraw' && args.receiver === ZeroAddress)
    )
      throw Error('invalid settlement')
    out.push({
      side: name === 'Deposit' ? 'deposit' : 'redeem',
      requestId,
      controller: name === 'Deposit' ? args.sender : args.owner,
      receiver: name === 'Deposit' ? args.owner : args.receiver,
      assets: args.assets,
      shares: args.shares,
      baseLog: index - 1n,
    })
  }
  return out
}
