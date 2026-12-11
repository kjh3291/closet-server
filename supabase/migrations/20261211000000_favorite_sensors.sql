-- 개인화 가중 모델(Lv2): 자주 가는 곳과 최근 30일 수집 기록 (A3·A4·A18)
--   users.favorite_sensor_ids  사용자가 고른 센서 id 목록(A18 PUT /v1/me/places). 빈 배열 = 고르지 않음
--   fn_personal_visits(p_user) 최근 30일(한국 날짜, 오늘 포함)의 서로 다른 (센서, 한국 날짜, 한국 시각 '시')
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

-- 수집 기록을 (센서, 날, 시) 단위로 줄여 돌려준다. 같은 날 같은 시에 여러 번 수집해도 한 줄이다.
-- kst_day 조건이라 기존 인덱스 collections_user_day_idx (user_id, kst_day)를 탄다. response jsonb는 읽지 않는다.
-- 행 수는 30일 × 24시 × 센서 수로 묶인다. 최근 날짜부터 돌려준다.
create function public.fn_personal_visits(p_user uuid)
returns table (sensor_id text, kst_day date, kst_hour integer)
language sql
stable
security invoker
set search_path = ''
as $$
  select distinct c.sensor_id,
         c.kst_day,
         extract(hour from c.created_at at time zone 'Asia/Seoul')::integer as kst_hour
  from public.collections c
  where c.user_id = p_user
    and c.kst_day >= (now() at time zone 'Asia/Seoul')::date - 29
  order by c.kst_day desc, c.sensor_id, kst_hour
$$;

revoke execute on function public.fn_personal_visits(uuid) from public, anon, authenticated;
grant execute on function public.fn_personal_visits(uuid) to service_role;

notify pgrst, 'reload schema';
