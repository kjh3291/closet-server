-- 개인화 가중 모델(Lv2): 자주 가는 곳과 최근 30일 수집 기록 (A3·A4·A18)
--   users.favorite_sensor_ids  사용자가 고른 센서 id 목록(A18 PUT /v1/me/places). 빈 배열 = 고르지 않음
--   fn_personal_visits(p_user) 최근 30일(한국 날짜, 오늘 포함) 센서마다 한 줄: 서로 다른 '한국 날짜 시' 목록
-- 칸은 추가만 한다. 서버 코드를 되돌려도 이 칸은 아무도 읽지 않을 뿐 다른 API에 영향이 없다.
-- 되돌릴 때 칸을 지우는 SQL은 문서에만 둔다 (여기서 실행하지 않는다):
--   alter table public.users drop column favorite_sensor_ids;
--   drop function public.fn_personal_visits(uuid);

alter table public.users
  add column favorite_sensor_ids text[] not null default '{}'
    constraint users_favorite_sensor_ids_check
    check (cardinality(favorite_sensor_ids) <= 64
           and public.text_array_is_distinct(favorite_sensor_ids));

comment on column public.users.favorite_sensor_ids is
  '자주 가는 곳(센서 id). 개인화 추천(A4 personal)의 후보. 위치 좌표는 저장하지 않는다';

-- 수집 기록을 센서마다 한 줄로 줄여 돌려준다: slots = 서로 다른 '한국 날짜 시' 문자열('YYYY-MM-DD HH', 최근부터).
-- 같은 날 같은 시에 여러 번 수집해도 한 칸이다. h·a 계산은 서버(src/recommend/personal.ts)가 한다.
-- 센서마다 한 줄이라 줄 수 ≤ 센서 수 → PostgREST max-rows(1000)에 잘리지 않는다
-- (센서·날·시마다 한 줄이면 5곳 × 10시 × 30일 = 1500줄에서 오래된 날이 조용히 빠졌다).
-- 한 줄의 slots는 30일 × 24시 = 720칸을 넘지 않는다.
-- kst_day 조건이라 기존 인덱스 collections_user_day_idx (user_id, kst_day)를 탄다. response jsonb는 읽지 않는다.
create function public.fn_personal_visits(p_user uuid)
returns table (sensor_id text, slots text[])
language sql
stable
security invoker
set search_path = ''
as $$
  select v.sensor_id,
         array_agg(distinct v.slot order by v.slot desc) as slots
  from (
    select c.sensor_id,
           to_char(c.kst_day, 'YYYY-MM-DD') || ' '
             || to_char(c.created_at at time zone 'Asia/Seoul', 'HH24') as slot
    from public.collections c
    where c.user_id = p_user
      and c.kst_day >= (now() at time zone 'Asia/Seoul')::date - 29
  ) v
  group by v.sensor_id
  order by v.sensor_id
$$;

revoke execute on function public.fn_personal_visits(uuid) from public, anon, authenticated;
grant execute on function public.fn_personal_visits(uuid) to service_role;

notify pgrst, 'reload schema';
