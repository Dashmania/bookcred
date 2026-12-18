import type { Movement } from './types'

export const MAX_COP_AMOUNT = 99_999_999_999_999

export function calculateBalance(clientId: string, movements: readonly Movement[]): number {
  return movements.reduce((balance, movement) => {
    if (movement.clientId !== clientId) return balance
    return balance + (movement.kind === 'purchase' ? movement.amount : -movement.amount)
  }, 0)
}

export function isValidCopAmount(amount: number): boolean {
  return Number.isSafeInteger(amount) && amount > 0 && amount <= MAX_COP_AMOUNT
}

export function canRecordPayment(amount: number, balance: number): boolean {
  return isValidCopAmount(amount) && balance >= 0 && amount <= balance
}

export function calculateTotals(clientId: string, movements: readonly Movement[]) {
  return movements.reduce((totals, movement) => {
    if (movement.clientId !== clientId) return totals
    if (movement.kind === 'purchase') totals.purchases += movement.amount
    else totals.payments += movement.amount
    return totals
  }, { purchases: 0, payments: 0 })
}
