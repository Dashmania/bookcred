import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { BookData, Client, Movement } from './types'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
export const supabase: SupabaseClient | null = url && key ? createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }) : null

export async function loadRemote(): Promise<BookData | null> {
  if (!supabase) return null
  const { data: userResult, error: userError } = await supabase.auth.getUser()
  if (userError || !userResult.user) return null
  let { data: store, error } = await supabase.from('stores').select('id,name,address,city,phone,admin_name,setup_complete').eq('owner_id', userResult.user.id).maybeSingle()
  if (error) throw error
  if (!store) {
    const created = await supabase.from('stores').insert({ owner_id: userResult.user.id, name: 'Mi tienda', currency: 'COP', country: 'CO' }).select('id,name,address,city,phone,admin_name,setup_complete').single()
    if (created.error) throw created.error
    store = created.data
  }
  const [clients, purchases, payments] = await Promise.all([
    supabase.from('clients').select('*').eq('store_id', store.id).order('created_at', { ascending: false }),
    supabase.from('purchases').select('*').eq('store_id', store.id).order('created_at', { ascending: false }),
    supabase.from('payments').select('*').eq('store_id', store.id).order('created_at', { ascending: false }),
  ])
  if (clients.error) throw clients.error
  if (purchases.error) throw purchases.error
  if (payments.error) throw payments.error
  return {
    shopName: store.name,
    shopAddress: store.address ?? '',
    shopCity: store.city ?? '',
    shopPhone: store.phone ?? '',
    adminName: store.admin_name ?? '',
    setupComplete: Boolean(store.setup_complete),
    clients: (clients.data ?? []).map((c: any) => ({ id: c.id, name: c.first_name, lastName: c.last_name, phone: c.phone ?? '', createdAt: c.created_at, active: c.status === 'active' })),
    movements: [
      ...(purchases.data ?? []).map((m: any) => ({ id: m.id, clientId: m.client_id, kind: 'purchase' as const, amount: Number(m.amount), date: m.purchase_date, note: m.note ?? '', createdAt: m.created_at })),
      ...(payments.data ?? []).map((m: any) => ({ id: m.id, clientId: m.client_id, kind: 'payment' as const, amount: Number(m.amount), date: m.payment_date, note: m.note ?? '', createdAt: m.created_at })),
    ],
  }
}

export async function addRemoteClient(client: Client) {
  if (!supabase) return
  const auth = await supabase.auth.getUser(); if (!auth.data.user) return
  const store = await supabase.from('stores').select('id').eq('owner_id', auth.data.user.id).single()
  if (store.error) throw store.error
  const { error } = await supabase.from('clients').upsert({ id: client.id, store_id: store.data.id, first_name: client.name, last_name: client.lastName, phone: client.phone || null, status: client.active ? 'active' : 'inactive', created_at: client.createdAt, updated_at: client.createdAt }, { onConflict: 'id', ignoreDuplicates: true })
  if (error) throw error
}

export async function updateRemoteClient(client: Client) {
  if (!supabase) return
  const { error } = await supabase.from('clients').update({ first_name: client.name, last_name: client.lastName, phone: client.phone || null, status: client.active ? 'active' : 'inactive', updated_at: new Date().toISOString() }).eq('id', client.id)
  if (error) throw error
}

export async function updateRemoteStoreDetails(details: Pick<BookData, 'shopName' | 'shopAddress' | 'shopCity' | 'shopPhone' | 'adminName'>) {
  if (!supabase) return
  const auth = await supabase.auth.getUser(); if (!auth.data.user) throw new Error('Inicia sesión para guardar la tienda')
  const { error } = await supabase.from('stores').update({ name: details.shopName, address: details.shopAddress, city: details.shopCity, phone: details.shopPhone, admin_name: details.adminName, setup_complete: true }).eq('owner_id', auth.data.user.id)
  if (error) throw error
}

export async function addRemoteMovement(m: Movement) {
  if (!supabase) return
  const { data: user, error: authError } = await supabase.auth.getUser(); if (authError || !user.user) throw authError ?? new Error('Inicia sesión para guardar los movimientos en la nube.')
  const store = await supabase.from('stores').select('id').eq('owner_id', user.user.id).single()
  if (store.error) throw store.error
  const { data, error } = await supabase.rpc(m.kind === 'purchase' ? 'record_purchase' : 'record_payment', {
    p_store_id: store.data.id, p_client_id: m.clientId, p_amount: m.amount, p_date: m.date, p_note: m.note || null, p_idempotency_key: m.id, p_created_at: m.createdAt,
  })
  if (error) throw error
  if (data?.error) throw new Error(data.error)
}
