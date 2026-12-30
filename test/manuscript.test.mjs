import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { directions } from '../lib/claims.mjs'

test('submission body, working paper, interfaces and discovery table agree', () => {
  const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
  const paper = read('WORKING-PAPER.md')
  const draft = read('submission/erc-draft_claim_by_id.md.txt')
  const source = read('src/IRequestClaims.sol')
  assert.doesNotMatch(draft, /^eip:/m)
  assert.equal(draft.split('## Abstract\n').length, 2)
  assert.equal(
    draft.slice(draft.indexOf('## Abstract')),
    paper
      .slice(paper.indexOf('## Abstract'))
      .replaceAll(/https:\/\/eips\.ethereum\.org\/EIPS\/eip-(\d+)/g, './eip-$1.md')
      .replace('[CC0](./LICENSE.md)', '[CC0](../LICENSE.md)'),
  )
  assert.equal(
    draft.split('```solidity\n')[1].split('\n```')[0],
    source.slice(source.indexOf('interface ')).trim(),
  )
  for (const { base, extension } of Object.values(directions))
    assert.ok(draft.includes('|' + ' `' + base + '` | `' + extension + '` |'))
})
