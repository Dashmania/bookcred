// Supabase Edge Function for Google OAuth and appDataFolder backups.
// Required secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY,
// GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_TOKEN_ENCRYPTION_KEY (base64 32 bytes), BOOK_APP_URL.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const supabaseUrl = Deno.env.get('SUPABASE_URL')!
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const clientId = Deno.env.get('GOOGLE_CLIENT_ID')!
const clientSecret = Deno.env.get('GOOGLE_CLIENT_SECRET')!
const appUrl = Deno.env.get('BOOK_APP_URL')!
const callbackUrl = `${supabaseUrl}/functions/v1/google-drive`
const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })
const cors = { 'Access-Control-Allow-Origin': appUrl || '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

function b64(bytes: Uint8Array) { return btoa(String.fromCharCode(...bytes)) }
function unb64(value: string) { return Uint8Array.from(atob(value), c => c.charCodeAt(0)) }
async function cryptoKey() {
  const raw = Deno.env.get('GOOGLE_TOKEN_ENCRYPTION_KEY')
  if (!raw) throw new Error('Falta GOOGLE_TOKEN_ENCRYPTION_KEY')
  const key = unb64(raw)
  if (key.length !== 32) throw new Error('GOOGLE_TOKEN_ENCRYPTION_KEY debe ser base64 de 32 bytes')
  return crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt', 'decrypt'])
}
async function encryptToken(value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12)); const key = await cryptoKey()
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(value))
  return { ciphertext: b64(new Uint8Array(ciphertext)), iv: b64(iv) }
}
async function decryptToken(ciphertext: string, iv: string) {
  const key = await cryptoKey(); const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ciphertext))
  return new TextDecoder().decode(data)
}
async function requireUser(req: Request) {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (!token) throw new Error('Sesión requerida')
  const client = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } })
  const { data, error } = await client.auth.getUser(token)
  if (error || !data.user) throw new Error('Sesión no válida')
  return { user: data.user, client }
}
async function tokensFor(userId: string) {
  const { data, error } = await admin.from('drive_credentials').select('*').eq('user_id', userId).single()
  if (error || !data) throw new Error('Google Drive no está conectado')
  const refresh = await decryptToken(data.refresh_token_ciphertext, data.token_iv)
  const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refresh, grant_type: 'refresh_token' }) })
  const result = await response.json()
  if (!response.ok || !result.access_token) throw new Error('No se pudo renovar la autorización de Google Drive')
  return { accessToken: result.access_token as string, email: data.google_email as string }
}
async function driveFetch(path: string, accessToken: string, init: RequestInit = {}) {
  return fetch(`https://www.googleapis.com/drive/v3/${path}`, { ...init, headers: { Authorization: `Bearer ${accessToken}`, ...(init.headers ?? {}) } })
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = new URL(req.url)
    // Google redirects to this endpoint directly; the one-time state binds callback to user.
    if (req.method === 'GET' && url.searchParams.has('error')) {
      const state = url.searchParams.get('state') || ''
      await admin.from('drive_oauth_states').delete().eq('state', state)
      return Response.redirect(`${appUrl}/?drive=cancelled`, 302)
    }
    if (req.method === 'GET' && url.searchParams.has('code')) {
      const state = url.searchParams.get('state') || ''
      const { data: stateRow, error: stateError } = await admin.from('drive_oauth_states').select('user_id,expires_at').eq('state', state).maybeSingle()
      await admin.from('drive_oauth_states').delete().eq('state', state)
      if (stateError || !stateRow || Date.parse(stateRow.expires_at) < Date.now()) throw new Error('El enlace de autorización expiró. Inténtalo de nuevo.')
      if (url.searchParams.has('error')) throw new Error('Google canceló la autorización.')
      const tokenResponse = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code: url.searchParams.get('code')!, client_id: clientId, client_secret: clientSecret, redirect_uri: callbackUrl, grant_type: 'authorization_code' }) })
      const tokenData = await tokenResponse.json()
      if (!tokenResponse.ok || !tokenData.access_token || !tokenData.refresh_token) throw new Error('Google no entregó autorización renovable; desconecta la app y vuelve a autorizar.')
      const profileResponse = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', { headers: { Authorization: `Bearer ${tokenData.access_token}` } }); const profile = await profileResponse.json()
      const encrypted = await encryptToken(tokenData.refresh_token)
      const { error } = await admin.from('drive_credentials').upsert({ user_id: stateRow.user_id, google_email: profile.email, refresh_token_ciphertext: encrypted.ciphertext, token_iv: encrypted.iv, connected_at: new Date().toISOString() })
      if (error) throw error
      return Response.redirect(`${appUrl}/?drive=connected`, 302)
    }
    if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405)
    const { user, client } = await requireUser(req)
    const body = await req.json()
    const { action } = body
    if (action === 'start') {
      const state = b64(crypto.getRandomValues(new Uint8Array(32))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','')
      const { error } = await admin.from('drive_oauth_states').insert({ state, user_id: user.id, expires_at: new Date(Date.now() + 10 * 60_000).toISOString() })
      if (error) throw error
      const params = new URLSearchParams({ client_id: clientId, redirect_uri: callbackUrl, response_type: 'code', scope: 'openid email https://www.googleapis.com/auth/drive.appdata', access_type: 'offline', prompt: 'consent', state })
      return json({ url: `https://accounts.google.com/o/oauth2/v2/auth?${params}` })
    }
    if (action === 'status') {
      const { data } = await admin.from('drive_credentials').select('google_email,connected_at').eq('user_id', user.id).maybeSingle()
      return json({ connected: !!data, email: data?.google_email ?? null, connectedAt: data?.connected_at ?? null })
    }
    if (action === 'disconnect') {
      const { error } = await admin.from('drive_credentials').delete().eq('user_id', user.id); if (error) throw error
      return json({ disconnected: true })
    }
    if (action === 'backup') {
      const { data: store, error: storeError } = await client.from('stores').select('id,name,currency,country').eq('owner_id', user.id).single()
      if (storeError) throw storeError
      const { accessToken, email } = await tokensFor(user.id)
      const [clients, purchases, payments] = await Promise.all([
        client.from('clients').select('*').eq('store_id', store.id), client.from('purchases').select('*').eq('store_id', store.id), client.from('payments').select('*').eq('store_id', store.id),
      ])
      for (const result of [clients,purchases,payments]) if (result.error) throw result.error
      const snapshot = { format: 'BOOK-backup', version: 1, exportedAt: new Date().toISOString(), googleAccount: email, store, clients: clients.data, purchases: purchases.data, payments: payments.data }
      const content = JSON.stringify(snapshot)
      const metadata = { name: `BOOK-${new Date().toISOString().slice(0,10)}-${crypto.randomUUID()}.json`, mimeType: 'application/json', parents: ['appDataFolder'], appProperties: { bookBackup: 'true', version: '1', storeId: store.id } }
      const boundary = `book_${crypto.randomUUID()}`
      const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${content}\r\n--${boundary}--`
      const response = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,createdTime', { method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': `multipart/related; boundary=${boundary}` }, body })
      const file = await response.json(); if (!response.ok) throw new Error('Google Drive no confirmó el almacenamiento del respaldo')
      const { error: logError } = await admin.from('backups').insert({ store_id: store.id, user_id: user.id, google_file_id: file.id, backup_at: file.createdTime, status: 'success', size_bytes: Number(file.size || new TextEncoder().encode(content).length), version: 1 })
      if (logError) throw logError
      return json({ success: true, file, clients: clients.data?.length ?? 0, purchases: purchases.data?.length ?? 0, payments: payments.data?.length ?? 0 })
    }
    if (action === 'list') {
      const { data: store, error } = await client.from('stores').select('id').eq('owner_id',user.id).single(); if (error) throw error
      const { accessToken } = await tokensFor(user.id)
      const q = encodeURIComponent("'appDataFolder' in parents and trashed = false and appProperties has { key='bookBackup' and value='true' }")
      const response = await driveFetch(`files?q=${q}&spaces=appDataFolder&orderBy=createdTime%20desc&pageSize=100&fields=files(id,name,size,createdTime,appProperties)`,accessToken)
      const result = await response.json(); if (!response.ok) throw new Error('No se pudieron consultar los respaldos de Drive')
      return json({ files: (result.files || []).filter((f: any) => f.appProperties?.storeId === store.id) })
    }
    if (action === 'download') {
      const fileId = String(body.fileId || '')
      if (!fileId) return json({ error: 'Falta fileId' }, 400)
      const { data: store, error } = await client.from('stores').select('id').eq('owner_id',user.id).single(); if (error) throw error
      const { accessToken } = await tokensFor(user.id)
      const metadataResponse = await driveFetch(`files/${encodeURIComponent(fileId)}?fields=id,appProperties`, accessToken)
      const metadata = await metadataResponse.json()
      if (!metadataResponse.ok || metadata.appProperties?.bookBackup !== 'true' || metadata.appProperties?.storeId !== store.id) throw new Error('Respaldo no válido para esta tienda')
      const response = await driveFetch(`files/${encodeURIComponent(fileId)}?alt=media`, accessToken)
      if (!response.ok) throw new Error('No se pudo descargar el archivo de Drive')
      const snapshot = await response.json()
      if (snapshot.format !== 'BOOK-backup' || snapshot.store?.id !== store.id) throw new Error('El contenido del archivo no es un respaldo válido')
      return json(snapshot)
    }
    if (action === 'restore') {
      const fileId = String(body.fileId || '')
      if (!fileId) return json({ error: 'Falta fileId' }, 400)
      const { data: store, error } = await client.from('stores').select('id').eq('owner_id',user.id).single(); if (error) throw error
      const { accessToken } = await tokensFor(user.id)
      const response = await driveFetch(`files/${encodeURIComponent(fileId)}?alt=media`,accessToken)
      if (!response.ok) throw new Error('No se pudo descargar el respaldo seleccionado')
      const snapshot = await response.json()
      if (snapshot.format !== 'BOOK-backup' || snapshot.version !== 1 || snapshot.store?.id !== store.id || !Array.isArray(snapshot.clients) || !Array.isArray(snapshot.purchases) || !Array.isArray(snapshot.payments)) throw new Error('El archivo no es un respaldo BOOK válido para esta tienda')
      const { data: restored, error: restoreError } = await client.rpc('restore_store_backup',{ p_store_id: store.id, p_store_name: snapshot.store.name, p_clients: snapshot.clients, p_purchases: snapshot.purchases, p_payments: snapshot.payments })
      if (restoreError) throw restoreError
      return json({ success: true, restored, exportedAt: snapshot.exportedAt })
    }
    return json({ error: 'Acción no reconocida' }, 400)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error inesperado'
    return json({ error: message }, 400)
  }
})
