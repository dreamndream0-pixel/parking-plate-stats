-- Supabase 資料表（已套用到 parking-plate-stats 專案；換新專案時在 SQL Editor 執行一次）
-- 伺服器用 publishable key + x-app-secret header 存取；沒有正確密鑰的請求被 RLS 擋下。
create extension if not exists pgcrypto;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create table private.app_config (
  id int primary key default 1 check (id = 1),
  secret text not null default encode(gen_random_bytes(24), 'hex')
);
insert into private.app_config default values;
-- 取得密鑰（填到 SUPABASE_APP_SECRET）：select secret from private.app_config;

create or replace function public.app_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (current_setting('request.headers', true)::json ->> 'x-app-secret') = (select secret from private.app_config where id = 1),
    false)
$$;
revoke all on function public.app_ok() from public;
grant execute on function public.app_ok() to anon, authenticated;

create table public.events (
  id bigint generated always as identity primary key,
  plate text not null,
  direction text not null check (direction in ('in','out','auto')),
  taken_at timestamptz not null,
  time_source text not null,
  photo text not null,
  confidence real,
  vehicle text,
  ai_plate text,
  gate text,
  created_at timestamptz not null default now()
);
create index events_plate_idx on public.events (plate, taken_at);
create index events_time_idx on public.events (taken_at);
alter table public.events enable row level security;
create policy events_app on public.events for all to anon using (public.app_ok()) with check (public.app_ok());

create table public.photos (
  name text primary key,
  data bytea not null,
  created_at timestamptz not null default now()
);
alter table public.photos enable row level security;
create policy photos_app on public.photos for all to anon using (public.app_ok()) with check (public.app_ok());

create or replace function public.put_photo(p_name text, p_b64 text) returns void
language sql security invoker set search_path = '' as $$
  insert into public.photos (name, data) values (p_name, decode(p_b64, 'base64'))
  on conflict (name) do update set data = excluded.data
$$;
create or replace function public.get_photo(p_name text) returns text
language sql stable security invoker set search_path = '' as $$
  select encode(data, 'base64') from public.photos where name = p_name
$$;
create or replace function public.delete_photo_if_unused(p_name text) returns void
language sql security invoker set search_path = '' as $$
  delete from public.photos where name = p_name
    and not exists (select 1 from public.events where photo = p_name)
$$;
revoke all on function public.put_photo(text, text), public.get_photo(text), public.delete_photo_if_unused(text) from public;
grant execute on function public.put_photo(text, text), public.get_photo(text), public.delete_photo_if_unused(text) to anon;

-- 員工暫時離開（空檔）與回來盤點
create table public.gaps (
  id bigint generated always as identity primary key,
  start_at timestamptz not null,
  end_at timestamptz,
  audit_done boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.gaps enable row level security;
create policy gaps_app on public.gaps for all to anon using (public.app_ok()) with check (public.app_ok());

alter table public.events add column gap_id bigint references public.gaps(id) on delete set null;
alter table public.events add column estimated_from timestamptz; -- 有值表示實際時間介於 estimated_from 和 taken_at 之間（空檔推估）

-- 月租名單（公告上的遮蔽車號，例如 AQ***26）
create table public.monthly (
  id bigint generated always as identity primary key,
  mask text not null,
  name text not null default '',
  created_at timestamptz not null default now()
);
alter table public.monthly enable row level security;
create policy monthly_app on public.monthly for all to anon using (public.app_ok()) with check (public.app_ok());

-- 場地（liyuan 立元、yuanti 仁堤、lixin 立新社區；舊的 ground、basement 台體資料已在 2026-12-14 刪除）
alter table public.events add column lot text not null default 'legacy';
alter table public.gaps add column lot text not null default 'legacy';
alter table public.monthly add column lot text not null default 'legacy';
create index events_lot_time_idx on public.events (lot, taken_at);

-- 機車進場台數（一台一個價格，不記車牌和出場）
create table public.motos (
  id bigint generated always as identity primary key,
  lot text not null,
  n int not null default 1 check (n between 1 and 500),
  taken_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index motos_lot_time_idx on public.motos (lot, taken_at);
alter table public.motos enable row level security;
create policy motos_app on public.motos for all to anon using (public.app_ok()) with check (public.app_ok());
revoke all on public.motos from anon, authenticated;
grant select, insert, delete on public.motos to anon;

-- 費率、上限、假日、車位數（每個場地一份，所有裝置共用）
create table public.settings (
  lot text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.settings enable row level security;
create policy settings_app on public.settings for all to anon using (public.app_ok()) with check (public.app_ok());
revoke all on public.settings from anon, authenticated;
grant select, insert, update on public.settings to anon;

-- parkboss.tw 剩餘車位紀錄（約每 3 分鐘一筆，伺服器定時抓；API 只回最近 2 天）
create table public.parkboss (
  lot text not null,
  t timestamptz not null,
  car int not null,
  ev int,
  primary key (lot, t)
);
alter table public.parkboss enable row level security;
create policy parkboss_app on public.parkboss for all to anon using (public.app_ok()) with check (public.app_ok());
revoke all on public.parkboss from anon, authenticated;
grant select, insert on public.parkboss to anon;

-- 即時數字（parkboss 頁面每 3 分鐘抓）src=live；歷史紀錄出來後網站改用 src=history
alter table public.parkboss add column src text not null default 'history';

-- 後台：停車場站與長期月租紀錄（和拍照統計的場地分開；改資料要合計密碼）
create table public.stations (
  id bigint generated always as identity primary key,
  name text not null,
  area text not null default '',
  operator text not null default '',
  source_url text not null default '',
  note text not null default '',
  created_at timestamptz not null default now()
);
alter table public.stations enable row level security;
create policy stations_app on public.stations for all to anon using (public.app_ok()) with check (public.app_ok());
revoke all on public.stations from anon, authenticated;
grant select, insert, update, delete on public.stations to anon;

create table public.rentals (
  id bigint generated always as identity primary key,
  station_id bigint not null references public.stations(id) on delete cascade,
  plate text not null,
  name text not null default '',
  phone text not null default '',
  kind text not null default '',      -- 身分（一般、身障…）
  ticket text not null default '',    -- 月票種類（平日、全日…）
  lot_no text not null default '',    -- 籤號
  period text not null default '',    -- 年度，例如 116年度
  start_date date,
  end_date date,
  status text not null default '租用中',
  source text not null default '',    -- 來源網址
  note text not null default '',
  created_at timestamptz not null default now()
);
create index rentals_station_idx on public.rentals (station_id, end_date);
alter table public.rentals enable row level security;
create policy rentals_app on public.rentals for all to anon using (public.app_ok()) with check (public.app_ok());
revoke all on public.rentals from anon, authenticated;
grant select, insert, update, delete on public.rentals to anon;

-- 繳費機收款紀錄（櫃檯現金收費；作廢只標記，不刪）
create table public.payments (
  id bigint generated always as identity primary key,
  lot text not null,
  plate text not null,
  entry_time timestamptz,
  exit_time timestamptz not null,
  minutes int not null default 0,
  fee int not null default 0 check (fee >= 0),
  cash int not null default 0 check (cash >= 0),
  change_amt int not null default 0 check (change_amt >= 0),
  monthly text not null default '',
  event_id bigint,
  voided boolean not null default false,
  created_at timestamptz not null default now()
);
create index payments_lot_time_idx on public.payments (lot, exit_time);
alter table public.payments enable row level security;
create policy payments_app on public.payments for all to anon using (public.app_ok()) with check (public.app_ok());
revoke all on public.payments from anon, authenticated;
grant select, insert, update on public.payments to anon;
