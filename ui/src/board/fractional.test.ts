import { expect, test } from 'vitest'
import fixtures from '../../../tests/fixtures/fractional.tsv?raw'
import { keyBetween } from './fractional'

test('matches shared order key fixtures', () => {
  for (const row of fixtures.trimEnd().split('\n').slice(1)) {
    const [lower, upper, expected] = row.split('\t')
    expect(keyBetween(lower || null, upper || null), row).toBe(expected)
    expect(!lower || lower < expected, row).toBe(true)
    expect(!upper || expected < upper, row).toBe(true)
  }
})

test('rejects equal and invalid bounds', () => {
  expect(keyBetween('a0', 'a0')).toBeUndefined()
  expect(keyBetween('a1', 'a0')).toBeUndefined()
  expect(keyBetween(null, 'a0!')).toBeUndefined()
})
