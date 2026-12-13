-- DB 함수 테스트 (scripts/test-db.sh가 service_role로 실행한다)
-- 결과는 임시 표 t_results에 모으고, 마지막에 통과 수/전체 수와 실패 이름을 출력한다.
-- 실패가 하나라도 있으면 마지막 블록이 예외를 내서 psql이 0이 아닌 코드로 끝난다.
-- 블록마다 예외를 잡아 "그 블록 실패"로 기록하므로 한 블록이 깨져도 나머지는 계속 돈다.
-- 한 DO 블록은 한 트랜잭션이라 그 안의 now()는 같다. 시간 차이가 필요한 곳은 created_at을 직접 넣는다.

create temp table t_results (
  seq    serial,
  name   text not null,
  ok     boolean not null,
  detail text
);

create function pg_temp.ok(p_name text, p_ok boolean, p_detail text default null)
returns void
language sql
as $$ insert into pg_temp.t_results (name, ok, detail) values (p_name, coalesce(p_ok, false), p_detail) $$;

-- 테스트 센서: S901~S908 활성, S909 비활성
insert into public.sensors (id, name, lat, lng, active) values
  ('S901', '테스트 센서 1', 36.62, 127.45, true),
  ('S902', '테스트 센서 2', 36.62, 127.45, true),
  ('S903', '테스트 센서 3', 36.62, 127.45, true),
  ('S904', '테스트 센서 4', 36.62, 127.45, true),
  ('S905', '테스트 센서 5', 36.62, 127.45, true),
  ('S906', '테스트 센서 6', 36.62, 127.45, true),
  ('S907', '테스트 센서 7', 36.62, 127.45, true),
  ('S908', '테스트 센서 8', 36.62, 127.45, true),
  ('S909', '꺼진 센서',     36.62, 127.45, false);

-- ───────────────────────── 실행 역할 ─────────────────────────
select pg_temp.ok('runs_as_service_role', current_user = 'service_role', current_user);

-- ───────────────────────── A1 fn_create_user ─────────────────────────
do $$
declare
  res jsonb;
  u   uuid;
begin
  res := public.fn_create_user('t-create-1');
  u := (res->'body'->>'user_id')::uuid;
  perform pg_temp.ok('create_user_status_201', (res->>'status')::int = 201, res::text);
  perform pg_temp.ok('create_user_default_items',
    res->'body'->'default_items' = '["coat_wool_01","knit_basic_01","pants_slacks_01","scarf_gray_01"]'::jsonb,
    res::text);
  perform pg_temp.ok('create_user_body_keys',
    (select array_agg(k order by k) from jsonb_object_keys(res->'body') k) = array['default_items', 'user_id'], res::text);
  perform pg_temp.ok('create_user_owns_4_default',
    (select count(*) from public.closet_items where user_id = u and source = 'DEFAULT') = 4);
  perform pg_temp.ok('create_user_wears_4_slots',
    (select count(*) from public.wearing w join public.clothes c on c.id = w.item_id and c.slot = w.slot
     where w.user_id = u and c.is_default) = 4);
exception when others then
  perform pg_temp.ok('block_create_user', false, sqlerrm);
end $$;

-- ───────────────────────── 의복·쿠폰 기본 데이터 (20261203000200_clothes_rewards.sql) ─────────────────────────
do $$
declare
  v_ok boolean;
begin
  perform pg_temp.ok('clothes_22', (select count(*) from public.clothes) = 22);
  perform pg_temp.ok('clothes_4_defaults',
    (select array_agg(id order by id) from public.clothes where is_default)
      = array['coat_wool_01', 'knit_basic_01', 'pants_slacks_01', 'scarf_gray_01']);
  perform pg_temp.ok('clothes_milestones_5_10_20',
    (select jsonb_object_agg(milestone, id) from public.clothes where milestone is not null)
      = '{"5": "padding_short_01", "10": "beanie_knit_01", "20": "padding_long_01"}'::jsonb,
    (select jsonb_object_agg(milestone, id)::text from public.clothes where milestone is not null));
  perform pg_temp.ok('clothes_old_seed_gone', not exists (select 1 from public.clothes where id = 'coat_basic_01'));
  perform pg_temp.ok('rewards_breakfast_once',
    (select count(*) from public.rewards where name = '학생식당 아침밥' and cost = 1000 and valid_days = 7) = 1);

  -- 아우터는 COMMON이 아니고, 상의·하의·소품은 COMMON이어야 한다
  begin
    insert into public.clothes (id, name, slot, style) values ('t_outer_common', '시험', 'OUTER', 'COMMON');
    v_ok := false;
    delete from public.clothes where id = 't_outer_common';
  exception when check_violation then
    v_ok := sqlerrm like '%clothes_style_by_slot_check%';
  end;
  perform pg_temp.ok('clothes_check_outer_not_common', v_ok);

  begin
    insert into public.clothes (id, name, slot, style) values ('t_top_casual', '시험', 'TOP', 'CASUAL');
    v_ok := false;
    delete from public.clothes where id = 't_top_casual';
  exception when check_violation then
    v_ok := sqlerrm like '%clothes_style_by_slot_check%';
  end;
  perform pg_temp.ok('clothes_check_top_common', v_ok);
exception when others then
  perform pg_temp.ok('block_clothes_data', false, sqlerrm);
end $$;

-- ───────────────────────── A6 fn_save_collection: 적립·재시도·1시간·하루 한도·404 ─────────────────────────
do $$
declare
  u    uuid := (public.fn_create_user('t-a6-1')->'body'->>'user_id')::uuid;
  r1   uuid := gen_random_uuid();
  m    timestamptz := date_trunc('second', now()) - interval '1 minute';
  res  jsonb;
  res2 jsonb;
  cid  uuid;
begin
  res := public.fn_save_collection(u, r1, 'S901', 3.12, 612, m, -67, 'B3', 1.62);
  cid := (res->'body'->>'collection_id')::uuid;
  perform pg_temp.ok('a6_status_201', (res->>'status')::int = 201, res::text);
  perform pg_temp.ok('a6_100p_ok',
    (res->'body'->>'points_earned')::int = 100 and res->'body'->>'points_reason' = 'OK', res::text);
  perform pg_temp.ok('a6_body_fields',
    res->'body'->>'sensor_name' = '테스트 센서 1'
    and (res->'body'->>'temperature_c')::numeric = 3.12
    and res->'body'->>'band' = 'B3'
    and (res->'body'->>'feel_temp_c')::numeric = 1.62
    and (res->'body'->>'today_collect_points')::int = 100
    and (res->'body'->>'daily_cap')::int = 300
    and (res->'body'->>'balance')::int = 100
    and res->'body'->'new_items' = '[]'::jsonb, res::text);
  perform pg_temp.ok('a6_body_keys_exact',
    (select array_agg(k order by k) from jsonb_object_keys(res->'body') k)
    = array['balance', 'band', 'collection_id', 'daily_cap', 'feel_temp_c', 'new_items', 'points_earned',
            'points_reason', 'sensor_name', 'temperature_c', 'today_collect_points'], res::text);
  perform pg_temp.ok('a6_ledger_ref_collection',
    (select count(*) from public.point_ledger where user_id = u and reason = 'COLLECT' and amount = 100 and ref_id = cid::text) = 1);
  perform pg_temp.ok('a6_reading_saved_app',
    exists (select 1 from public.sensor_readings where sensor_id = 'S901' and measured_at = m and source = 'APP'));

  -- 잔액이 바뀐 뒤(피드백 +20) 재시도해도 처음 응답 그대로
  perform public.fn_feedback(u, 'OK', 'B3', 1.62);
  res2 := public.fn_save_collection(u, r1, 'S901', 3.12, 612, m, -67, 'B3', 9.99);
  perform pg_temp.ok('a6_replay_identical_after_balance_change', res2 = res, res2::text);
  perform pg_temp.ok('a6_replay_no_new_row', (select count(*) from public.collections where user_id = u) = 1);

  -- 같은 request_id, 다른 값 → 409
  res2 := public.fn_save_collection(u, r1, 'S901', 3.13, 612, m, -67, 'B3', 1.62);
  perform pg_temp.ok('a6_conflict_temp_409',
    (res2->>'status')::int = 409 and res2->'body'->'error'->>'code' = 'REQUEST_ID_CONFLICT', res2::text);
  res2 := public.fn_save_collection(u, r1, 'S901', 3.12, 612, m, -66, 'B3', 1.62);
  perform pg_temp.ok('a6_conflict_rssi_409', (res2->>'status')::int = 409, res2::text);
  res2 := public.fn_save_collection(u, r1, 'S901', 3.12, 612, m + interval '1 second', -67, 'B3', 1.62);
  perform pg_temp.ok('a6_conflict_measured_at_409', (res2->>'status')::int = 409, res2::text);
  perform pg_temp.ok('a6_error_body_shape',
    (select array_agg(k order by k) from jsonb_object_keys(res2->'body'->'error') k) = array['code', 'message']
    and (select count(*) from jsonb_object_keys(res2->'body')) = 1, res2::text);

  -- 같은 센서 1시간 안 → 0P, 수집은 저장
  res2 := public.fn_save_collection(u, gen_random_uuid(), 'S901', 3.20, 600, m, -60, 'B3', 1.70);
  perform pg_temp.ok('a6_same_sensor_within_hour_0p',
    (res2->>'status')::int = 201 and (res2->'body'->>'points_earned')::int = 0
    and res2->'body'->>'points_reason' = 'SAME_SENSOR_WITHIN_HOUR'
    and (res2->'body'->>'today_collect_points')::int = 100
    and (res2->'body'->>'balance')::int = 120, res2::text);
  perform pg_temp.ok('a6_same_sensor_saved', (select count(*) from public.collections where user_id = u) = 2);
  perform pg_temp.ok('a6_same_sensor_no_ledger',
    (select count(*) from public.point_ledger where user_id = u and reason = 'COLLECT') = 1);

  -- 다른 센서 두 곳 → 300P, 네 번째 센서 → DAILY_CAP
  perform public.fn_save_collection(u, gen_random_uuid(), 'S902', 3.0, 600, m, -60, 'B3', 1.5);
  res2 := public.fn_save_collection(u, gen_random_uuid(), 'S903', 3.0, 600, m, -60, 'B3', 1.5);
  perform pg_temp.ok('a6_third_sensor_reaches_300',
    (res2->'body'->>'points_earned')::int = 100 and (res2->'body'->>'today_collect_points')::int = 300, res2::text);
  res2 := public.fn_save_collection(u, gen_random_uuid(), 'S904', 3.0, 600, m, -60, 'B3', 1.5);
  perform pg_temp.ok('a6_daily_cap_0p',
    (res2->>'status')::int = 201 and (res2->'body'->>'points_earned')::int = 0
    and res2->'body'->>'points_reason' = 'DAILY_CAP'
    and (res2->'body'->>'today_collect_points')::int = 300
    and (res2->'body'->>'balance')::int = 320, res2::text);
  perform pg_temp.ok('a6_daily_cap_saved', (select count(*) from public.collections where user_id = u) = 5);

  -- 없는 센서·꺼진 센서 → 404, 저장 안 함
  res2 := public.fn_save_collection(u, gen_random_uuid(), 'S999', 3.0, 600, m, -60, 'B3', 1.5);
  perform pg_temp.ok('a6_unknown_sensor_404',
    (res2->>'status')::int = 404 and res2->'body'->'error'->>'code' = 'UNKNOWN_SENSOR', res2::text);
  res2 := public.fn_save_collection(u, gen_random_uuid(), 'S909', 3.0, 600, m, -60, 'B3', 1.5);
  perform pg_temp.ok('a6_inactive_sensor_404',
    (res2->>'status')::int = 404 and res2->'body'->'error'->>'code' = 'UNKNOWN_SENSOR', res2::text);
  perform pg_temp.ok('a6_404_not_saved', (select count(*) from public.collections where user_id = u) = 5);

  -- 없는 사용자 → 401
  res2 := public.fn_save_collection(gen_random_uuid(), gen_random_uuid(), 'S901', 3.0, 600, m, -60, 'B3', 1.5);
  perform pg_temp.ok('a6_unknown_user_401', (res2->>'status')::int = 401, res2::text);
exception when others then
  perform pg_temp.ok('block_a6_main', false, sqlerrm);
end $$;

-- ───────────────────────── A6: 1시간 경계 ─────────────────────────
do $$
declare
  u   uuid := (public.fn_create_user('t-a6-hour')->'body'->>'user_id')::uuid;
  res jsonb;
begin
  -- 61분 전 같은 센서 100P → 다시 100P
  insert into public.collections (user_id, request_id, sensor_id, temperature_c, eco2_ppm, rssi, measured_at, points_earned, created_at, response)
  values (u, gen_random_uuid(), 'S905', 3.0, 600, -60, now() - interval '61 minutes', 100, now() - interval '61 minutes', '{}');
  res := public.fn_save_collection(u, gen_random_uuid(), 'S905', 3.0, 600, now(), -60, 'B3', 1.5);
  perform pg_temp.ok('a6_same_sensor_after_61min_100p', (res->'body'->>'points_earned')::int = 100, res::text);

  -- 59분 전 같은 센서 100P → 0P
  insert into public.collections (user_id, request_id, sensor_id, temperature_c, eco2_ppm, rssi, measured_at, points_earned, created_at, response)
  values (u, gen_random_uuid(), 'S906', 3.0, 600, -60, now() - interval '59 minutes', 100, now() - interval '59 minutes', '{}');
  res := public.fn_save_collection(u, gen_random_uuid(), 'S906', 3.0, 600, now(), -60, 'B3', 1.5);
  perform pg_temp.ok('a6_same_sensor_after_59min_0p',
    res->'body'->>'points_reason' = 'SAME_SENSOR_WITHIN_HOUR', res::text);

  -- 1시간 안의 같은 센서 수집이 0P였으면 막지 않는다 (100P 적립 기록만 본다)
  insert into public.collections (user_id, request_id, sensor_id, temperature_c, eco2_ppm, rssi, measured_at, points_earned, created_at, response)
  values (u, gen_random_uuid(), 'S907', 3.0, 600, -60, now() - interval '30 minutes', 0, now() - interval '30 minutes', '{}');
  res := public.fn_save_collection(u, gen_random_uuid(), 'S907', 3.0, 600, now() - interval '20 days', -60, 'B3', 1.5);
  perform pg_temp.ok('a6_same_sensor_prev_0p_not_blocking', (res->'body'->>'points_earned')::int = 100, res::text);
exception when others then
  perform pg_temp.ok('block_a6_hour', false, sqlerrm);
end $$;

-- ───────────────────────── A6: sensor_latest·sensor_readings ─────────────────────────
do $$
declare
  u1 uuid := (public.fn_create_user('t-latest-1')->'body'->>'user_id')::uuid;
  u2 uuid := (public.fn_create_user('t-latest-2')->'body'->>'user_id')::uuid;
  u3 uuid := (public.fn_create_user('t-latest-3')->'body'->>'user_id')::uuid;
  t1 timestamptz := '2026-12-01T00:00:00Z';
  t2 timestamptz := '2026-12-01T00:05:00Z';
  r1 jsonb;
  r2 jsonb;
begin
  delete from public.sensor_latest where sensor_id = 'S908';
  perform public.fn_save_collection(u1, gen_random_uuid(), 'S908', 5.00, 500, t2, -60, 'B4', 4.0);
  perform pg_temp.ok('latest_first_insert',
    (select measured_at = t2 and temperature_c = 5.00 and source = 'APP' from public.sensor_latest where sensor_id = 'S908'));

  -- 더 오래된 측정은 최신값을 바꾸지 않는다
  perform public.fn_save_collection(u2, gen_random_uuid(), 'S908', 4.00, 400, t1, -60, 'B3', 3.0);
  perform pg_temp.ok('latest_older_does_not_move',
    (select measured_at = t2 and temperature_c = 5.00 from public.sensor_latest where sensor_id = 'S908'));

  -- 더 최근 측정은 바꾼다
  perform public.fn_save_collection(u3, gen_random_uuid(), 'S908', 6.00, 700, t2 + interval '1 minute', -60, 'B4', 5.0);
  perform pg_temp.ok('latest_newer_moves',
    (select measured_at = t2 + interval '1 minute' and temperature_c = 6.00 and eco2_ppm = 700
     from public.sensor_latest where sensor_id = 'S908'));

  -- 두 사람이 같은 패킷 → 수집 2건, 측정 기록 1행
  r1 := public.fn_save_collection(u1, gen_random_uuid(), 'S908', 2.50, 450, t1 - interval '1 hour', -60, 'B3', 2.0);
  r2 := public.fn_save_collection(u2, gen_random_uuid(), 'S908', 2.50, 450, t1 - interval '1 hour', -60, 'B3', 2.0);
  perform pg_temp.ok('two_users_same_reading_both_saved',
    (r1->>'status')::int = 201 and (r2->>'status')::int = 201
    and (select count(*) from public.collections where sensor_id = 'S908' and measured_at = t1 - interval '1 hour') = 2,
    r1::text || ' / ' || r2::text);
  perform pg_temp.ok('two_users_same_reading_one_row',
    (select count(*) from public.sensor_readings where sensor_id = 'S908' and measured_at = t1 - interval '1 hour') = 1);
exception when others then
  perform pg_temp.ok('block_latest', false, sqlerrm);
end $$;

-- ───────────────────────── A6: 누적 수집 보상 ─────────────────────────
do $$
declare
  u   uuid := (public.fn_create_user('t-milestone-1')->'body'->>'user_id')::uuid;
  v   uuid := (public.fn_create_user('t-milestone-2')->'body'->>'user_id')::uuid;
  res jsonb;
  r5  uuid := gen_random_uuid();
  ok_before boolean := true;
  i   integer;
begin
  for i in 1..4 loop
    res := public.fn_save_collection(u, gen_random_uuid(), 'S901', 3.0, 600, now(), -60, 'B3', 1.5);
    if res->'body'->'new_items' <> '[]'::jsonb then ok_before := false; end if;
  end loop;
  perform pg_temp.ok('milestone_none_before_5', ok_before);

  -- 5번째(0P 수집도 센다) → 숏패딩
  res := public.fn_save_collection(u, r5, 'S901', 3.0, 600, now(), -60, 'B3', 1.5);
  perform pg_temp.ok('milestone_5_grants_padding',
    res->'body'->'new_items' = '[{"item_id":"padding_short_01","name":"숏패딩"}]'::jsonb
    and (res->'body'->>'points_earned')::int = 0, res::text);
  perform pg_temp.ok('milestone_owned_source',
    (select source from public.closet_items where user_id = u and item_id = 'padding_short_01') = 'MILESTONE');

  -- 5번째 재시도: 같은 응답, 중복 지급 없음
  perform pg_temp.ok('milestone_replay_same',
    public.fn_save_collection(u, r5, 'S901', 3.0, 600, (select measured_at from public.collections where user_id = u and request_id = r5), -60, 'B3', 1.5) = res);

  res := public.fn_save_collection(u, gen_random_uuid(), 'S901', 3.0, 600, now(), -60, 'B3', 1.5);
  perform pg_temp.ok('milestone_6th_none', res->'body'->'new_items' = '[]'::jsonb, res::text);
  perform pg_temp.ok('milestone_exactly_once',
    (select count(*) from public.closet_items where user_id = u and source = 'MILESTONE') = 1);

  -- 이미 가진 옷이면 5번째에도 주지 않는다
  insert into public.closet_items (user_id, item_id, source) values (v, 'padding_short_01', 'MILESTONE');
  for i in 1..5 loop
    res := public.fn_save_collection(v, gen_random_uuid(), 'S902', 3.0, 600, now(), -60, 'B3', 1.5);
  end loop;
  perform pg_temp.ok('milestone_already_owned_not_listed', res->'body'->'new_items' = '[]'::jsonb, res::text);
exception when others then
  perform pg_temp.ok('block_milestone', false, sqlerrm);
end $$;

-- ───────────────────────── A7 fn_feedback ─────────────────────────
do $$
declare
  u   uuid := (public.fn_create_user('t-fb-1')->'body'->>'user_id')::uuid;
  u2  uuid := (public.fn_create_user('t-fb-2')->'body'->>'user_id')::uuid;
  u3  uuid := (public.fn_create_user('t-fb-3')->'body'->>'user_id')::uuid;
  res jsonb;
  fid uuid;
begin
  res := public.fn_feedback(u, 'COLD', 'B3', 1.6);
  perform pg_temp.ok('feedback_200',
    (res->>'status')::int = 200 and (res->'body'->>'feedback_offset_c')::numeric = -0.5
    and (res->'body'->>'points_earned')::int = 20
    and (select count(*) from jsonb_object_keys(res->'body')) = 2, res::text);
  select id into fid from public.feedback where user_id = u;
  perform pg_temp.ok('feedback_ledger_ref',
    (select count(*) from public.point_ledger where user_id = u and reason = 'FEEDBACK' and amount = 20 and ref_id = fid::text) = 1);

  res := public.fn_feedback(u, 'HOT', 'B3', 1.6);
  perform pg_temp.ok('feedback_twice_409',
    (res->>'status')::int = 409 and res->'body'->'error'->>'code' = 'FEEDBACK_ALREADY_DONE', res::text);
  perform pg_temp.ok('feedback_twice_no_change',
    (select feedback_offset_c from public.users where id = u) = -0.5
    and (select count(*) from public.point_ledger where user_id = u) = 1);

  update public.users set feedback_offset_c = -3.0 where id = u2;
  res := public.fn_feedback(u2, 'COLD', 'B2', -2.0);
  perform pg_temp.ok('feedback_clamp_minus_3', (res->'body'->>'feedback_offset_c')::numeric = -3.0, res::text);

  update public.users set feedback_offset_c = 2.5 where id = u3;
  res := public.fn_feedback(u3, 'HOT', 'B5', 12.0);
  perform pg_temp.ok('feedback_hot_to_plus_3', (res->'body'->>'feedback_offset_c')::numeric = 3.0, res::text);

  res := public.fn_feedback(u3, 'WARM', 'B5', 12.0);
  perform pg_temp.ok('feedback_invalid_feel_400', (res->>'status')::int = 400, res::text);
exception when others then
  perform pg_temp.ok('block_feedback', false, sqlerrm);
end $$;

-- ───────────────────────── A12 fn_redeem ─────────────────────────
do $$
declare
  u       uuid := (public.fn_create_user('t-redeem-1')->'body'->>'user_id')::uuid;
  rw_one  integer;
  rw_off  integer;
  rw_seed integer := (select id from public.rewards where name = '학생식당 아침밥');
  rq      uuid := gen_random_uuid();
  rx      uuid := gen_random_uuid();
  res     jsonb;
  res2    jsonb;
  cid     uuid;
  exp_ts  timestamptz := (((now() at time zone 'Asia/Seoul')::date + 7 + time '23:59:59') at time zone 'Asia/Seoul');
  seed_stock integer := (select stock from public.rewards where name = '학생식당 아침밥');
begin
  insert into public.rewards (name, cost, stock, valid_days) values ('테스트 한 장', 100, 1, 7) returning id into rw_one;
  insert into public.rewards (name, cost, stock, valid_days, active) values ('판매 중지', 10, 5, 7, false) returning id into rw_off;
  insert into public.point_ledger (user_id, amount, reason) values (u, 100, 'COLLECT'), (u, 100, 'COLLECT');

  -- 잔액 부족 → 409, 저장 없음, 수량 그대로
  res := public.fn_redeem(u, rx, rw_seed);
  perform pg_temp.ok('redeem_insufficient_409',
    (res->>'status')::int = 409 and res->'body'->'error'->>'code' = 'INSUFFICIENT_POINTS', res::text);
  perform pg_temp.ok('redeem_insufficient_nothing_stored',
    not exists (select 1 from public.coupons where user_id = u)
    and (select stock from public.rewards where id = rw_seed) = seed_stock);

  -- 성공
  res := public.fn_redeem(u, rq, rw_one);
  cid := (res->'body'->>'coupon_id')::uuid;
  perform pg_temp.ok('redeem_201',
    (res->>'status')::int = 201 and res->'body'->>'reward_name' = '테스트 한 장'
    and (res->'body'->>'balance')::int = 100, res::text);
  perform pg_temp.ok('redeem_body_keys_exact',
    (select array_agg(k order by k) from jsonb_object_keys(res->'body') k)
    = array['balance', 'code', 'coupon_id', 'expires_at', 'reward_name'], res::text);
  perform pg_temp.ok('redeem_code_format', res->'body'->>'code' ~ '^[0-9A-Z]{8}$', res::text);
  perform pg_temp.ok('redeem_stock_decremented', (select stock from public.rewards where id = rw_one) = 0);
  perform pg_temp.ok('redeem_ledger_ref_coupon',
    (select count(*) from public.point_ledger where user_id = u and reason = 'REDEEM' and amount = -100 and ref_id = cid::text) = 1);
  perform pg_temp.ok('redeem_expires_at_kst_end_of_day',
    (select expires_at = exp_ts from public.coupons where id = cid)
    and (select (expires_at at time zone 'Asia/Seoul')::time = time '23:59:59' from public.coupons where id = cid)
    and res->'body'->>'expires_at' = to_char(exp_ts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    and res->'body'->>'expires_at' like '%T14:59:59Z', res::text);

  -- 재시도: 같은 응답, 쿠폰·차감 추가 없음
  res2 := public.fn_redeem(u, rq, rw_one);
  perform pg_temp.ok('redeem_replay_identical', res2 = res, res2::text);
  perform pg_temp.ok('redeem_replay_no_side_effect',
    (select count(*) from public.coupons where user_id = u) = 1
    and (select count(*) from public.point_ledger where user_id = u and reason = 'REDEEM') = 1);

  -- 같은 request_id, 다른 품목 → 409
  res2 := public.fn_redeem(u, rq, rw_seed);
  perform pg_temp.ok('redeem_conflict_409', res2->'body'->'error'->>'code' = 'REQUEST_ID_CONFLICT', res2::text);

  -- 수량 0 / 판매 중지 → OUT_OF_STOCK, 없는 품목 → 404
  res2 := public.fn_redeem(u, gen_random_uuid(), rw_one);
  perform pg_temp.ok('redeem_stock_zero_409',
    (res2->>'status')::int = 409 and res2->'body'->'error'->>'code' = 'OUT_OF_STOCK', res2::text);
  res2 := public.fn_redeem(u, gen_random_uuid(), rw_off);
  perform pg_temp.ok('redeem_inactive_409', res2->'body'->'error'->>'code' = 'OUT_OF_STOCK', res2::text);
  res2 := public.fn_redeem(u, gen_random_uuid(), -1);
  perform pg_temp.ok('redeem_not_found_404',
    (res2->>'status')::int = 404 and res2->'body'->'error'->>'code' = 'NOT_FOUND', res2::text);

  -- 오류는 저장하지 않으므로, 잔액을 채운 뒤 같은 request_id로 다시 보내면 성공한다
  insert into public.point_ledger (user_id, amount, reason) values (u, 1000, 'COLLECT');
  res2 := public.fn_redeem(u, rx, rw_seed);
  perform pg_temp.ok('redeem_error_not_stored_retry_succeeds',
    (res2->>'status')::int = 201 and (res2->'body'->>'balance')::int = 100, res2::text);
exception when others then
  perform pg_temp.ok('block_redeem', false, sqlerrm);
end $$;

-- 쿠폰 코드 여러 장: 형식·중복 없음
do $$
declare
  u   uuid := (public.fn_create_user('t-redeem-many')->'body'->>'user_id')::uuid;
  rw  integer;
  res jsonb;
  bad integer := 0;
  i   integer;
begin
  insert into public.rewards (name, cost, stock, valid_days) values ('코드 시험', 1, 60, 1) returning id into rw;   -- 수량은 남게 해서 잔액 부족을 본다
  insert into public.point_ledger (user_id, amount, reason) values (u, 50, 'COLLECT');
  for i in 1..50 loop
    res := public.fn_redeem(u, gen_random_uuid(), rw);
    if (res->>'status')::int <> 201 or res->'body'->>'code' !~ '^[0-9A-Z]{8}$' then bad := bad + 1; end if;
  end loop;
  perform pg_temp.ok('redeem_50_codes_format', bad = 0, bad::text);
  perform pg_temp.ok('redeem_50_codes_distinct',
    (select count(distinct code) from public.coupons where user_id = u) = 50);
  perform pg_temp.ok('redeem_balance_zero_then_insufficient',
    public.fn_redeem(u, gen_random_uuid(), rw)->'body'->'error'->>'code' = 'INSUFFICIENT_POINTS');
exception when others then
  perform pg_temp.ok('block_redeem_many', false, sqlerrm);
end $$;

-- ───────────────────────── A14 fn_request ─────────────────────────
do $$
declare
  u    uuid := (public.fn_create_user('t-req-1')->'body'->>'user_id')::uuid;
  u2   uuid := (public.fn_create_user('t-req-2')->'body'->>'user_id')::uuid;
  r1   uuid := gen_random_uuid();
  r3   uuid := gen_random_uuid();
  res1 jsonb;
  res  jsonb;
begin
  res1 := public.fn_request(u, r1, 'COLD_SENSITIVE', '손이 시려요');
  perform pg_temp.ok('request_auto_applied',
    (res1->>'status')::int = 201 and res1->'body'->>'status' = 'AUTO_APPLIED'
    and (res1->'body'->>'request_offset_c')::numeric = -0.5
    and (select count(*) from jsonb_object_keys(res1->'body')) = 2, res1::text);
  res := public.fn_request(u, gen_random_uuid(), 'COLD_SENSITIVE', null);
  perform pg_temp.ok('request_second_to_minus_1', (res->'body'->>'request_offset_c')::numeric = -1.0, res::text);

  -- 주간 한도(2) 초과 → 409, REJECTED로 기록
  res := public.fn_request(u, r3, 'COLD_SENSITIVE', null);
  perform pg_temp.ok('request_limit_409',
    (res->>'status')::int = 409 and res->'body'->'error'->>'code' = 'REQUEST_LIMIT_EXCEEDED', res::text);
  perform pg_temp.ok('request_limit_stored_rejected',
    (select status = 'REJECTED' and reason_code = 'REQUEST_LIMIT_EXCEEDED' and response_status = 409
     from public.user_requests where user_id = u and request_id = r3));

  -- 409였던 요청의 재시도 → 다시 409, 같은 본문
  perform pg_temp.ok('request_replay_409_again', public.fn_request(u, r3, 'COLD_SENSITIVE', null) = res);
  -- 201이었던 요청의 재시도 → 처음 응답(-0.5) 그대로
  perform pg_temp.ok('request_replay_201_identical', public.fn_request(u, r1, 'COLD_SENSITIVE', '손이 시려요') = res1);
  -- 같은 request_id, 다른 메시지 → 409 REQUEST_ID_CONFLICT
  res := public.fn_request(u, r1, 'COLD_SENSITIVE', '발이 시려요');
  perform pg_temp.ok('request_conflict_message_409', res->'body'->'error'->>'code' = 'REQUEST_ID_CONFLICT', res::text);
  res := public.fn_request(u, r1, 'HOT_SENSITIVE', '손이 시려요');
  perform pg_temp.ok('request_conflict_type_409', res->'body'->'error'->>'code' = 'REQUEST_ID_CONFLICT', res::text);

  -- 종류별로 따로 센다: HOT은 아직 0회
  res := public.fn_request(u, gen_random_uuid(), 'HOT_SENSITIVE', null);
  perform pg_temp.ok('request_limit_per_type',
    res->'body'->>'status' = 'AUTO_APPLIED' and (res->'body'->>'request_offset_c')::numeric = -0.5, res::text);

  -- -1.0에서 멈춘다
  update public.users set request_offset_c = -1.0 where id = u2;
  res := public.fn_request(u2, gen_random_uuid(), 'COLD_SENSITIVE', null);
  perform pg_temp.ok('request_clamp_minus_1', (res->'body'->>'request_offset_c')::numeric = -1.0, res::text);

  res := public.fn_request(u2, gen_random_uuid(), 'NOPE', null);
  perform pg_temp.ok('request_invalid_type_400', (res->>'status')::int = 400, res::text);
  res := public.fn_request(u2, gen_random_uuid(), 'HOT_SENSITIVE', repeat('가', 101));
  perform pg_temp.ok('request_message_too_long_400', (res->>'status')::int = 400, res::text);
exception when others then
  perform pg_temp.ok('block_request', false, sqlerrm);
end $$;

-- 주간 횟수: 지난주·REJECTED는 세지 않고, 월요일 0시(KST) 정각은 이번 주
do $$
declare
  u  uuid := (public.fn_create_user('t-req-week-1')->'body'->>'user_id')::uuid;
  v  uuid := (public.fn_create_user('t-req-week-2')->'body'->>'user_id')::uuid;
  ws timestamptz := date_trunc('week', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
  res jsonb;
begin
  perform pg_temp.ok('week_start_is_monday_kst_midnight',
    extract(isodow from ws at time zone 'Asia/Seoul') = 1 and (ws at time zone 'Asia/Seoul')::time = time '00:00');

  insert into public.user_requests (user_id, request_id, request_type, status, created_at, response, response_status) values
    (u, gen_random_uuid(), 'COLD_SENSITIVE', 'AUTO_APPLIED', ws - interval '1 second', '{}', 201),
    (u, gen_random_uuid(), 'COLD_SENSITIVE', 'APPROVED',     ws - interval '1 day', '{}', 201);
  insert into public.user_requests (user_id, request_id, request_type, status, reason_code, response, response_status) values
    (u, gen_random_uuid(), 'COLD_SENSITIVE', 'REJECTED', 'REQUEST_LIMIT_EXCEEDED', '{}', 409),
    (u, gen_random_uuid(), 'COLD_SENSITIVE', 'REJECTED', 'REQUEST_DISABLED', '{}', 409),
    (u, gen_random_uuid(), 'COLD_SENSITIVE', 'REJECTED', 'OPERATOR_REJECTED', '{}', 201);
  res := public.fn_request(u, gen_random_uuid(), 'COLD_SENSITIVE', null);
  perform pg_temp.ok('week_excludes_rejected_and_last_week_1', res->'body'->>'status' = 'AUTO_APPLIED', res::text);
  res := public.fn_request(u, gen_random_uuid(), 'COLD_SENSITIVE', null);
  perform pg_temp.ok('week_excludes_rejected_and_last_week_2', res->'body'->>'status' = 'AUTO_APPLIED', res::text);
  res := public.fn_request(u, gen_random_uuid(), 'COLD_SENSITIVE', null);
  perform pg_temp.ok('week_third_409', res->'body'->'error'->>'code' = 'REQUEST_LIMIT_EXCEEDED', res::text);

  -- 월요일 0시 정각 1건 + 이번 주 PENDING 1건 → 한도 2 도달
  insert into public.user_requests (user_id, request_id, request_type, status, created_at, response, response_status) values
    (v, gen_random_uuid(), 'HOT_SENSITIVE', 'AUTO_APPLIED', ws, '{}', 201),
    (v, gen_random_uuid(), 'HOT_SENSITIVE', 'PENDING',      now(), '{}', 201);
  res := public.fn_request(v, gen_random_uuid(), 'HOT_SENSITIVE', null);
  perform pg_temp.ok('week_counts_monday_midnight_and_pending',
    res->'body'->'error'->>'code' = 'REQUEST_LIMIT_EXCEEDED', res::text);
exception when others then
  perform pg_temp.ok('block_request_week', false, sqlerrm);
end $$;

-- 사용 중지 → 409 REQUEST_DISABLED (기준은 끝에 되돌린다)
update public.request_rules set enabled = false where request_type = 'HOT_SENSITIVE';
do $$
declare
  u   uuid := (public.fn_create_user('t-req-disabled')->'body'->>'user_id')::uuid;
  r   uuid := gen_random_uuid();
  res jsonb;
begin
  res := public.fn_request(u, r, 'HOT_SENSITIVE', null);
  perform pg_temp.ok('request_disabled_409',
    (res->>'status')::int = 409 and res->'body'->'error'->>'code' = 'REQUEST_DISABLED', res::text);
  perform pg_temp.ok('request_disabled_stored',
    (select status = 'REJECTED' and reason_code = 'REQUEST_DISABLED' and response_status = 409
     from public.user_requests where user_id = u and request_id = r));
  perform pg_temp.ok('request_disabled_offset_unchanged', (select request_offset_c from public.users where id = u) = 0);
  perform pg_temp.ok('request_disabled_replay_409', public.fn_request(u, r, 'HOT_SENSITIVE', null) = res);
exception when others then
  perform pg_temp.ok('block_request_disabled', false, sqlerrm);
end $$;
update public.request_rules set enabled = true where request_type = 'HOT_SENSITIVE';

-- 자동 반영 끔 → PENDING, 그리고 B11 검토
update public.request_rules set auto_apply = false where request_type = 'COLD_SENSITIVE';
do $$
declare
  u   uuid := (public.fn_create_user('t-review-1')->'body'->>'user_id')::uuid;
  r1  uuid := gen_random_uuid();
  p1  jsonb;
  res jsonb;
  id1 bigint;
  id2 bigint;
begin
  p1 := public.fn_request(u, r1, 'COLD_SENSITIVE', '추워요');
  perform pg_temp.ok('request_pending_201',
    (p1->>'status')::int = 201 and p1->'body'->>'status' = 'PENDING'
    and (p1->'body'->>'request_offset_c')::numeric = 0, p1::text);
  perform public.fn_request(u, gen_random_uuid(), 'COLD_SENSITIVE', null);
  select id into id1 from public.user_requests where user_id = u and request_id = r1;
  select id into id2 from public.user_requests where user_id = u and request_id <> r1;

  -- 승인 → 보정 반영
  res := public.fn_review_request(id1, 'APPROVE', 'admin@example.com');
  perform pg_temp.ok('review_approve_200',
    (res->>'status')::int = 200 and (res->'body'->>'id')::bigint = id1 and res->'body'->>'status' = 'APPROVED'
    and (res->'body'->>'request_offset_c')::numeric = -0.5 and res->'body'->>'reviewed_by' = 'admin@example.com'
    and (select count(*) from jsonb_object_keys(res->'body')) = 4, res::text);
  perform pg_temp.ok('review_approve_stored',
    (select status = 'APPROVED' and reason_code = 'NONE' and reviewed_by = 'admin@example.com' and response_status = 201
     from public.user_requests where id = id1)
    and (select request_offset_c from public.users where id = u) = -0.5);

  -- 다시 처리 → 409
  res := public.fn_review_request(id1, 'REJECT', 'admin@example.com');
  perform pg_temp.ok('review_already_reviewed_409',
    (res->>'status')::int = 409 and res->'body'->'error'->>'code' = 'REQUEST_ALREADY_REVIEWED', res::text);

  -- 반려 → 보정 그대로
  res := public.fn_review_request(id2, 'REJECT', 'ops@example.com');
  perform pg_temp.ok('review_reject_200',
    res->'body'->>'status' = 'REJECTED' and (res->'body'->>'request_offset_c')::numeric = -0.5, res::text);
  perform pg_temp.ok('review_reject_stored',
    (select status = 'REJECTED' and reason_code = 'OPERATOR_REJECTED' and reviewed_by = 'ops@example.com'
     from public.user_requests where id = id2));

  -- 처음 A14 응답(PENDING)은 검토 뒤에도 그대로 재생된다
  perform pg_temp.ok('request_replay_after_review_same', public.fn_request(u, r1, 'COLD_SENSITIVE', '추워요') = p1);

  res := public.fn_review_request(-1, 'APPROVE', 'admin@example.com');
  perform pg_temp.ok('review_not_found_404',
    (res->>'status')::int = 404 and res->'body'->'error'->>'code' = 'NOT_FOUND', res::text);
  res := public.fn_review_request(id1, 'MAYBE', 'admin@example.com');
  perform pg_temp.ok('review_invalid_decision_400', (res->>'status')::int = 400, res::text);

  -- 반려된 1건은 세지 않으므로(승인 1건만) 한 번 더 보낼 수 있다
  res := public.fn_request(u, gen_random_uuid(), 'COLD_SENSITIVE', null);
  perform pg_temp.ok('review_rejected_frees_quota', res->'body'->>'status' = 'PENDING', res::text);
exception when others then
  perform pg_temp.ok('block_review', false, sqlerrm);
end $$;
update public.request_rules set auto_apply = true where request_type = 'COLD_SENSITIVE';

-- ───────────────────────── 실행 권한 ─────────────────────────
do $$
declare
  f text;
  bad text := '';
begin
  foreach f in array array[
    'public.fn_points_config()',
    'public.fn_create_user(text)',
    'public.fn_save_collection(uuid, uuid, text, numeric, integer, timestamptz, integer, text, numeric)',
    'public.fn_feedback(uuid, text, text, numeric)',
    'public.fn_redeem(uuid, uuid, integer)',
    'public.fn_request(uuid, uuid, text, text)',
    'public.fn_review_request(bigint, text, text)'
  ] loop
    if has_function_privilege('anon', f, 'execute') then bad := bad || ' anon:' || f; end if;
    if has_function_privilege('authenticated', f, 'execute') then bad := bad || ' authenticated:' || f; end if;
    if not has_function_privilege('service_role', f, 'execute') then bad := bad || ' service_role-missing:' || f; end if;
  end loop;
  perform pg_temp.ok('grants_only_service_role', bad = '', bad);
  -- 함수 6개 + 설정 1개 + C1 저장 함수 1개(20261202000100_sync_readings.sql) + 잔액 집계 1개(20261203000100_point_balances.sql)
  -- + 운영자 지급 2개(20261206000000_admin_grants.sql) + 학번 로그인 시도 예약 1개(20261206000200_student_pin.sql)
  -- + 수집 기록 요약 1개(20261211000000_favorite_sensors.sql) 말고 새 public 함수가 없다(init의 보조 함수 2개 포함 15개).
  -- 운영자 지급 함수의 동작·권한은 admin_grants_test.sql, fn_pin_login_attempt는 student_id_test.sql,
  -- fn_personal_visits는 favorite_sensors_test.sql에서 본다.
  -- fn_save_lab_readings·fn_point_balances의 권한은 각자의 테스트 파일에서 본다. 정기 작업 함수는 private 스키마라 세지 않는다
  perform pg_temp.ok('function_count',
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public') = 15);
  -- 모든 fn_ 함수가 security invoker이고 search_path=''
  perform pg_temp.ok('functions_invoker_empty_search_path',
    (select bool_and(not p.prosecdef and p.proconfig @> array['search_path=""'])
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'fn\_%'),
    (select string_agg(p.proname || ':' || coalesce(array_to_string(p.proconfig, ','), 'null'), ' ')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'fn\_%'));
exception when others then
  perform pg_temp.ok('block_grants', false, sqlerrm);
end $$;

-- ───────────────────────── 결과 ─────────────────────────
select format('%s %s%s', case when ok then 'PASS' else 'FAIL' end, name,
              case when ok or detail is null then '' else ' — ' || detail end)
from pg_temp.t_results order by seq;

select format('RESULT passed=%s total=%s', count(*) filter (where ok), count(*)) from pg_temp.t_results;

do $$
begin
  if exists (select 1 from pg_temp.t_results where not ok) then
    raise exception 'SQL 테스트 실패: %', (select string_agg(name, ', ' order by seq) from pg_temp.t_results where not ok);
  end if;
end $$;
