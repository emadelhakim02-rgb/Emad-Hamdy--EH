-- ====== سنترال الحكيم — إعداد جدول المزامنة على Supabase ======
-- نفّذ هذا السكربت كاملاً من: Supabase Dashboard → SQL Editor → New query → Run

-- 1) جدول المزامنة (نسخة JSONB كاملة لكل محل)
create table if not exists public.hk_sync (
  shop_id text primary key,
  rev bigint not null default 0,
  device text,
  shop_key text,
  state jsonb not null,
  updated_at timestamptz not null default now()
);

-- 2) تفعيل حماية الصفوف RLS
alter table public.hk_sync enable row level security;

-- 3) السياسات — الوصول مسموح فقط لمن يرسل مفتاح سر المحل في الترويسة x-shop-key
drop policy if exists hk_read on public.hk_sync;
create policy hk_read on public.hk_sync for select to anon
  using ( shop_key = coalesce(current_setting('request.headers', true)::json ->> 'x-shop-key', '') );

drop policy if exists hk_insert on public.hk_sync;
create policy hk_insert on public.hk_sync for insert to anon
  with check ( shop_key = coalesce(current_setting('request.headers', true)::json ->> 'x-shop-key', '') );

drop policy if exists hk_update on public.hk_sync;
create policy hk_update on public.hk_sync for update to anon
  using ( shop_key = coalesce(current_setting('request.headers', true)::json ->> 'x-shop-key', '') )
  with check ( shop_key = coalesce(current_setting('request.headers', true)::json ->> 'x-shop-key', '') );

grant select, insert, update on public.hk_sync to anon;
