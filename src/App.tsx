import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, ArrowDownLeft, ArrowUpRight, Bell, BookOpen, ChevronDown, CircleDollarSign, Cloud, Download, FileClock, LayoutDashboard, LogOut, Menu, Plus, Search, Settings, ShieldCheck, Smartphone, UserRound, Users, Wallet, X } from 'lucide-react'
import { addRemoteClient, addRemoteMovement, loadRemote, supabase, updateRemoteClient, updateRemoteStoreDetails } from './backend'
import type { BookData, Client, Movement } from './types'
import { calculateBalance, isValidCopAmount } from './domain'

const KEY = 'book-data-v1'
const blank: BookData = { clients: [], movements: [], shopName: '', shopAddress: '', shopCity: '', shopPhone: '', adminName: '', setupComplete: false }
const money = (n: number) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n)
const dateLabel = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' })
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}` }
const uid = () => crypto.randomUUID()
const balanceOf = calculateBalance
const fullName = (c: Client) => `${c.name} ${c.lastName}`.trim()
const sameData = (a: BookData, b: BookData) => {
  if (a.clients.length !== b.clients.length || a.movements.length !== b.movements.length) return false
  const clients = (x: BookData) => [...x.clients].map(c => `${c.id}|${c.name}|${c.lastName}|${c.phone}|${c.active}|${Date.parse(c.createdAt)}`).sort().join('\n')
  const movements = (x: BookData) => [...x.movements].map(m => `${m.id}|${m.clientId}|${m.kind}|${m.amount}|${m.date}|${m.note}|${Date.parse(m.createdAt)}`).sort().join('\n')
  return clients(a) === clients(b) && movements(a) === movements(b)
}

type ModalKind = 'client' | 'edit' | 'purchase' | 'payment' | 'settle' | 'auth' | 'reset' | 'store' | null
type Page = 'Inicio' | 'Clientes' | 'Cartera' | 'Historial' | 'Respaldos' | 'Configuración'

export default function App() {
  const [data, setData] = useState<BookData>(() => { try { return JSON.parse(localStorage.getItem(KEY) || 'null') ?? blank } catch { return blank } })
  const [page, setPage] = useState<Page>('Inicio')
  const [modal, setModal] = useState<ModalKind>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('Todos')
  const [clientSort, setClientSort] = useState('name')
  const [historyQuery, setHistoryQuery] = useState('')
  const [historyFrom, setHistoryFrom] = useState('')
  const [historyTo, setHistoryTo] = useState('')
  const [toast, setToast] = useState('')
  const [busy, setBusy] = useState(false)
  const [connected, setConnected] = useState(false)
  const [syncBlocked, setSyncBlocked] = useState(false)
  const [sessionEmail, setSessionEmail] = useState('')
  const [backupAt, setBackupAt] = useState(localStorage.getItem('book-drive-backup-at') || '')
  const [driveConnected, setDriveConnected] = useState(false)
  const [driveEmail, setDriveEmail] = useState('')
  const [driveFiles, setDriveFiles] = useState<any[]>([])
  const backupTimer = useRef<number | undefined>(undefined)
  const [mobileOpen, setMobileOpen] = useState(false)

  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(data)) }, [data])
  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(({ data: d }) => { setConnected(!!d.session); setSessionEmail(d.session?.user.email ?? '') })
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => { setConnected(!!session); setSessionEmail(session?.user.email ?? ''); if (event === 'PASSWORD_RECOVERY') setModal('reset') })
    return () => listener.subscription.unsubscribe()
  }, [])
  useEffect(() => {
    const db = supabase
    if (!db) return
    if (!connected) { setSyncBlocked(false); return }
    setSyncBlocked(true)
    loadRemote().then(remote => {
      if (!remote) return
      const hasLocalRecords = data.clients.length > 0 || data.movements.length > 0 || data.setupComplete
      const hasRemoteRecords = remote.clients.length > 0 || remote.movements.length > 0
      void db.auth.getUser().then(async ({ data: userData }) => {
        const userId = userData.user?.id
        if (!userId) return
        const marker = `book-migration-${userId}`
        const resuming = localStorage.getItem(marker) === 'pending'
        if (hasLocalRecords && hasRemoteRecords && !resuming && sameData(data, remote)) {
          if (data.setupComplete && !remote.setupComplete) await updateRemoteStoreDetails(data)
          const merged = data.setupComplete && !remote.setupComplete ? { ...remote, ...data } : remote
          setData(merged); setSyncBlocked(false); if (!merged.setupComplete) setModal('store'); return
        }
        if (hasLocalRecords && hasRemoteRecords && !resuming) {
          setSyncBlocked(true)
          notify('Hay datos locales y en Supabase. Se protegieron ambos conjuntos; cierra sesión y descarga una copia antes de decidir cómo conciliarlos.')
          return
        }
        if (hasLocalRecords && (!hasRemoteRecords || resuming)) {
          setSyncBlocked(true); localStorage.setItem(marker, 'pending')
          try {
            for (const c of data.clients) await addRemoteClient(c)
            for (const m of [...data.movements].sort((a,b) => a.createdAt.localeCompare(b.createdAt))) await addRemoteMovement(m)
            if (data.shopName.trim() && data.shopAddress.trim() && data.shopCity.trim() && data.shopPhone.trim() && data.adminName.trim()) await updateRemoteStoreDetails(data)
            const migrated = await loadRemote()
            if (migrated) { setData(migrated); if (!migrated.setupComplete) setModal('store') }
            localStorage.removeItem(marker); setSyncBlocked(false); notify('Datos locales migrados a Supabase correctamente.')
          } catch (e: any) { setSyncBlocked(true); notify(`Migración pausada sin perder la copia local; vuelve a iniciar sesión para reintentar. ${e.message || e}`) }
          return
        }
        setData(remote); setSyncBlocked(false); if (!remote.setupComplete) setModal('store')
      })
    }).catch(e => notify(String(e.message || e)))
  }, [connected])
  useEffect(() => {
    if (!connected || !supabase) { setDriveConnected(false); setDriveEmail(''); return }
    supabase.functions.invoke('google-drive', { body: { action: 'status' } }).then(({ data: result }) => {
      setDriveConnected(!!result?.connected); setDriveEmail(result?.email || '')
      if (result?.connected) refreshDriveFiles().catch(e => notify(`No se pudo cargar el historial de Drive: ${e.message || e}`))
    }).catch(() => setDriveConnected(false))
    const driveResult = new URLSearchParams(location.search).get('drive')
    if (driveResult) { notify(driveResult === 'connected' ? 'Google Drive conectado correctamente.' : 'Conexión de Google Drive cancelada.'); history.replaceState({}, '', location.pathname) }
  }, [connected])
  function notify(message: string) { setToast(message); window.setTimeout(() => setToast(''), 3400) }

  async function refreshDriveFiles() {
    if (!supabase) return
    const { data: result, error } = await supabase.functions.invoke('google-drive', { body: { action: 'list' } })
    if (error) throw error
    const files = result?.files || []; setDriveFiles(files)
    if (files[0]?.createdTime) { setBackupAt(files[0].createdTime); localStorage.setItem('book-drive-backup-at', files[0].createdTime) }
  }
  async function connectDrive() {
    if (!supabase || !connected) return setModal('auth')
    setBusy(true)
    try { const { data: result, error } = await supabase.functions.invoke('google-drive', { body: { action: 'start' } }); if (error) throw error; if (!result?.url) throw new Error('No se pudo iniciar OAuth'); location.assign(result.url) }
    catch (e: any) { notify(`No se pudo conectar Google Drive: ${e.message || e}`); setBusy(false) }
  }
  async function runDriveBackup() {
    if (!connected || !driveConnected || !supabase) return connectDrive()
    setBusy(true)
    try {
      const { data: result, error } = await supabase.functions.invoke('google-drive', { body: { action: 'backup' } })
      if (error || !result?.success) throw error || new Error(result?.error || 'Drive no confirmó el respaldo')
      const time = new Date().toISOString(); setBackupAt(time); localStorage.setItem('book-drive-backup-at', time); await refreshDriveFiles()
      notify(`Respaldo confirmado en Google Drive · ${result.clients} clientes, ${result.purchases} compras y ${result.payments} pagos.`)
    } catch (e: any) { notify(`La operación se guardó, pero el respaldo falló. Reintenta desde Respaldos. ${e.message || e}`) } finally { setBusy(false) }
  }
  function scheduleDriveBackup() {
    if (!driveConnected) return
    window.clearTimeout(backupTimer.current)
    backupTimer.current = window.setTimeout(() => { void runDriveBackup() }, 2500)
  }
  async function restoreDriveFile(file: any) {
    if (!supabase || !confirm(`Esto reemplazará la información de la tienda por el respaldo del ${new Date(file.createdTime).toLocaleString('es-CO')}. ¿Continuar?`)) return
    setBusy(true)
    try {
      const { data: result, error } = await supabase.functions.invoke('google-drive', { body: { action: 'restore', fileId: file.id } })
      if (error || !result?.success) throw error || new Error(result?.error || 'No se confirmó la restauración')
      const remote = await loadRemote(); if (remote) setData(remote)
      notify(`Información restaurada: ${result.restored.clients} clientes, ${result.restored.purchases} compras y ${result.restored.payments} pagos.`)
    } catch (e: any) { notify(`No se restauró el respaldo: ${e.message || e}`) } finally { setBusy(false) }
  }

  const clients = data.clients
  const activeClients = clients.filter(c => c.active)
  const balances = useMemo(() => Object.fromEntries(clients.map(c => [c.id, balanceOf(c.id, data.movements)])) as Record<string, number>, [clients, data.movements])
  const debtClients = clients.filter(c => (balances[c.id] ?? 0) > 0)
  const totalDebt = debtClients.reduce((s, c) => s + balances[c.id], 0)
  const totalPurchases = data.movements.filter(m => m.kind === 'purchase').reduce((s, m) => s + m.amount, 0)
  const totalPayments = data.movements.filter(m => m.kind === 'payment').reduce((s, m) => s + m.amount, 0)
  const recent = [...data.movements].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6)
  const filteredHistory = [...data.movements].filter(m => {
    const client = clients.find(c => c.id === m.clientId)
    const textMatch = !historyQuery || `${client?.name ?? ''} ${client?.lastName ?? ''} ${client?.phone ?? ''} ${m.note}`.toLowerCase().includes(historyQuery.toLowerCase())
    return textMatch && (!historyFrom || m.date >= historyFrom) && (!historyTo || m.date <= historyTo)
  }).sort((a,b) => b.createdAt.localeCompare(a.createdAt))
  const shown = clients.filter(c => {
    const matches = `${c.name} ${c.lastName} ${c.phone}`.toLowerCase().includes(query.toLowerCase())
    const status = filter === 'Activos' ? c.active : filter === 'Inactivos' ? !c.active : filter === 'Con deuda' ? balances[c.id] > 0 : filter === 'Sin deuda' ? balances[c.id] === 0 : true
    return matches && status
  }).sort((a, b) => clientSort === 'debt-desc' ? balances[b.id] - balances[a.id] : clientSort === 'debt-asc' ? balances[a.id] - balances[b.id] : clientSort === 'newest' ? Date.parse(b.createdAt) - Date.parse(a.createdAt) : fullName(a).localeCompare(fullName(b), 'es'))

  async function addClient(form: FormData) {
    if (connected && syncBlocked) return notify('Espera a que BOOK termine de sincronizar los datos antes de registrar movimientos.')
    const client: Client = { id: uid(), name: String(form.get('name')).trim(), lastName: String(form.get('lastName')).trim(), phone: String(form.get('phone')).trim(), createdAt: new Date().toISOString(), active: true }
    if (!client.name) return
    if (client.phone && clients.some(c => c.phone.replace(/\D/g, '') === client.phone.replace(/\D/g, ''))) { if (!confirm('Ya existe un cliente con ese teléfono. ¿Deseas registrar este cliente de todos modos?')) return }
    setBusy(true)
    try { if (connected) await addRemoteClient(client); setData(d => ({ ...d, clients: [client, ...d.clients] })); notify('Cliente guardado correctamente.'); setModal(null) }
    catch (e: any) { notify(`No se guardó el cliente: ${e.message || e}`) } finally { setBusy(false) }
  }

  async function editClient(form: FormData, clientId: string) {
    if (connected && syncBlocked) return notify('Espera a que BOOK termine de sincronizar los datos.')
    const original = clients.find(c => c.id === clientId); if (!original) return
    const updated: Client = { ...original, name: String(form.get('name')).trim(), lastName: String(form.get('lastName')).trim(), phone: String(form.get('phone')).trim() }
    if (!updated.name) return
    if (updated.phone && clients.some(c => c.id !== clientId && c.phone.replace(/\D/g,'') === updated.phone.replace(/\D/g,''))) { if (!confirm('Ya existe un cliente con ese teléfono. ¿Guardar de todos modos?')) return }
    setBusy(true)
    try { if (connected) await updateRemoteClient(updated); setData(d => ({ ...d, clients: d.clients.map(c => c.id === clientId ? updated : c) })); setModal(null); notify('Datos del cliente actualizados.') }
    catch (e: any) { notify(`No se actualizó el cliente: ${e.message || e}`) } finally { setBusy(false) }
  }

  async function addMovement(form: FormData, kind: 'purchase' | 'payment', clientId: string) {
    if (connected && syncBlocked) return notify('Espera a que BOOK termine de sincronizar los datos.')
    const client = clients.find(c => c.id === clientId); const amount = Number(form.get('amount'))
    if (!client || !isValidCopAmount(amount)) return notify('Ingresa un valor entero positivo válido en pesos colombianos.')
    const balance = balances[clientId] ?? 0
    if (kind === 'payment' && amount > balance) return notify(`El abono no puede superar la deuda de ${money(balance)}.`)
    const movement: Movement = { id: uid(), clientId, kind, amount, date: String(form.get('date') || today()), note: String(form.get('note') || '').trim(), createdAt: new Date().toISOString() }
    setBusy(true)
    try { if (connected) await addRemoteMovement(movement); setData(d => ({ ...d, movements: [movement, ...d.movements] })); notify(kind === 'purchase' ? 'Compra registrada correctamente.' : 'Abono registrado correctamente.'); setModal(null); scheduleDriveBackup() }
    catch (e: any) { notify(`No se guardó el movimiento: ${e.message || e}`) } finally { setBusy(false) }
  }

  async function settle(clientId: string) {
    if (connected && syncBlocked) return notify('Espera a que BOOK termine de sincronizar los datos.')
    const balance = balances[clientId] ?? 0
    if (!balance) return notify('Este cliente no tiene deuda pendiente.')
    const client = clients.find(c => c.id === clientId)!
    if (!confirm(`¿Registrar el pago total de ${money(balance)} para ${fullName(client)}?`)) return
    const movement: Movement = { id: uid(), clientId, kind: 'payment', amount: balance, date: today(), note: 'Liquidación total', createdAt: new Date().toISOString() }
    setBusy(true)
    try { if (connected) await addRemoteMovement(movement); setData(d => ({ ...d, movements: [movement, ...d.movements] })); setModal(null); notify('Deuda liquidada. El historial se conservó.'); scheduleDriveBackup() }
    catch (e: any) { notify(`No se registró el pago: ${e.message || e}`) } finally { setBusy(false) }
  }

  function share(client: Client) {
    if (!client.phone) return notify('Agrega un teléfono al cliente para compartir por WhatsApp.')
    const purchases = data.movements.filter(m => m.clientId === client.id && m.kind === 'purchase').reduce((s, m) => s + m.amount, 0)
    const payments = data.movements.filter(m => m.clientId === client.id && m.kind === 'payment').reduce((s, m) => s + m.amount, 0)
    const message = `Hola, ${fullName(client)}.\n\nTe compartimos tu estado de cuenta de nuestra tienda ${data.shopName || 'BOOK'}:\n\nTotal de compras: ${money(purchases)}.\nAbonos realizados: ${money(payments)}.\nSaldo pendiente: ${money(balances[client.id] ?? 0)}.\n\nGracias por tu confianza. ¡Estamos para servirte!`
    let phone = client.phone.replace(/\D/g, ''); if (phone.startsWith('00')) phone = phone.slice(2); if (phone.length === 10) phone = `57${phone}`
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer')
  }

  async function login(form: FormData) {
    if (!supabase) return notify('Configura Supabase en .env para habilitar cuentas seguras en la nube.')
    setBusy(true); const email = String(form.get('email')); const password = String(form.get('password'))
    const result = form.get('mode') === 'signup' ? await supabase.auth.signUp({ email, password }) : await supabase.auth.signInWithPassword({ email, password })
    setBusy(false); if (result.error) notify(result.error.message); else { notify(result.data.session ? 'Sesión iniciada.' : 'Revisa tu correo para verificar la cuenta.'); if (result.data.session) setModal(null) }
  }
  async function recoverPassword(email: string) {
    if (!supabase || !email) return notify('Escribe tu correo electrónico para recuperar la contraseña.')
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: new URL(import.meta.env.BASE_URL, location.href).href })
    notify(error ? error.message : 'Enviamos un enlace de recuperación a tu correo.')
  }
  async function resetPassword(form: FormData) {
    const password = String(form.get('password')); const confirmation = String(form.get('confirmation'))
    if (password.length < 8 || password !== confirmation) return notify('Confirma que ambas contraseñas coincidan y tengan al menos 8 caracteres.')
    if (!supabase) return
    setBusy(true); const { error } = await supabase.auth.updateUser({ password }); setBusy(false)
    if (error) notify(error.message); else { setModal(null); notify('Contraseña actualizada correctamente.') }
  }
  async function saveStoreDetails(form: FormData) {
    const details = {
      shopName: String(form.get('shopName') || '').trim(),
      shopAddress: String(form.get('shopAddress') || '').trim(),
      shopCity: String(form.get('shopCity') || '').trim(),
      shopPhone: String(form.get('shopPhone') || '').trim(),
      adminName: String(form.get('adminName') || '').trim(),
    }
    if (Object.values(details).some(value => !value)) return notify('Completa todos los datos requeridos de la tienda.')
    if (connected && syncBlocked) return notify('Espera a que BOOK termine de sincronizar los datos.')
    setBusy(true)
    try {
      if (connected) await updateRemoteStoreDetails(details)
      setData(current => ({ ...current, ...details, setupComplete: true }))
      setModal(null); notify('Datos de la tienda guardados correctamente.')
    } catch (error: any) { notify(`No se guardaron los datos de la tienda: ${error.message || error}`) }
    finally { setBusy(false) }
  }

  function exportBackup() {
    const payload = { format: 'BOOK-backup', version: 1, exportedAt: new Date().toISOString(), data }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `book-respaldo-${today()}.json`; a.click(); URL.revokeObjectURL(url)
    notify('Respaldo JSON descargado en este dispositivo.')
  }
  function importBackup(file?: File) {
    if (!file) return
    if (connected) { notify('Cierra sesión para restaurar una copia local; para Supabase, usa Restaurar en el historial de Google Drive.'); return }
    const reader = new FileReader(); reader.onload = () => { try { const parsed = JSON.parse(String(reader.result)); if (parsed.format !== 'BOOK-backup' || !Array.isArray(parsed.data?.clients) || !Array.isArray(parsed.data?.movements)) throw new Error('Formato de respaldo inválido.'); if (!confirm('La restauración reemplazará los datos locales actuales. ¿Continuar?')) return; setData(parsed.data); notify('Respaldo restaurado correctamente.') } catch (e: any) { notify(e.message || 'No se pudo leer el respaldo.') } }; reader.readAsText(file)
  }

  const navItems: { name: Page; icon: any }[] = [{ name: 'Inicio', icon: LayoutDashboard }, { name: 'Clientes', icon: Users }, { name: 'Cartera', icon: Wallet }, { name: 'Historial', icon: FileClock }, { name: 'Respaldos', icon: Cloud }, { name: 'Configuración', icon: Settings }]
  const openClient = (id: string) => { setSelected(id); setPage('Clientes') }

  return <div className="app-shell">
    <aside className={`sidebar ${mobileOpen ? 'open' : ''}`}>
      <div className="brand"><div className="brand-mark"><BookOpen size={21} strokeWidth={2.4}/></div><div><b>BOOK</b><small>Tus cuentas claras</small></div><button className="close-mobile" onClick={() => setMobileOpen(false)}><X size={18}/></button></div>
      <div className="store-switch"><div className="store-avatar">{(data.shopName || 'M').slice(0,1).toUpperCase()}</div><div className="store-copy"><b>{data.shopName || 'Mi tienda'}</b><small>{connected ? 'Sincronizado' : 'Modo en este dispositivo'}</small></div><ChevronDown size={16} /></div>
      <div className="nav-label">MENÚ PRINCIPAL</div>
      <nav>{navItems.map(item => <button key={item.name} className={`nav-item ${page === item.name ? 'active' : ''}`} onClick={() => { setPage(item.name); setSelected(null); setMobileOpen(false) }}><item.icon size={18}/><span>{item.name}</span>{item.name === 'Cartera' && debtClients.length > 0 && <i>{debtClients.length}</i>}</button>)}</nav>
      <div className="sidebar-bottom"><div className="help-box"><div className="help-icon"><ShieldCheck size={17}/></div><b>Tu negocio, al día</b><span>Registra cada movimiento y mantén tus cuentas claras.</span></div><button className="profile" onClick={() => setModal('auth')}><div className="profile-avatar"><UserRound size={17}/></div><div><b>{sessionEmail || 'Propietario'}</b><small>{connected ? 'Cuenta conectada' : 'Conecta tu cuenta'}</small></div><Settings size={16}/></button></div>
    </aside>
    {mobileOpen && <button className="scrim" onClick={() => setMobileOpen(false)} aria-label="Cerrar menú"/>}
    <main className="main-area">
      <header className="topbar"><button className="mobile-menu" onClick={() => setMobileOpen(true)}><Menu size={20}/></button><div className="breadcrumb">{page === 'Inicio' ? 'Panel principal' : page}<span> / </span><b>{selected ? 'Estado de cuenta' : page === 'Inicio' ? 'Resumen' : 'Gestión'}</b></div><div className="top-actions"><div className={`cloud-status ${connected ? 'online' : ''}`}><span className="status-dot"/>{connected ? 'Conectado' : 'Solo este dispositivo'}</div><button className="icon-button" title="Notificaciones"><Bell size={18}/><i/></button><div className="top-avatar">{sessionEmail ? sessionEmail[0].toUpperCase() : 'B'}</div></div></header>
      <div className="content">
        {page === 'Inicio' && <>
          <div className="welcome-row"><div><div className="eyebrow">{new Date().toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div><h1>Buenos días 👋</h1><p>Este es el resumen de tu negocio. ¡Que tengas un gran día!</p></div><button className="button primary" onClick={() => setModal('purchase')}><Plus size={17}/> Nueva compra</button></div>
          {!connected && <div className="notice"><div><Cloud size={18}/></div><span><b>Datos guardados en este dispositivo.</b> Inicia sesión y configura Supabase para sincronizarlos de forma segura.</span><button onClick={() => setModal('auth')}>Conectar cuenta <ArrowUpRight size={15}/></button></div>}
          {connected && syncBlocked && <div className="notice"><div><ShieldCheck size={18}/></div><span><b>Sincronización protegida.</b> BOOK pausó las operaciones para no mezclar datos locales y en la nube. Descarga una copia o cierra sesión para conciliar las cuentas.</span><button onClick={() => setPage('Respaldos')}>Ver respaldos <ArrowUpRight size={15}/></button></div>}
          <section className="metrics-grid"><Metric icon={<Users/>} label="Clientes registrados" value={String(clients.length)} sub={`${activeClients.length} activos`} tone="blue"/><Metric icon={<CircleDollarSign/>} label="Clientes con deuda" value={String(debtClients.length)} sub={`${Math.max(0, clients.length - debtClients.length)} sin deuda`} tone="amber"/><Metric icon={<ArrowUpRight/>} label="Compras a crédito" value={money(totalPurchases)} sub="Acumulado histórico" tone="violet"/><Metric icon={<Wallet/>} label="Cartera pendiente" value={money(totalDebt)} sub="Saldo por cobrar" tone="green" featured/></section>
          <section className="quick-row"><div><span className="section-kicker">ACCESOS RÁPIDOS</span><h2>¿Qué necesitas hacer?</h2></div><div className="quick-actions"><button onClick={() => setModal('client')}><span className="quick-icon q-blue"><Plus/></span><span><b>Nuevo cliente</b><small>Agregar a tu cartera</small></span><ArrowUpRight size={15}/></button><button onClick={() => setModal('purchase')}><span className="quick-icon q-purple"><ArrowUpRight/></span><span><b>Registrar compra</b><small>Anotar un crédito</small></span><ArrowUpRight size={15}/></button><button onClick={() => setModal('payment')}><span className="quick-icon q-green"><ArrowDownLeft/></span><span><b>Registrar abono</b><small>Recibir un pago</small></span><ArrowUpRight size={15}/></button></div></section>
          <div className="dashboard-columns"><section className="panel"><div className="panel-head"><div><span className="section-kicker">ACTIVIDAD RECIENTE</span><h2>Últimos movimientos</h2></div><button className="text-link" onClick={() => setPage('Historial')}>Ver historial <ArrowUpRight size={14}/></button></div><MovementList movements={recent} clients={clients} onClick={openClient}/>{recent.length === 0 && <Empty icon={<Activity/>} text="Aún no hay movimientos" hint="Al registrar una compra o un pago, aparecerá aquí."/>}</section>
            <section className="panel"><div className="panel-head"><div><span className="section-kicker">SEGUIMIENTO</span><h2>Clientes con saldo</h2></div><button className="text-link" onClick={() => setPage('Cartera')}>Ver cartera <ArrowUpRight size={14}/></button></div>{debtClients.slice(0, 5).map(c => <button className="debt-row" key={c.id} onClick={() => openClient(c.id)}><Avatar client={c}/><span className="debt-name"><b>{fullName(c)}</b><small>{c.phone || 'Sin teléfono'}</small></span><b className="debt-value">{money(balances[c.id])}</b></button>)}{debtClients.length === 0 && <Empty icon={<Wallet/>} text="¡Cartera al día!" hint="No tienes clientes con saldo pendiente."/>}</section></div>
          <div className="bottom-stats"><div><span className="stat-mark green"><ArrowDownLeft/></span><div><small>Total recibido en abonos</small><b>{money(totalPayments)}</b></div><span className="stat-caption">Pagos registrados</span></div><div><span className="stat-mark blue"><UserRound/></span><div><small>Clientes sin deuda</small><b>{Math.max(0, clients.length - debtClients.length)}</b></div><span className="stat-caption">Cuentas al día</span></div><div><span className="stat-mark orange"><Activity/></span><div><small>Movimientos registrados</small><b>{data.movements.length}</b></div><span className="stat-caption">Historial completo</span></div></div>
        </>}
        {page === 'Clientes' && <>
          {selected ? <ClientDetail client={clients.find(c => c.id === selected)} movements={data.movements.filter(m => m.clientId === selected).sort((a,b) => b.createdAt.localeCompare(a.createdAt))} balance={balances[selected] ?? 0} onBack={() => setSelected(null)} onEdit={() => setModal('edit')} onToggle={async () => { if (connected && syncBlocked) return notify('Espera a que BOOK termine de sincronizar los datos.'); const c = clients.find(x => x.id === selected); if (!c) return; const updated = { ...c, active: !c.active }; try { if (connected) await updateRemoteClient(updated); setData(d => ({ ...d, clients: d.clients.map(x => x.id === selected ? updated : x) })); notify(updated.active ? 'Cliente activado.' : 'Cliente inactivado; su historial se conserva.') } catch (e: any) { notify(e.message || 'No se pudo actualizar el estado.') } }} onPurchase={() => setModal('purchase')} onPayment={() => setModal('payment')} onSettle={() => setModal('settle')} onShare={share}/> : <><PageTitle eyebrow="DIRECTORIO" title="Clientes" subtitle="Administra tus clientes y consulta sus estados de cuenta." action={<button className="button primary" onClick={() => setModal('client')}><Plus size={17}/> Nuevo cliente</button>}/><div className="table-panel"><div className="table-tools"><div className="searchbox"><Search size={17}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Buscar por nombre o teléfono..."/></div><select value={filter} onChange={e => setFilter(e.target.value)}><option>Todos</option><option>Activos</option><option>Inactivos</option><option>Con deuda</option><option>Sin deuda</option></select><select aria-label="Ordenar clientes" value={clientSort} onChange={e => setClientSort(e.target.value)}><option value="name">Nombre A–Z</option><option value="debt-desc">Mayor deuda</option><option value="debt-asc">Menor deuda</option><option value="newest">Más recientes</option></select></div><ClientTable clients={shown} balances={balances} onOpen={openClient} onShare={share}/>{shown.length === 0 && <Empty icon={<Users/>} text="No encontramos clientes" hint="Ajusta los filtros o registra un nuevo cliente."/>}</div></>}
        </>}
        {page === 'Cartera' && <><PageTitle eyebrow="CUENTAS POR COBRAR" title="Cartera" subtitle="Consulta saldos pendientes y haz seguimiento a tus cuentas."/><div className="portfolio-summary"><div><small>Saldo total pendiente</small><b>{money(totalDebt)}</b><span>{debtClients.length} clientes con deuda</span></div><div><small>Clientes sin deuda</small><b>{clients.length - debtClients.length}</b><span>Historial conservado</span></div><div><small>Abonos recibidos</small><b>{money(totalPayments)}</b><span>Acumulado histórico</span></div></div><div className="table-panel"><div className="table-tools"><div className="searchbox"><Search size={17}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Buscar en cartera..."/></div><select aria-label="Ordenar cartera" value={clientSort} onChange={e => setClientSort(e.target.value)}><option value="debt-desc">Mayor deuda</option><option value="debt-asc">Menor deuda</option><option value="name">Nombre A–Z</option><option value="newest">Más recientes</option></select></div><ClientTable clients={shown.filter(c => balances[c.id] > 0)} balances={balances} onOpen={openClient} onShare={share}/></div></>}
        {page === 'Historial' && <><PageTitle eyebrow="REGISTRO FINANCIERO" title="Historial de movimientos" subtitle="Compras a crédito y pagos registrados en tu tienda."/><div className="table-panel"><div className="table-tools history-tools"><div className="searchbox"><Search size={17}/><input value={historyQuery} onChange={e => setHistoryQuery(e.target.value)} placeholder="Buscar cliente o observación..."/></div><label>Desde<input aria-label="Fecha inicial" type="date" value={historyFrom} onChange={e => setHistoryFrom(e.target.value)}/></label><label>Hasta<input aria-label="Fecha final" type="date" value={historyTo} onChange={e => setHistoryTo(e.target.value)}/></label></div><MovementList movements={filteredHistory} clients={clients} onClick={openClient}/>{!filteredHistory.length && <Empty icon={<FileClock/>} text="No hay movimientos con estos filtros" hint="Cambia el cliente o el rango de fechas."/>}</div></>}
        {page === 'Respaldos' && <><PageTitle eyebrow="SEGURIDAD DE TU INFORMACIÓN" title="Respaldos" subtitle="Crea y restaura copias de tus datos."/><div className="backup-hero"><div className="backup-orb"><Cloud size={30}/></div><div><span className="section-kicker">GOOGLE DRIVE · {driveConnected ? 'CONECTADO' : 'NO CONECTADO'}</span><h2>{driveConnected ? 'Tu Drive está listo para respaldar' : 'Conecta tu Google Drive'}</h2><p>{driveConnected ? `Cuenta: ${driveEmail}` : connected ? 'Autoriza acceso limitado a appDataFolder para crear copias privadas.' : 'Inicia sesión en BOOK y configura OAuth para habilitar respaldos en la nube.'}</p><span className={`backup-state ${backupAt ? 'ok' : ''}`}><i/>{backupAt ? `Último respaldo en Drive: ${new Date(backupAt).toLocaleString('es-CO')}` : 'Aún no hay respaldos en Google Drive'}</span></div><button className="button primary" disabled={busy} onClick={driveConnected ? runDriveBackup : connectDrive}>{driveConnected ? <><Cloud size={16}/> Respaldar ahora</> : 'Conectar Google Drive'}</button></div><div className="backup-cards"><div className="backup-card"><div className="quick-icon q-blue"><Download/></div><b>Copia descargable</b><p>Descarga clientes y movimientos en formato JSON para guardarlos localmente.</p><button className="button secondary" onClick={exportBackup}>Descargar respaldo JSON</button></div><div className="backup-card"><div className="quick-icon q-purple"><FileClock/></div><b>Restaurar desde archivo</b><p>Valida el contenido y pide confirmación antes de reemplazar datos locales.</p><label className="button secondary file-button">Seleccionar archivo<input type="file" accept="application/json,.json" onChange={e => importBackup(e.target.files?.[0])}/></label></div><div className="backup-card"><div className="quick-icon q-green"><Cloud/></div><b>Respaldo automático</b><p>{driveConnected ? 'Después de una compra, abono o liquidación, BOOK programa el respaldo.' : 'Conecta Drive y el respaldo se ejecutará después de movimientos financieros.'}</p><button className="button secondary" disabled={busy} onClick={driveConnected ? runDriveBackup : connectDrive}>{driveConnected ? 'Ejecutar ahora' : 'Configurar conexión'}</button></div></div>{driveConnected && <div className="table-panel drive-history"><div className="panel-head"><div><span className="section-kicker">GOOGLE DRIVE</span><h2>Versiones disponibles ({driveFiles.length})</h2></div><button className="text-link" onClick={() => refreshDriveFiles().catch(e => notify(e.message))}>Actualizar lista</button></div>{driveFiles.length ? driveFiles.map(file => <div className="drive-file" key={file.id}><span className="quick-icon q-blue"><FileClock/></span><div><b>{file.name}</b><small>{new Date(file.createdTime).toLocaleString('es-CO')} · {file.size ? `${Math.max(1, Math.round(Number(file.size)/1024))} KB` : 'Tamaño no disponible'}</small></div><button className="button secondary" disabled={busy} onClick={() => restoreDriveFile(file)}>Restaurar</button><button className="row-action" title="Descargar JSON" onClick={async () => { try { const { data: f, error } = await supabase!.functions.invoke('google-drive', { body: { action: 'download', fileId: file.id } }); if (error) throw error; const blob = new Blob([JSON.stringify(f, null, 2)], { type: 'application/json' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); URL.revokeObjectURL(a.href) } catch (e: any) { notify(e.message) } }}><Download size={15}/></button></div>) : <Empty icon={<Cloud/>} text="No hay versiones disponibles" hint="Al crear un respaldo, aparecerá aquí."/>}</div>}<div className="security-note"><ShieldCheck size={18}/><span><b>Seguridad:</b> el respaldo de Drive usa OAuth y appDataFolder. Sin configurar Supabase, los datos locales solo existen en este navegador y no están cifrados ni sincronizados.</span></div></>}
        {page === 'Configuración' && <><PageTitle eyebrow="PREFERENCIAS" title="Configuración" subtitle="Personaliza tu tienda y administra el acceso a tu cuenta."/><section className="panel settings-panel"><div className="setting-row"><div className="setting-icon"><BookOpen size={19}/></div><div><b>Datos del negocio</b><small>{data.setupComplete ? `${data.shopAddress} · ${data.shopCity} · ${data.adminName}` : 'Completa los datos requeridos para tu tienda.'}</small></div><button className="button secondary" onClick={() => setModal('store')}>{data.setupComplete ? 'Editar datos' : 'Registrar tienda'}</button></div><div className="setting-row"><div className="setting-icon"><ShieldCheck size={19}/></div><div><b>Cuenta BOOK</b><small>{connected ? `Sesión activa: ${sessionEmail}` : 'Inicia sesión para habilitar almacenamiento seguro en Supabase.'}</small></div>{connected ? <button className="button secondary" onClick={async () => { if (driveConnected) await supabase?.functions.invoke('google-drive', { body: { action: 'disconnect' } }); await supabase?.auth.signOut(); setConnected(false); setSessionEmail(''); setDriveConnected(false); notify('Sesión cerrada.') }}><LogOut size={15}/> Cerrar sesión</button> : <button className="button primary" onClick={() => setModal('auth')}>Iniciar sesión</button>}</div><div className="setting-row"><div className="setting-icon"><Cloud size={19}/></div><div><b>Google Drive</b><small>{driveConnected ? `Conectado: ${driveEmail}` : 'Conecta una cuenta personal para guardar respaldos privados.'}</small></div><button className="button secondary" onClick={driveConnected ? async () => { if (confirm('¿Desconectar Google Drive?')) { await supabase?.functions.invoke('google-drive', { body: { action: 'disconnect' } }); setDriveConnected(false); setDriveEmail(''); notify('Google Drive desconectado.') } } : connectDrive}>{driveConnected ? 'Desconectar' : 'Conectar Drive'}</button></div></section></>}
      </div>
    </main>
    {modal && <Modal kind={modal} clients={clients.filter(c => c.active)} client={clients.find(c => c.id === selected)} store={data} selectedId={selected} balances={balances} busy={busy} onClose={() => setModal(null)} onClient={addClient} onEdit={editClient} onMovement={addMovement} onSettle={settle} onAuth={login} onRecover={recoverPassword} onReset={resetPassword} onStoreSave={saveStoreDetails}/>}
    {toast && <div className="toast"><ShieldCheck size={17}/>{toast}</div>}
  </div>
}

function Metric({ icon, label, value, sub, tone, featured }: any) { return <div className={`metric-card ${featured ? 'featured' : ''}`}><div className={`metric-icon ${tone}`}>{icon}</div><span className="metric-label">{label}</span><strong>{value}</strong><small>{sub}</small>{featured && <div className="metric-decoration"/>}</div> }
function PageTitle({ eyebrow, title, subtitle, action }: any) { return <div className="page-title"><div><span className="section-kicker">{eyebrow}</span><h1>{title}</h1><p>{subtitle}</p></div>{action}</div> }
function Avatar({ client }: { client: Client }) { return <div className="client-avatar">{client.name[0]}{client.lastName?.[0] || ''}</div> }
function Empty({ icon, text, hint }: any) { return <div className="empty-state"><div>{icon}</div><b>{text}</b><span>{hint}</span></div> }
function MovementList({ movements, clients, onClick }: { movements: Movement[]; clients: Client[]; onClick: (id: string) => void }) { return <div className="movement-list">{movements.map(m => { const c = clients.find(x => x.id === m.clientId); if (!c) return null; return <button className="movement-row" key={m.id} onClick={() => onClick(c.id)}><span className={`movement-icon ${m.kind}`}>{m.kind === 'purchase' ? <ArrowUpRight size={17}/> : <ArrowDownLeft size={17}/>}</span><span className="movement-desc"><b>{m.kind === 'purchase' ? 'Compra a crédito' : m.note === 'Liquidación total' ? 'Liquidación total' : 'Abono recibido'}</b><small>{fullName(c)} · {dateLabel(m.date)}</small></span><b className={`movement-amount ${m.kind}`}>{m.kind === 'payment' ? '−' : '+'}{money(m.amount)}</b></button> })}</div> }
function ClientTable({ clients, balances, onOpen, onShare }: { clients: Client[]; balances: Record<string, number>; onOpen: (id: string) => void; onShare: (c: Client) => void }) { return <div className="table-scroll"><table><thead><tr><th>CLIENTE</th><th>TELÉFONO</th><th>ESTADO</th><th>SALDO PENDIENTE</th><th></th></tr></thead><tbody>{clients.map(c => <tr key={c.id}><td><button className="client-cell" onClick={() => onOpen(c.id)}><Avatar client={c}/><span><b>{fullName(c)}</b><small>Cliente desde {dateLabel(c.createdAt.slice(0,10))}</small></span></button></td><td>{c.phone || '—'}</td><td><span className={`pill ${c.active ? 'active' : 'inactive'}`}><i/>{c.active ? (balances[c.id] > 0 ? 'Con deuda' : 'Al día') : 'Inactivo'}</span></td><td className={balances[c.id] > 0 ? 'balance-cell' : 'zero-cell'}>{money(balances[c.id] ?? 0)}</td><td><button className="row-action" title="Compartir estado por WhatsApp" onClick={() => onShare(c)}><Smartphone size={16}/></button></td></tr>)}</tbody></table></div> }
function ClientDetail({ client, movements, balance, onBack, onEdit, onToggle, onPurchase, onPayment, onSettle, onShare }: any) {
  if (!client) return <div className="panel"><Empty icon={<Users/>} text="Cliente no encontrado" hint="Puede que el registro ya no esté disponible."/><button className="button secondary" onClick={onBack}>Volver</button></div>
  const purchases = movements.filter((m: Movement) => m.kind === 'purchase').reduce((s: number, m: Movement) => s + m.amount, 0); const payments = movements.filter((m: Movement) => m.kind === 'payment').reduce((s: number, m: Movement) => s + m.amount, 0)
  return <><button className="back-link" onClick={onBack}>← Volver a clientes</button><div className="client-detail-head"><Avatar client={client}/><div className="detail-name"><span className="section-kicker">ESTADO DE CUENTA</span><h1>{fullName(client)}</h1><p>{client.phone || 'Sin teléfono'} · Cliente desde {dateLabel(client.createdAt.slice(0,10))}</p></div><button className="button secondary" onClick={onEdit}>Editar</button><button className="button secondary" onClick={onToggle}>{client.active ? 'Inactivar' : 'Activar'}</button><button className="button secondary" onClick={() => onShare(client)}><Smartphone size={16}/> WhatsApp</button></div><div className="statement-stats"><div><small>Total compras</small><b>{money(purchases)}</b></div><div><small>Total abonos</small><b className="paid">{money(payments)}</b></div><div className="statement-balance"><small>Saldo pendiente</small><b>{money(balance)}</b></div></div><div className="panel statement-panel"><div className="panel-head"><div><span className="section-kicker">HISTORIAL COMPLETO</span><h2>Movimientos</h2></div><div className="detail-actions"><button className="button secondary" onClick={onPurchase}><Plus size={15}/> Nueva compra</button><button className="button secondary" onClick={onPayment}><ArrowDownLeft size={15}/> Registrar abono</button>{balance > 0 && <button className="button pay" onClick={onSettle}>Pagar deuda completa</button>}</div></div><div className="table-scroll"><table><thead><tr><th>FECHA</th><th>CONCEPTO</th><th>OBSERVACIÓN</th><th>VALOR</th></tr></thead><tbody>{movements.map((m: Movement) => <tr key={m.id}><td>{dateLabel(m.date)}</td><td>{m.kind === 'purchase' ? 'Compra a crédito' : m.note === 'Liquidación total' ? 'Liquidación total' : 'Abono'}</td><td>{m.note || '—'}</td><td className={m.kind === 'purchase' ? 'balance-cell' : 'paid'}>{m.kind === 'payment' ? '−' : '+'}{money(m.amount)}</td></tr>)}</tbody></table>{movements.length === 0 && <Empty icon={<FileClock/>} text="Sin movimientos" hint="Las compras y abonos de este cliente aparecerán aquí."/>}</div></div></>
}
function Modal({ kind, clients, client: editClient, store, selectedId, balances, busy, onClose, onClient, onEdit, onMovement, onSettle, onAuth, onRecover, onReset, onStoreSave }: any) {
  const [clientId, setClientId] = useState(selectedId || clients[0]?.id || ''); const client = clients.find((c: Client) => c.id === clientId); const balance = balances[clientId] ?? 0
  const [email, setEmail] = useState('')
  const titles: Record<string, string> = { client: 'Nuevo cliente', edit: 'Editar cliente', purchase: 'Nueva compra', payment: 'Registrar abono', settle: 'Pagar deuda completa', auth: 'Cuenta BOOK', reset: 'Crear nueva contraseña', store: 'Registra tu tienda' }
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}><section className="modal"><div className="modal-head"><div><span className="section-kicker">BOOK · GESTIÓN SIMPLE</span><h2>{titles[kind]}</h2></div><button className="icon-button" onClick={onClose}><X size={18}/></button></div>
    {kind === 'client' && <form action={onClient} className="form"><label>Nombre<input name="name" required autoFocus placeholder="Ej. Juan"/></label><label>Apellidos<input name="lastName" placeholder="Ej. Pérez"/></label><label>Teléfono<input name="phone" inputMode="tel" placeholder="300 123 4567"/></label><div className="form-hint">Si el teléfono ya está registrado, te avisaremos antes de continuar.</div><div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>Cancelar</button><button className="button primary" disabled={busy}>{busy ? 'Guardando...' : 'Guardar cliente'}</button></div></form>}
    {kind === 'edit' && editClient && <form action={(f: FormData) => onEdit(f, editClient.id)} className="form"><label>Nombre<input name="name" required defaultValue={editClient.name} autoFocus/></label><label>Apellidos<input name="lastName" defaultValue={editClient.lastName}/></label><label>Teléfono<input name="phone" inputMode="tel" defaultValue={editClient.phone}/></label><div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>Cancelar</button><button className="button primary" disabled={busy}>{busy ? 'Guardando...' : 'Guardar cambios'}</button></div></form>}
    {(kind === 'purchase' || kind === 'payment') && <form action={(f: FormData) => onMovement(f, kind === 'purchase' ? 'purchase' : 'payment', clientId)} className="form">{clients.length === 0 ? <Empty icon={<Users/>} text="Primero registra un cliente" hint="Después podrás agregar compras o abonos."/> : <><label>Cliente<select value={clientId} onChange={e => setClientId(e.target.value)}>{clients.map((c: Client) => <option key={c.id} value={c.id}>{fullName(c)}</option>)}</select></label>{kind === 'payment' && <div className="balance-callout"><span>Deuda actual</span><b>{money(balance)}</b></div>}<label>Valor ({kind === 'purchase' ? 'de la compra' : 'del abono'})<div className="money-input"><span>$</span><input name="amount" type="number" min="1" max={kind === 'payment' ? balance : 99999999999999} step="1" required placeholder="0"/></div></label><label>Fecha<input name="date" type="date" defaultValue={today()} required/></label><label>Observación (opcional)<textarea name="note" rows={2} placeholder="Agrega un detalle si lo necesitas"/></label><div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>Cancelar</button><button className="button primary" disabled={busy || (kind === 'payment' && balance <= 0)}>{busy ? 'Guardando...' : kind === 'purchase' ? 'Confirmar compra' : 'Registrar abono'}</button></div></>}</form>}
    {kind === 'settle' && <div className="form"><div className="balance-callout large"><span>Saldo pendiente de {client?.name}</span><b>{money(balance)}</b></div><p className="modal-copy">Al confirmar, se registrará un pago exacto por el saldo total. El historial anterior se conserva.</p><div className="modal-actions"><button className="button secondary" onClick={onClose}>Cancelar</button><button className="button pay" onClick={() => onSettle(clientId)} disabled={busy || !balance}>{busy ? 'Procesando...' : 'Confirmar pago total'}</button></div></div>}
    {kind === 'auth' && <form action={onAuth} className="form"><p className="modal-copy">La autenticación segura se conecta a tu proyecto Supabase. Sin credenciales configuradas, tus datos permanecen locales en este dispositivo.</p><label>Correo electrónico<input name="email" type="email" required placeholder="tu@tienda.com" value={email} onChange={e => setEmail(e.target.value)}/></label><label>Contraseña<input name="password" type="password" required minLength={8} placeholder="Mínimo 8 caracteres"/></label><div className="auth-switch"><label><input type="radio" name="mode" value="login" defaultChecked/> Iniciar sesión</label><label><input type="radio" name="mode" value="signup"/> Crear cuenta</label><button type="button" className="text-link" onClick={() => onRecover(email)}>¿Olvidaste tu contraseña?</button></div><div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>Cerrar</button><button className="button primary" disabled={busy || !supabase}>{busy ? 'Conectando...' : 'Continuar'}</button></div>{!supabase && <div className="form-hint">Falta configurar VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY.</div>}</form>}
    {kind === 'reset' && <form action={onReset} className="form"><p className="modal-copy">Elige una contraseña nueva para tu cuenta BOOK.</p><label>Nueva contraseña<input name="password" type="password" minLength={8} required autoFocus/></label><label>Confirmar contraseña<input name="confirmation" type="password" minLength={8} required/></label><div className="modal-actions"><button className="button primary" disabled={busy}>{busy ? 'Actualizando...' : 'Guardar contraseña'}</button></div></form>}
    {kind === 'store' && <form action={onStoreSave} className="form store-form"><p className="modal-copy">Registra la información básica del negocio para crear el perfil de la tienda en BOOK.</p><label>Nombre de la tienda<input name="shopName" required autoFocus maxLength={120} defaultValue={store?.shopName || ''} placeholder="Ej. Tienda La Esquina"/></label><label>Dirección<input name="shopAddress" required maxLength={180} defaultValue={store?.shopAddress || ''} placeholder="Calle, número o barrio"/></label><div className="form-two"><label>Ciudad<input name="shopCity" required maxLength={100} defaultValue={store?.shopCity || ''} placeholder="Ej. Bogotá"/></label><label>Teléfono<input name="shopPhone" required inputMode="tel" maxLength={24} defaultValue={store?.shopPhone || ''} placeholder="+57 300 123 4567"/></label></div><label>Nombre del administrador<input name="adminName" required maxLength={120} defaultValue={store?.adminName || ''} placeholder="Nombre de quien administra"/></label><div className="form-hint">Estos datos identifican el negocio y aparecerán en la información de la tienda.</div><div className="modal-actions">{store?.setupComplete && <button type="button" className="button secondary" onClick={onClose}>Cancelar</button>}<button className="button primary" disabled={busy}>{busy ? 'Guardando...' : 'Guardar datos de la tienda'}</button></div></form>}
  </section></div>
}
