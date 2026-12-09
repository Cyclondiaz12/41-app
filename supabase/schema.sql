-- 41 · Esquema de base de datos para Supabase
-- Pégalo completo en Supabase → SQL Editor → New query → Run.

create table if not exists public.categories (
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id         text not null,
  name       text not null,
  emoji      text,
  color      text,
  sort       int  default 0,
  updated_at timestamptz not null default now(),
  deleted    boolean not null default false,
  synced_at  timestamptz not null default clock_timestamp(),
  primary key (user_id, id)
);

create table if not exists public.activities (
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id           text not null,
  category_id  text,
  title        text not null,
  notes        text,
  date         date not null,
  time         text,
  duration_min int,
  mood         smallint,
  updated_at   timestamptz not null default now(),
  deleted      boolean not null default false,
  synced_at    timestamptz not null default clock_timestamp(),
  primary key (user_id, id)
);

create index if not exists activities_sync_idx on public.activities (user_id, synced_at);
create index if not exists categories_sync_idx on public.categories (user_id, synced_at);

-- synced_at lo pone siempre el servidor: así cada dispositivo sabe qué cambió desde su última sincronización
create or replace function public.set_synced_at() returns trigger language plpgsql as $$
begin
  new.synced_at := clock_timestamp();
  return new;
end $$;

drop trigger if exists categories_synced on public.categories;
create trigger categories_synced before insert or update on public.categories
  for each row execute function public.set_synced_at();
drop trigger if exists activities_synced on public.activities;
create trigger activities_synced before insert or update on public.activities
  for each row execute function public.set_synced_at();

-- Seguridad: cada usuario solo ve y modifica sus propios datos
alter table public.categories enable row level security;
alter table public.activities enable row level security;

drop policy if exists "own categories" on public.categories;
create policy "own categories" on public.categories
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "own activities" on public.activities;
create policy "own activities" on public.activities
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Permisos: los proyectos nuevos de Supabase no los otorgan automáticamente.
-- Solo usuarios con sesión iniciada; RLS (arriba) limita cada fila a su dueño.
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.categories, public.activities to authenticated;
