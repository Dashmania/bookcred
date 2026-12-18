alter table public.stores
  add column if not exists address text not null default '',
  add column if not exists city text not null default '',
  add column if not exists phone text not null default '',
  add column if not exists admin_name text not null default '',
  add column if not exists setup_complete boolean not null default false;

comment on column public.stores.address is 'Dirección física de la tienda';
comment on column public.stores.city is 'Ciudad de la tienda';
comment on column public.stores.phone is 'Teléfono de contacto del negocio';
comment on column public.stores.admin_name is 'Nombre de la persona administradora';
