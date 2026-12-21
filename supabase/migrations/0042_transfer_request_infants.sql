-- =========================================================
-- 0042: 自分のパスポートがない赤ちゃん・お子さま（登録完了画面の「＋」から追加）
--
-- 予約の合言葉（reservation_token）ごとに、名前・生年月日・保護者だけを保存する。
-- 今までの表（guests / transfer_requests / transfer_request_guests）は変えない。
-- 0040 と同じく anon / authenticated からは読めない（API が service_role で書く）。
-- 何回実行しても大丈夫。
-- =========================================================

create table if not exists public.transfer_request_infants (
  id                   uuid primary key default gen_random_uuid(),
  reservation_token    text not null,
  transfer_request_id  uuid references public.transfer_requests (id) on delete set null,
  full_name            text not null,
  birthdate            date,
  parent_name          text,
  created_at           timestamptz not null default now()
);

create index if not exists idx_tri_token on public.transfer_request_infants (reservation_token);

-- 同じ予約で同じ子を 2 回入れない（名前 + 生年月日）
create unique index if not exists idx_tri_unique
  on public.transfer_request_infants (reservation_token, lower(full_name), coalesce(birthdate, '1900-01-01'::date));

alter table public.transfer_request_infants enable row level security;
revoke all on table public.transfer_request_infants from anon, authenticated;

notify pgrst, 'reload schema';
