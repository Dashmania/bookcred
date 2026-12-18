import test from 'node:test'
import assert from 'node:assert/strict'
import { calculateBalance, calculateTotals, canRecordPayment, isValidCopAmount } from '../src/domain.ts'
import type { Movement } from '../src/types.ts'

const movement = (clientId: string, kind: Movement['kind'], amount: number, id: string): Movement => ({
  id, clientId, kind, amount, date: '2026-12-18', note: '', createdAt: '2026-12-18T12:00:00.000Z',
})

test('balance follows purchase, partial payment, settlement, and later credit', () => {
  const history: Movement[] = []
  const add = (kind: Movement['kind'], amount: number) => history.push(movement('juan', kind, amount, String(history.length)))

  add('purchase', 100_000)
  assert.equal(calculateBalance('juan', history), 100_000)
  add('payment', 30_000)
  assert.equal(calculateBalance('juan', history), 70_000)
  add('purchase', 50_000)
  assert.equal(calculateBalance('juan', history), 120_000)
  add('payment', 120_000)
  assert.equal(calculateBalance('juan', history), 0)
  add('purchase', 25_000)
  assert.equal(calculateBalance('juan', history), 25_000)
  assert.equal(history.length, 5)
})

test('totals are isolated per client and payments do not erase purchase history', () => {
  const history = [movement('juan', 'purchase', 150_000, '1'), movement('juan', 'payment', 50_000, '2'), movement('ana', 'purchase', 900_000, '3')]
  assert.deepEqual(calculateTotals('juan', history), { purchases: 150_000, payments: 50_000 })
  assert.equal(calculateBalance('juan', history), 100_000)
  assert.equal(calculateBalance('ana', history), 900_000)
})

test('COP amounts must be positive safe integers within the database range', () => {
  assert.equal(isValidCopAmount(1), true)
  assert.equal(isValidCopAmount(0), false)
  assert.equal(isValidCopAmount(-1), false)
  assert.equal(isValidCopAmount(1.5), false)
  assert.equal(isValidCopAmount(Number.MAX_SAFE_INTEGER), false)
})

test('payments cannot be zero, negative, or greater than outstanding debt', () => {
  assert.equal(canRecordPayment(30_000, 100_000), true)
  assert.equal(canRecordPayment(100_000, 100_000), true)
  assert.equal(canRecordPayment(100_001, 100_000), false)
  assert.equal(canRecordPayment(0, 100_000), false)
  assert.equal(canRecordPayment(1, -1), false)
})
