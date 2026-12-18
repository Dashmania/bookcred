export type Client = { id: string; name: string; lastName: string; phone: string; createdAt: string; active: boolean }
export type Movement = { id: string; clientId: string; kind: 'purchase' | 'payment'; amount: number; date: string; note: string; createdAt: string }
export type BookData = {
  clients: Client[]
  movements: Movement[]
  shopName: string
  shopAddress: string
  shopCity: string
  shopPhone: string
  adminName: string
  setupComplete: boolean
}
