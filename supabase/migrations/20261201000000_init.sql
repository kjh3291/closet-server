-- 캠퍼스 옷장 테이블 15개 (11/30 통합 설계 문서 4장 기준)
-- 시각은 timestamptz(UTC)로 저장하고, 하루 단위 한도·통계는 kst_day(한국 날짜)로 센다.
-- kst_day는 created_at에서 자동 계산되므로 직접 넣지 않는다.
-- 포인트 잔액은 따로 저장하지 않고 point_ledger.amount 합계로 구한다.
-- 설계 문서에 없는 열·제약은 [추가] 주석에 이유를 적었다.

-- 텍스트 배열에 같은 값이 두 번 들어 있지 않은지 (선호 스타일 중복 방지)
create function public.text_array_is_distinct(a text[])
returns boolean
language sql
immutable
set search_path = ''
as $$ select count(*) = count(distinct x) from unnest(a) as x $$;

-- 0.5 단위인지
create function public.is_half_step(v numeric)
returns boolean
language sql
immutable
set search_path = ''
as $$ select v * 2 = trunc(v * 2) $$;

-- ───────────────────────── 사용자 ─────────────────────────
create table public.users (
  id                uuid primary key default gen_random_uuid(),
  token_hash        text not null unique,
  bmi_band          text check (bmi_band in ('THIN', 'NORMAL', 'HEAVY')),   -- A2 전에는 null
  styles            text[] not null default '{}'
                      check (styles <@ array['CASUAL', 'MINIMAL', 'STREET', 'SPORTY']
                             and cardinality(styles) <= 3
                             and public.text_array_is_distinct(styles)),   -- 배열 순서 = 우선순위. A2 전에는 빈 배열
  feedback_offset_c numeric(3, 1) not null default 0
                      check (feedback_offset_c between -3.0 and 3.0 and public.is_half_step(feedback_offset_c)),
  request_offset_c  numeric(3, 1) not null default 0
                      check (request_offset_c between -1.0 and 1.0 and public.is_half_step(request_offset_c)),
  is_test           boolean not null default false,                       -- 통계(B7) 제외
  created_at        timestamptz not null default now()
);
comment on column public.users.token_hash is '익명 토큰 원문은 앱에만 두고 서버는 해시만 저장한다';

-- ───────────────────────── 센서 ─────────────────────────
create table public.sensors (
  id       text primary key check (id ~ '^S[0-9]+$'),   -- 예: S12
  name     text not null,
  building text,
  lat      double precision not null,
  lng      double precision not null,
  active   boolean not null default true
);

-- 센서별 가장 최근 유효 기온. measured_at이 더 최근일 때만 갱신한다(갱신 쿼리에서 지킴).
create table public.sensor_latest (
  sensor_id     text primary key references public.sensors (id) on delete cascade,
  temperature_c numeric(5, 2) not null check (temperature_c between -30 and 50),
  eco2_ppm      integer check (eco2_ppm >= 0),           -- 연구실 값에는 없을 수 있다
  measured_at   timestamptz not null,
  source        text not null check (source in ('LAB', 'APP'))
);

-- 전체 측정 기록(분석·통계용). 같은 (센서, 측정 시각, 출처)는 같은 측정이므로
-- 저장할 때 항상 on conflict do nothing 을 쓴다. 사람별 수집 기록은 collections에 따로 있다.
create table public.sensor_readings (
  sensor_id     text not null references public.sensors (id) on delete restrict,   -- 센서는 지우지 않고 active=false로 뺀다
  measured_at   timestamptz not null,
  source        text not null check (source in ('LAB', 'APP')),
  temperature_c numeric(5, 2) not null check (temperature_c between -30 and 50),
  eco2_ppm      integer check (eco2_ppm >= 0),
  primary key (sensor_id, measured_at, source)
);

-- ───────────────────────── 수집·피드백·포인트 ─────────────────────────
create table public.collections (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.users (id) on delete cascade,
  request_id    uuid not null,
  sensor_id     text not null references public.sensors (id) on delete restrict,
  temperature_c numeric(5, 2) not null check (temperature_c between -30 and 50),
  eco2_ppm      integer not null check (eco2_ppm >= 0),
  rssi          integer not null check (rssi between -80 and 0),
  measured_at   timestamptz not null,
  points_earned integer not null check (points_earned in (0, 100)),
  created_at    timestamptz not null default now(),
  kst_day       date generated always as ((created_at at time zone 'Asia/Seoul')::date) stored,
  -- [추가] 처음 돌려준 A6 응답. 재시도(같은 request_id·같은 내용)에 그대로 돌려준다 (API 5.1)
  response      jsonb not null,
  unique (user_id, request_id)
);
create index collections_same_sensor_idx on public.collections (user_id, sensor_id, created_at);  -- 같은 센서 1시간
create index collections_user_day_idx on public.collections (user_id, kst_day);                   -- 하루 300P

create table public.feedback (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.users (id) on delete cascade,
  feel        text not null check (feel in ('COLD', 'OK', 'HOT')),
  band        text not null check (band in ('B1', 'B2', 'B3', 'B4', 'B5', 'B6')),
  feel_temp_c numeric(5, 2) not null,
  created_at  timestamptz not null default now(),
  kst_day     date generated always as ((created_at at time zone 'Asia/Seoul')::date) stored,
  unique (user_id, kst_day)                               -- 하루 1회 → 409 FEEDBACK_ALREADY_DONE
);

create table public.point_ledger (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.users (id) on delete cascade,
  amount     integer not null,
  reason     text not null check (reason in ('COLLECT', 'FEEDBACK', 'REDEEM')),
  ref_id     text,                                        -- 수집 id / 피드백 id / 쿠폰 id
  created_at timestamptz not null default now(),
  kst_day    date generated always as ((created_at at time zone 'Asia/Seoul')::date) stored,
  check ((reason = 'REDEEM' and amount < 0) or (reason <> 'REDEEM' and amount > 0))
);
create index point_ledger_user_day_idx on public.point_ledger (user_id, kst_day, reason);
-- [추가] 같은 수집·피드백·쿠폰으로 두 번 적립·차감하지 못한다
create unique index point_ledger_once_idx on public.point_ledger (reason, ref_id) where ref_id is not null;

-- ───────────────────────── 쿠폰 ─────────────────────────
create table public.rewards (
  id         integer generated always as identity primary key,
  name       text not null,
  cost       integer not null check (cost > 0),
  stock      integer not null check (stock >= 0),
  valid_days integer not null check (valid_days > 0),
  active     boolean not null default true
);

create table public.coupons (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.users (id) on delete cascade,
  reward_id  integer not null references public.rewards (id) on delete restrict,
  request_id uuid not null,
  code       text not null unique check (code ~ '^[0-9A-Z]{8}$'),
  status     text not null default 'ISSUED' check (status in ('ISSUED', 'EXPIRED')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  response   jsonb not null,                              -- [추가] 처음 돌려준 A12 응답
  unique (user_id, request_id)
);
create index coupons_expire_idx on public.coupons (expires_at) where status = 'ISSUED';  -- C2

-- ───────────────────────── 옷장 ─────────────────────────
create table public.clothes (
  id         text primary key,                            -- 앱 이미지 파일명과 같다
  name       text not null,
  slot       text not null check (slot in ('OUTER', 'TOP', 'BOTTOM', 'ACC')),
  style      text not null check (style in ('CASUAL', 'MINIMAL', 'STREET', 'SPORTY', 'COMMON')),
  bands      text[] not null default '{}'
               check (bands <@ array['B1', 'B2', 'B3', 'B4', 'B5', 'B6']),
  is_default boolean not null default false,
  milestone  integer unique check (milestone in (5, 10, 20)),   -- 누적 수집 5·10·20회에 1벌씩 (설계 3.5)
  unique (id, slot),                                      -- [추가] wearing의 부위 검사용
  check (not (is_default and milestone is not null))      -- [추가] 가입 지급과 수집 보상은 겹치지 않는다
  -- 설계 3.5 "아우터는 스타일 4종, 상의·하의·소품은 COMMON" 규칙 check ((slot = 'OUTER') = (style <> 'COMMON'))은
  -- 의복 22벌을 넣으면서 20261203000200_clothes_rewards.sql에서 추가했다 (clothes_style_by_slot_check)
);

create table public.closet_items (
  user_id     uuid not null references public.users (id) on delete cascade,
  item_id     text not null references public.clothes (id) on delete restrict,
  source      text not null check (source in ('DEFAULT', 'MILESTONE')),
  acquired_at timestamptz not null default now(),
  primary key (user_id, item_id)
);

-- 부위당 1벌. 벗기(A9 item_id: null)는 행 삭제로 처리한다.
create table public.wearing (
  user_id uuid not null,
  slot    text not null check (slot in ('OUTER', 'TOP', 'BOTTOM', 'ACC')),
  item_id text not null,
  primary key (user_id, slot),
  -- 보유한 옷만 입는다
  foreign key (user_id, item_id) references public.closet_items (user_id, item_id) on delete cascade,
  -- [추가] 부위가 맞는 옷만 입는다 (바지를 OUTER에 넣지 못함)
  foreign key (item_id, slot) references public.clothes (id, slot)
);

-- ───────────────────────── 동기화 상태 ─────────────────────────
create table public.sync_status (
  id              integer primary key default 1 check (id = 1),   -- 항상 한 행
  last_success_at timestamptz,
  last_failure_at timestamptz,
  last_error      text,
  dropped         jsonb not null default '{"stale": 0, "duplicate": 0, "zero": 0, "out_of_range": 0}'
);
insert into public.sync_status (id) values (1);

-- ───────────────────────── 맞춤 요청 ─────────────────────────
create table public.request_rules (
  request_type text primary key check (request_type in ('COLD_SENSITIVE', 'HOT_SENSITIVE')),
  enabled      boolean not null default true,
  delta_c      numeric(3, 1) not null
                 check (delta_c between -1.0 and 1.0 and public.is_half_step(delta_c)),
  weekly_limit integer not null default 2 check (weekly_limit >= 0),
  auto_apply   boolean not null default true,
  guide_text   text not null,
  updated_by   text,
  updated_at   timestamptz not null default now()
);
-- 기본 판단 기준 (API 명세 B8 예시). 운영 중에는 관리자 화면(M6)에서 바꾼다.
insert into public.request_rules (request_type, delta_c, guide_text) values
  ('COLD_SENSITIVE', -0.5, '추위를 많이 타는 사용자에게 체감 기온을 0.5℃ 낮게 적용한다'),
  ('HOT_SENSITIVE',   0.5, '더위를 많이 타는 사용자에게 체감 기온을 0.5℃ 높게 적용한다');

-- 주간 횟수는 AUTO_APPLIED·PENDING·APPROVED만 센다(REJECTED 제외). fn_request에서 지킨다.
create table public.user_requests (
  id              bigint generated always as identity primary key,   -- API 예시(61, 57)가 정수
  user_id         uuid not null references public.users (id) on delete cascade,
  request_id      uuid not null,
  request_type    text not null references public.request_rules (request_type),
  status          text not null check (status in ('AUTO_APPLIED', 'PENDING', 'APPROVED', 'REJECTED')),
  reason_code     text not null default 'NONE'
                    check (reason_code in ('NONE', 'REQUEST_LIMIT_EXCEEDED', 'REQUEST_DISABLED', 'OPERATOR_REJECTED')),
  message         text check (char_length(message) <= 100),
  reviewed_by     text,
  created_at      timestamptz not null default now(),
  -- [추가] 처음 돌려준 A14 응답과 상태 코드. 한도 초과(409)도 REJECTED로 저장되므로 코드까지 보관한다
  response        jsonb not null,
  response_status smallint not null check (response_status in (201, 409)),
  unique (user_id, request_id),
  -- [추가] 거절이면 사유가 있고, 409로 끝난 것은 한도 초과·사용 중지뿐이다(운영자 반려는 처음 201로 저장됐던 것)
  check ((status = 'REJECTED') = (reason_code <> 'NONE')),
  check ((response_status = 409) = (reason_code in ('REQUEST_LIMIT_EXCEEDED', 'REQUEST_DISABLED')))
);
create index user_requests_week_idx on public.user_requests (user_id, created_at);       -- 주간 횟수
create index user_requests_pending_idx on public.user_requests (created_at) where status = 'PENDING';  -- B10

-- ───────────────────────── 접근 제어 ─────────────────────────
-- 테이블 생성과 같은 마이그레이션에서 막는다. 파일을 나누면 뒤 파일만 실패했을 때 테이블이 열린 채 남는다.

-- 모든 테이블에 행 수준 보안(RLS)을 켠다. 정책을 만들지 않으므로
-- anon·authenticated 키로는 어떤 행도 읽거나 쓸 수 없고, 서비스 키(API 서버)만 접근한다. (설계 3.7)

alter table public.users           enable row level security;
alter table public.sensors         enable row level security;
alter table public.sensor_latest   enable row level security;
alter table public.sensor_readings enable row level security;
alter table public.collections     enable row level security;
alter table public.feedback        enable row level security;
alter table public.point_ledger    enable row level security;
alter table public.rewards         enable row level security;
alter table public.coupons         enable row level security;
alter table public.clothes         enable row level security;
alter table public.closet_items    enable row level security;
alter table public.wearing         enable row level security;
alter table public.sync_status     enable row level security;
alter table public.request_rules   enable row level security;
alter table public.user_requests   enable row level security;

-- 테이블 접근 권한. API 서버만 서버 전용 키(service_role / secret key)로 DB를 쓴다. (설계 3.7)
--
-- Supabase는 2026-10-30부터 public 스키마의 새 테이블에 권한을 자동으로 주지 않는다.
-- 권한이 없으면 service_role도 "permission denied"가 난다(RLS를 건너뛰는 것과 별개).
-- 앱·관리자 화면은 DB에 직접 붙지 않고 API를 거치므로 anon·authenticated에는 아무 권한도 주지 않는다.
--
-- 새 테이블을 추가하는 마이그레이션은 그 파일 안에서 service_role 권한도 같이 준다.

revoke all on all tables in schema public from anon, authenticated;
grant select, insert, update, delete on all tables in schema public to service_role;

-- 제약 검사용 보조 함수는 테이블에 쓰는 역할만 실행하면 된다.
revoke execute on function public.text_array_is_distinct(text[]) from public, anon, authenticated;
revoke execute on function public.is_half_step(numeric) from public, anon, authenticated;
grant execute on function public.text_array_is_distinct(text[]) to service_role;
grant execute on function public.is_half_step(numeric) to service_role;
