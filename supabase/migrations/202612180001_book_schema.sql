create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text,
  created_at timestamptz not null default now()
);
create table if not exists public.stores (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references auth.users(id) on delete cascade,
  name text not null default 'Mi tienda',
  address text not null default '',
  city text not null default '',
  phone text not null default '',
  admin_name text not null default '',
  setup_complete boolean not null default false,
  currency char(3) not null default 'COP' check (currency = 'COP'),
  country char(2) not null default 'CO',
  created_at timestamptz not null default now()
);
create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  first_name text not null check (length(trim(first_name)) between 1 and 100),
  last_name text not null default '',
  phone text,
  status text not null default 'active' check (status in ('active','inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(store_id,id)
);
create index if not exists clients_store_idx on public.clients(store_id);
create index if not exists clients_name_idx on public.clients(store_id, lower(first_name), lower(last_name));
create index if not exists clients_phone_idx on public.clients(store_id, phone) where phone is not null;
create table if not exists public.purchases (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  client_id uuid not null,
  amount numeric(14,0) not null check (amount > 0),
  purchase_date date not null default current_date,
  note text,
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  foreign key(store_id,client_id) references public.clients(store_id,id),
  unique(store_id,idempotency_key)
);
create index if not exists purchases_client_date_idx on public.purchases(store_id,client_id,purchase_date desc);
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  client_id uuid not null,
  amount numeric(14,0) not null check (amount > 0),
  payment_date date not null default current_date,
  payment_type text not null default 'partial' check (payment_type in ('partial','settlement')),
  note text,
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  foreign key(store_id,client_id) references public.clients(store_id,id),
  unique(store_id,idempotency_key)
);
create index if not exists payments_client_date_idx on public.payments(store_id,client_id,payment_date desc);
create table if not exists public.backups (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  google_file_id text,
  backup_at timestamptz,
  status text not null check(status in ('pending','success','error')),
  size_bytes bigint check(size_bytes is null or size_bytes >= 0),
  version integer not null default 1,
  created_at timestamptz not null default now()
);
create index if not exists backups_store_date_idx on public.backups(store_id,backup_at desc);
-- OAuth state and refresh tokens are private to service-role Edge Functions.
create table if not exists public.drive_oauth_states (
  state text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null
);
create table if not exists public.drive_credentials (
  user_id uuid primary key references auth.users(id) on delete cascade,
  google_email text not null,
  refresh_token_ciphertext text not null,
  token_iv text not null,
  connected_at timestamptz not null default now()
);
alter table public.drive_oauth_states enable row level security;
alter table public.drive_credentials enable row level security;
revoke all on public.drive_oauth_states, public.drive_credentials from anon, authenticated;

create or replace function public.restore_store_backup(p_store_id uuid,p_store_name text,p_clients jsonb,p_purchases jsonb,p_payments jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_owner uuid;
begin
  select owner_id into v_owner from public.stores where id=p_store_id for update;
  if v_owner is distinct from auth.uid() then raise exception 'No tienes acceso a esta tienda'; end if;
  if p_store_name is not null and length(trim(p_store_name)) between 1 and 120 then update public.stores set name=trim(p_store_name) where id=p_store_id; end if;
  if jsonb_typeof(p_clients)<>'array' or jsonb_typeof(p_purchases)<>'array' or jsonb_typeof(p_payments)<>'array' then raise exception 'Respaldo inválido'; end if;
  if jsonb_array_length(p_clients)>100000 or jsonb_array_length(p_purchases)>500000 or jsonb_array_length(p_payments)>500000 then raise exception 'Respaldo excede el tamaño permitido'; end if;
  if exists(select 1 from jsonb_array_elements(p_purchases) x where (x->>'amount')::numeric<=0 or (x->>'amount')::numeric<>trunc((x->>'amount')::numeric))
     or exists(select 1 from jsonb_array_elements(p_payments) x where (x->>'amount')::numeric<=0 or (x->>'amount')::numeric<>trunc((x->>'amount')::numeric)) then
    raise exception 'El respaldo contiene valores monetarios inválidos';
  end if;
  delete from public.purchases where store_id=p_store_id;
  delete from public.payments where store_id=p_store_id;
  delete from public.clients where store_id=p_store_id;
  insert into public.clients(id,store_id,first_name,last_name,phone,status,created_at,updated_at)
    select (x->>'id')::uuid,p_store_id,x->>'first_name',coalesce(x->>'last_name',''),nullif(x->>'phone',''),coalesce(x->>'status','active'),coalesce((x->>'created_at')::timestamptz,now()),coalesce((x->>'updated_at')::timestamptz,now()) from jsonb_array_elements(p_clients) x;
  insert into public.purchases(id,store_id,client_id,amount,purchase_date,note,idempotency_key,created_at)
    select (x->>'id')::uuid,p_store_id,(x->>'client_id')::uuid,(x->>'amount')::numeric,(x->>'purchase_date')::date,nullif(x->>'note',''),(x->>'idempotency_key')::uuid,coalesce((x->>'created_at')::timestamptz,now()) from jsonb_array_elements(p_purchases) x;
  insert into public.payments(id,store_id,client_id,amount,payment_date,payment_type,note,idempotency_key,created_at)
    select (x->>'id')::uuid,p_store_id,(x->>'client_id')::uuid,(x->>'amount')::numeric, (x->>'payment_date')::date,coalesce(x->>'payment_type','partial'),nullif(x->>'note',''),(x->>'idempotency_key')::uuid,coalesce((x->>'created_at')::timestamptz,now()) from jsonb_array_elements(p_payments) x;
  if exists (select 1 from public.clients c where c.store_id=p_store_id and
    (select coalesce(sum(p.amount),0) from public.purchases p where p.store_id=c.store_id and p.client_id=c.id) <
    (select coalesce(sum(a.amount),0) from public.payments a where a.store_id=c.store_id and a.client_id=c.id)
  ) then raise exception 'El respaldo contiene pagos superiores a las compras del cliente'; end if;
  return jsonb_build_object('clients',jsonb_array_length(p_clients),'purchases',jsonb_array_length(p_purchases),'payments',jsonb_array_length(p_payments));
end $$;

create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles(id,email) values(new.id,coalesce(new.email,'')) on conflict(id) do update set email=excluded.email;
  insert into public.stores(owner_id,name) values(new.id,'Mi tienda') on conflict(owner_id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created_book on auth.users;
create trigger on_auth_user_created_book after insert on auth.users for each row execute procedure public.handle_new_user();

create or replace function public.record_purchase(p_store_id uuid,p_client_id uuid,p_amount numeric,p_date date,p_note text,p_idempotency_key uuid,p_created_at timestamptz default now())
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_owner uuid; v_id uuid;
begin
  select owner_id into v_owner from public.stores where id=p_store_id;
  if v_owner is distinct from auth.uid() then raise exception 'No tienes acceso a esta tienda'; end if;
  if p_amount is null or p_amount <= 0 or p_amount <> trunc(p_amount) then raise exception 'El valor debe ser un entero positivo en COP'; end if;
  perform 1 from public.clients where id=p_client_id and store_id=p_store_id for update;
  if not found then raise exception 'Cliente no encontrado'; end if;
  if exists(select 1 from public.purchases where store_id=p_store_id and idempotency_key=p_idempotency_key
    and (client_id is distinct from p_client_id or amount is distinct from p_amount or purchase_date is distinct from p_date or note is distinct from nullif(trim(p_note),''))) then
    raise exception 'La clave de idempotencia ya fue utilizada para otra compra';
  end if;
  insert into public.purchases(id,store_id,client_id,amount,purchase_date,note,idempotency_key,created_at)
    values(p_idempotency_key,p_store_id,p_client_id,p_amount,p_date, nullif(trim(p_note),''),p_idempotency_key,coalesce(p_created_at,now()))
    on conflict(store_id,idempotency_key) do nothing returning id into v_id;
  if v_id is null then select id into v_id from public.purchases where store_id=p_store_id and idempotency_key=p_idempotency_key; end if;
  return jsonb_build_object('id',v_id,'status','saved');
end $$;

create or replace function public.record_payment(p_store_id uuid,p_client_id uuid,p_amount numeric,p_date date,p_note text,p_idempotency_key uuid,p_created_at timestamptz default now())
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_owner uuid; v_id uuid; v_balance numeric;
begin
  select owner_id into v_owner from public.stores where id=p_store_id;
  if v_owner is distinct from auth.uid() then raise exception 'No tienes acceso a esta tienda'; end if;
  if p_amount is null or p_amount <= 0 or p_amount <> trunc(p_amount) then raise exception 'El valor debe ser un entero positivo en COP'; end if;
  perform 1 from public.clients where id=p_client_id and store_id=p_store_id for update;
  if not found then raise exception 'Cliente no encontrado'; end if;
  if exists(select 1 from public.payments where store_id=p_store_id and idempotency_key=p_idempotency_key) then
    select id into v_id from public.payments where store_id=p_store_id and idempotency_key=p_idempotency_key;
    if exists(select 1 from public.payments where store_id=p_store_id and idempotency_key=p_idempotency_key
      and (client_id is distinct from p_client_id or amount is distinct from p_amount or payment_date is distinct from p_date or note is distinct from nullif(trim(p_note),''))) then
      raise exception 'La clave de idempotencia ya fue utilizada para otro pago';
    end if;
    return jsonb_build_object('id',v_id,'status','saved');
  end if;
  select coalesce((select sum(amount) from public.purchases where store_id=p_store_id and client_id=p_client_id),0)
       - coalesce((select sum(amount) from public.payments where store_id=p_store_id and client_id=p_client_id),0)
    into v_balance;
  if p_amount > v_balance then raise exception 'El abono supera el saldo pendiente'; end if;
  insert into public.payments(id,store_id,client_id,amount,payment_date,payment_type,note,idempotency_key,created_at)
    values(p_idempotency_key,p_store_id,p_client_id,p_amount,p_date,case when p_note='Liquidación total' then 'settlement' else 'partial' end,nullif(trim(p_note),''),p_idempotency_key,coalesce(p_created_at,now()))
    returning id into v_id;
  return jsonb_build_object('id',v_id,'status','saved');
end $$;

alter table public.profiles enable row level security;
alter table public.stores enable row level security;
alter table public.clients enable row level security;
alter table public.purchases enable row level security;
alter table public.payments enable row level security;
alter table public.backups enable row level security;
create policy "profiles own row" on public.profiles for all using(id=auth.uid()) with check(id=auth.uid());
create policy "stores own row" on public.stores for all using(owner_id=auth.uid()) with check(owner_id=auth.uid());
create policy "clients within own stores" on public.clients for all using(exists(select 1 from public.stores s where s.id=store_id and s.owner_id=auth.uid())) with check(exists(select 1 from public.stores s where s.id=store_id and s.owner_id=auth.uid()));
create policy "purchases within own stores" on public.purchases for select using(exists(select 1 from public.stores s where s.id=store_id and s.owner_id=auth.uid()));
create policy "payments within own stores" on public.payments for select using(exists(select 1 from public.stores s where s.id=store_id and s.owner_id=auth.uid()));
create policy "backups within own stores" on public.backups for all using(user_id=auth.uid() and exists(select 1 from public.stores s where s.id=store_id and s.owner_id=auth.uid())) with check(user_id=auth.uid() and exists(select 1 from public.stores s where s.id=store_id and s.owner_id=auth.uid()));
revoke all on function public.record_purchase(uuid,uuid,numeric,date,text,uuid,timestamptz) from public;
revoke all on function public.record_payment(uuid,uuid,numeric,date,text,uuid,timestamptz) from public;
revoke all on function public.restore_store_backup(uuid,text,jsonb,jsonb,jsonb) from public;
grant execute on function public.record_purchase(uuid,uuid,numeric,date,text,uuid,timestamptz) to authenticated;
grant execute on function public.record_payment(uuid,uuid,numeric,date,text,uuid,timestamptz) to authenticated;
grant execute on function public.restore_store_backup(uuid,text,jsonb,jsonb,jsonb) to authenticated;
grant select,insert,update on public.clients to authenticated;
grant select on public.purchases,public.payments to authenticated;
grant select,insert,update on public.stores,public.profiles to authenticated;
grant select on public.backups to authenticated;
