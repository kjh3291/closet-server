-- 캠퍼스 옷장 DB 함수 6개 (설계 3.4·4.3, API 명세 openapi v0.3.0)
--
-- 공통 규칙
--  · 모든 함수는 jsonb {"status": HTTP 코드, "body": 응답 본문}을 돌려준다. API 라우트는 그대로 내보낸다.
--    오류 본문은 {"error": {"code", "message"}} 형식이다.
--  · security invoker + search_path = '' 이므로 모든 이름에 public. 을 붙인다.
--  · 실행 권한은 service_role(API 서버)에만 준다 (파일 맨 아래).
--  · 같은 사용자의 동시 요청은 사용자 행을 FOR UPDATE로 먼저 잠가 한 줄로 세운다.
--  · 재시도(같은 request_id): 저장해 둔 처음 응답(response 열)을 그대로 돌려준다.
--    같은 request_id에 내용이 다르면 409 REQUEST_ID_CONFLICT. 비교는 값으로 한다.
--  · 하루 = 한국 날짜(kst_day), 주 = 한국 시간 월요일 0시부터.

-- ───────────────────────── 포인트 수치 (한 곳에서만 정한다) ─────────────────────────
-- 설계 7.4 "팀 확인 후 확정". 값을 바꿀 때는 이 함수만 고친다.
--   collect_points  : 수집 1회 적립 (collections.points_earned 제약이 0·100이라 바꾸면 그 제약도 같이 바꾼다)
--   daily_cap       : 하루 수집 적립 한도
--   feedback_points : 체감 피드백 1회 적립
create function public.fn_points_config(
  out collect_points  integer,
  out daily_cap       integer,
  out feedback_points integer
)
language sql
immutable
set search_path = ''
as $$ select 100, 300, 20 $$;

-- ───────────────────────── A1 사용자 생성 ─────────────────────────
-- 사용자를 만들고 가입 지급 의복(is_default)을 모두 보유·착용시킨다.
-- 토큰 원문은 라우트가 만들어 응답에 붙인다. 여기서는 해시만 받는다.
create function public.fn_create_user(p_token_hash text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_items   jsonb;
begin
  insert into public.users (token_hash) values (p_token_hash)
  returning id into v_user_id;

  insert into public.closet_items (user_id, item_id, source)
  select v_user_id, c.id, 'DEFAULT'
  from public.clothes c
  where c.is_default;

  -- 부위마다 한 벌만 입는다. 같은 부위에 가입 지급 옷이 둘이면 id 순으로 앞의 것.
  insert into public.wearing (user_id, slot, item_id)
  select distinct on (c.slot) v_user_id, c.slot, c.id
  from public.clothes c
  where c.is_default
  order by c.slot, c.id;

  -- 응답 순서: 아우터·상의·하의·소품 (API 예시 순서)
  select coalesce(jsonb_agg(c.id order by array_position(array['OUTER', 'TOP', 'BOTTOM', 'ACC'], c.slot), c.id), '[]'::jsonb)
  into v_items
  from public.clothes c
  where c.is_default;

  return jsonb_build_object(
    'status', 201,
    'body', jsonb_build_object('user_id', v_user_id, 'default_items', v_items)
  );
end;
$$;

-- ───────────────────────── A6 수집 저장 ─────────────────────────
-- 라우트가 검증 1~8단계와 체감 기온·구간 계산을 마친 뒤 부른다.
-- 2단계(같은 request_id)와 4단계(활성 센서)는 잠금 안에서 다시 확인한다.
create function public.fn_save_collection(
  p_user_id       uuid,
  p_request_id    uuid,
  p_sensor_id     text,
  p_temperature_c numeric,
  p_eco2_ppm      integer,
  p_measured_at   timestamptz,
  p_rssi          integer,
  p_band          text,
  p_feel_temp_c   numeric
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_cfg          record;
  v_old          public.collections%rowtype;
  v_sensor_name  text;
  v_id           uuid := gen_random_uuid();      -- 응답에 넣으려고 먼저 만든다
  v_today        date := (now() at time zone 'Asia/Seoul')::date;
  v_temp         numeric := round(p_temperature_c, 2);
  v_points       integer;
  v_reason       text;
  v_today_before integer;
  v_balance      integer;
  v_count        integer;
  v_new_items    jsonb;
  v_body         jsonb;
begin
  select * into v_cfg from public.fn_points_config();

  -- 1) 사용자 행 잠금: 같은 사용자의 동시 수집을 한 줄로 세운다
  perform 1 from public.users u where u.id = p_user_id for update;
  if not found then
    return jsonb_build_object('status', 401, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'UNAUTHORIZED', 'message', '다시 시작해 주세요')));
  end if;

  -- 2) 같은 request_id: 내용이 같으면 처음 응답, 다르면 409
  select * into v_old
  from public.collections c
  where c.user_id = p_user_id and c.request_id = p_request_id;
  if found then
    if v_old.sensor_id = p_sensor_id
       and v_old.temperature_c = v_temp
       and v_old.eco2_ppm = p_eco2_ppm
       and v_old.measured_at = p_measured_at
       and v_old.rssi = p_rssi then
      return jsonb_build_object('status', 201, 'body', v_old.response);
    end if;
    return jsonb_build_object('status', 409, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'REQUEST_ID_CONFLICT', 'message', '같은 요청 번호로 다른 내용을 보냈습니다')));
  end if;

  -- 구간은 응답에 그대로 나가므로 형식만 확인한다 (계산은 라우트 몫)
  if p_band is null or p_band not in ('B1', 'B2', 'B3', 'B4', 'B5', 'B6') or p_feel_temp_c is null then
    return jsonb_build_object('status', 400, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'INVALID_FIELD', 'message', 'band 또는 feel_temp_c가 올바르지 않습니다')));
  end if;

  -- 3) 등록된 활성 센서인가
  select s.name into v_sensor_name
  from public.sensors s
  where s.id = p_sensor_id and s.active;
  if not found then
    return jsonb_build_object('status', 404, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'UNKNOWN_SENSOR', 'message', '등록되지 않은 센서입니다')));
  end if;

  -- 4) 포인트 판단: 같은 센서 1시간 → 하루 한도 → 적립
  select coalesce(sum(pl.amount), 0)::integer into v_today_before
  from public.point_ledger pl
  where pl.user_id = p_user_id and pl.kst_day = v_today and pl.reason = 'COLLECT';

  if exists (
    select 1 from public.collections c
    where c.user_id = p_user_id
      and c.sensor_id = p_sensor_id
      and c.points_earned > 0
      and c.created_at > now() - interval '1 hour'
  ) then
    v_points := 0;
    v_reason := 'SAME_SENSOR_WITHIN_HOUR';
  elsif v_today_before + v_cfg.collect_points > v_cfg.daily_cap then
    -- 현재 수치(100·300)에서는 "오늘 합계 >= 300"과 같다. 수치가 바뀌어도 한도를 넘지 않게 이렇게 쓴다.
    v_points := 0;
    v_reason := 'DAILY_CAP';
  else
    v_points := v_cfg.collect_points;
    v_reason := 'OK';
  end if;

  select coalesce(sum(pl.amount), 0)::integer + v_points into v_balance
  from public.point_ledger pl
  where pl.user_id = p_user_id;

  -- 5) 누적 수집 보상: 이번 수집을 포함한 저장된 수집 전부를 센다 (0P 수집 포함, 개발 명세 P8 기본값)
  select count(*)::integer + 1 into v_count
  from public.collections c
  where c.user_id = p_user_id;

  with granted as (
    insert into public.closet_items (user_id, item_id, source)
    select p_user_id, cl.id, 'MILESTONE'
    from public.clothes cl
    where cl.milestone = v_count
    on conflict (user_id, item_id) do nothing          -- 이미 가진 옷은 다시 주지 않는다
    returning item_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('item_id', cl.id, 'name', cl.name) order by cl.id), '[]'::jsonb)
  into v_new_items
  from granted g
  join public.clothes cl on cl.id = g.item_id;

  -- 6) 응답(CollectionResult)을 만들고 수집과 함께 저장한다
  v_body := jsonb_build_object(
    'collection_id',        v_id,
    'sensor_name',          v_sensor_name,
    'temperature_c',        v_temp,
    'band',                 p_band,
    'feel_temp_c',          round(p_feel_temp_c, 2),
    'points_earned',        v_points,
    'points_reason',        v_reason,
    'today_collect_points', v_today_before + v_points,
    'daily_cap',            v_cfg.daily_cap,
    'balance',              v_balance,
    'new_items',            v_new_items
  );

  insert into public.collections
    (id, user_id, request_id, sensor_id, temperature_c, eco2_ppm, rssi, measured_at, points_earned, response)
  values
    (v_id, p_user_id, p_request_id, p_sensor_id, v_temp, p_eco2_ppm, p_rssi, p_measured_at, v_points, v_body);

  if v_points > 0 then
    insert into public.point_ledger (user_id, amount, reason, ref_id)
    values (p_user_id, v_points, 'COLLECT', v_id::text);
  end if;

  -- 전체 측정 기록: 같은 (센서, 측정 시각, 출처)는 한 번만 (두 사람이 같은 패킷을 올려도 1행)
  insert into public.sensor_readings (sensor_id, measured_at, source, temperature_c, eco2_ppm)
  values (p_sensor_id, p_measured_at, 'APP', v_temp, p_eco2_ppm)
  on conflict do nothing;

  -- 센서 최신값: 측정 시각이 더 최근일 때만 바꾼다
  insert into public.sensor_latest as sl (sensor_id, temperature_c, eco2_ppm, measured_at, source)
  values (p_sensor_id, v_temp, p_eco2_ppm, p_measured_at, 'APP')
  on conflict (sensor_id) do update
    set temperature_c = excluded.temperature_c,
        eco2_ppm      = excluded.eco2_ppm,
        measured_at   = excluded.measured_at,
        source        = excluded.source
    where sl.measured_at < excluded.measured_at;

  return jsonb_build_object('status', 201, 'body', v_body);
end;
$$;

-- ───────────────────────── A7 체감 피드백 ─────────────────────────
-- 한국 날짜 하루 1회. 보정 COLD -0.5 / OK 0 / HOT +0.5, -3.0~3.0에서 멈춘다. 20P 적립.
create function public.fn_feedback(
  p_user_id     uuid,
  p_feel        text,
  p_band        text,
  p_feel_temp_c numeric
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_cfg      record;
  v_delta    numeric;
  v_id       uuid := gen_random_uuid();
  v_offset   numeric;
begin
  select * into v_cfg from public.fn_points_config();

  v_delta := case p_feel when 'COLD' then -0.5 when 'OK' then 0 when 'HOT' then 0.5 end;
  if v_delta is null
     or p_band is null or p_band not in ('B1', 'B2', 'B3', 'B4', 'B5', 'B6')
     or p_feel_temp_c is null then
    return jsonb_build_object('status', 400, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'INVALID_FIELD', 'message', 'feel, band, feel_temp_c를 확인해 주세요')));
  end if;

  perform 1 from public.users u where u.id = p_user_id for update;
  if not found then
    return jsonb_build_object('status', 401, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'UNAUTHORIZED', 'message', '다시 시작해 주세요')));
  end if;

  -- 잠금 안에서 먼저 확인하고, 그래도 유일 제약에 걸리면(이론상 없음) 같은 409로 돌려준다
  if exists (
    select 1 from public.feedback f
    where f.user_id = p_user_id and f.kst_day = (now() at time zone 'Asia/Seoul')::date
  ) then
    return jsonb_build_object('status', 409, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'FEEDBACK_ALREADY_DONE', 'message', '오늘은 이미 피드백을 보냈어요')));
  end if;

  begin
    insert into public.feedback (id, user_id, feel, band, feel_temp_c)
    values (v_id, p_user_id, p_feel, p_band, round(p_feel_temp_c, 2));
  exception when unique_violation then
    return jsonb_build_object('status', 409, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'FEEDBACK_ALREADY_DONE', 'message', '오늘은 이미 피드백을 보냈어요')));
  end;

  update public.users u
  set feedback_offset_c = greatest(-3.0, least(3.0, u.feedback_offset_c + v_delta))
  where u.id = p_user_id
  returning u.feedback_offset_c into v_offset;

  insert into public.point_ledger (user_id, amount, reason, ref_id)
  values (p_user_id, v_cfg.feedback_points, 'FEEDBACK', v_id::text);

  return jsonb_build_object(
    'status', 200,
    'body', jsonb_build_object('feedback_offset_c', v_offset, 'points_earned', v_cfg.feedback_points)
  );
end;
$$;

-- ───────────────────────── A12 쿠폰 교환 ─────────────────────────
-- 품목 행을 잠그고 수량·잔액을 확인한 뒤 수량 -1, 쿠폰 발급, 포인트 차감.
-- 오류(404·409)는 저장하지 않는다. 같은 request_id로 다시 오면 처음부터 다시 판단한다.
create function public.fn_redeem(
  p_user_id    uuid,
  p_request_id uuid,
  p_reward_id  integer
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_alphabet constant text := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  v_old      public.coupons%rowtype;
  v_reward   public.rewards%rowtype;
  v_balance  integer;
  v_id       uuid := gen_random_uuid();
  v_expires  timestamptz;
  v_code     text;
  v_bytes    bytea;
  v_n        numeric;
  v_body     jsonb;
  v_attempt  integer := 0;
  v_constraint text;
  i          integer;
begin
  perform 1 from public.users u where u.id = p_user_id for update;
  if not found then
    return jsonb_build_object('status', 401, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'UNAUTHORIZED', 'message', '다시 시작해 주세요')));
  end if;

  -- 같은 request_id: 같은 품목이면 처음 응답, 다르면 409
  select * into v_old
  from public.coupons c
  where c.user_id = p_user_id and c.request_id = p_request_id;
  if found then
    if v_old.reward_id = p_reward_id then
      return jsonb_build_object('status', 201, 'body', v_old.response);
    end if;
    return jsonb_build_object('status', 409, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'REQUEST_ID_CONFLICT', 'message', '같은 요청 번호로 다른 내용을 보냈습니다')));
  end if;

  -- 품목 행 잠금 (설계 4.3)
  select * into v_reward from public.rewards r where r.id = p_reward_id for update;
  if not found then
    return jsonb_build_object('status', 404, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'NOT_FOUND', 'message', '없는 쿠폰 품목입니다')));
  end if;
  if not v_reward.active or v_reward.stock <= 0 then
    return jsonb_build_object('status', 409, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'OUT_OF_STOCK', 'message', '지금은 교환할 수 없는 품목이에요')));
  end if;

  select coalesce(sum(pl.amount), 0)::integer into v_balance
  from public.point_ledger pl
  where pl.user_id = p_user_id;
  if v_balance < v_reward.cost then
    return jsonb_build_object('status', 409, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'INSUFFICIENT_POINTS', 'message', '포인트가 부족해요')));
  end if;

  update public.rewards r set stock = r.stock - 1 where r.id = p_reward_id;

  -- 만료 = (오늘 한국 날짜 + 유효 일수) 23:59:59 한국 시간
  v_expires := ((now() at time zone 'Asia/Seoul')::date + v_reward.valid_days + time '23:59:59')
               at time zone 'Asia/Seoul';

  -- 쿠폰 코드: gen_random_uuid()의 난수 바이트로 0-9A-Z 8자리. random()은 예측 가능해서 쓰지 않는다.
  -- UUID v4의 6번·8번 바이트에는 버전·변형 비트가 섞여 있어 빼고, 나머지 14바이트(112비트)를
  -- 하나의 큰 수로 보고 36진수 8자리(약 41비트)를 뽑는다. 한쪽으로 쏠림은 무시할 만큼 작다.
  -- 코드가 이미 있으면(유일 제약 위반) 새로 만들어 다시 넣는다. 최대 10번.
  loop
    v_attempt := v_attempt + 1;
    v_bytes := uuid_send(gen_random_uuid());
    v_n := 0;
    for i in 0..15 loop
      if i not in (6, 8) then
        v_n := v_n * 256 + get_byte(v_bytes, i);
      end if;
    end loop;
    v_code := '';
    for i in 1..8 loop
      v_code := v_code || substr(c_alphabet, (mod(v_n, 36))::integer + 1, 1);
      v_n := div(v_n, 36);
    end loop;

    v_body := jsonb_build_object(
      'coupon_id',   v_id,
      'code',        v_code,
      'reward_name', v_reward.name,
      'expires_at',  to_char(v_expires at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'balance',     v_balance - v_reward.cost
    );

    begin
      insert into public.coupons (id, user_id, reward_id, request_id, code, expires_at, response)
      values (v_id, p_user_id, p_reward_id, p_request_id, v_code, v_expires, v_body);
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint <> 'coupons_code_key' or v_attempt >= 10 then
        raise;
      end if;
    end;
  end loop;

  insert into public.point_ledger (user_id, amount, reason, ref_id)
  values (p_user_id, -v_reward.cost, 'REDEEM', v_id::text);

  return jsonb_build_object('status', 201, 'body', v_body);
end;
$$;

-- ───────────────────────── A14 맞춤 요청 ─────────────────────────
-- 사용 중지·주간 한도 초과도 REJECTED로 기록하고 409를 돌려준다(응답 코드까지 저장).
-- 주간 횟수는 요청 종류별로, 한국 시간 월요일 0시부터 AUTO_APPLIED·PENDING·APPROVED만 센다.
-- 보정 누적은 -1.0~1.0에서 멈춘다 (개발 명세 P7 기본값).
create function public.fn_request(
  p_user_id      uuid,
  p_request_id   uuid,
  p_request_type text,
  p_message      text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_rule       public.request_rules%rowtype;
  v_old        public.user_requests%rowtype;
  v_offset     numeric;
  v_week_start timestamptz;
  v_used       integer;
  v_status     text;
  v_body       jsonb;
begin
  if p_message is not null and char_length(p_message) > 100 then
    return jsonb_build_object('status', 400, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'INVALID_FIELD', 'message', 'message는 100자 이하로 보내 주세요')));
  end if;

  -- 판단 기준 행 → 사용자 행 순서로 잠근다 (설계 4.3)
  select * into v_rule from public.request_rules r where r.request_type = p_request_type for update;
  if not found then
    return jsonb_build_object('status', 400, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'INVALID_FIELD', 'message', 'request_type이 올바르지 않습니다')));
  end if;

  select u.request_offset_c into v_offset from public.users u where u.id = p_user_id for update;
  if not found then
    return jsonb_build_object('status', 401, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'UNAUTHORIZED', 'message', '다시 시작해 주세요')));
  end if;

  -- 같은 request_id: 같은 내용이면 처음 응답과 처음 상태 코드(409였으면 409)
  select * into v_old
  from public.user_requests ur
  where ur.user_id = p_user_id and ur.request_id = p_request_id;
  if found then
    if v_old.request_type = p_request_type and v_old.message is not distinct from p_message then
      return jsonb_build_object('status', v_old.response_status, 'body', v_old.response);
    end if;
    return jsonb_build_object('status', 409, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'REQUEST_ID_CONFLICT', 'message', '같은 요청 번호로 다른 내용을 보냈습니다')));
  end if;

  -- 사용 중지
  if not v_rule.enabled then
    v_body := jsonb_build_object('error',
      jsonb_build_object('code', 'REQUEST_DISABLED', 'message', '지금은 받지 않는 요청이에요'));
    insert into public.user_requests
      (user_id, request_id, request_type, status, reason_code, message, response, response_status)
    values
      (p_user_id, p_request_id, p_request_type, 'REJECTED', 'REQUEST_DISABLED', p_message, v_body, 409);
    return jsonb_build_object('status', 409, 'body', v_body);
  end if;

  -- 주간 한도 (거절된 요청은 세지 않는다)
  v_week_start := date_trunc('week', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
  select count(*)::integer into v_used
  from public.user_requests ur
  where ur.user_id = p_user_id
    and ur.request_type = p_request_type
    and ur.created_at >= v_week_start
    and ur.status in ('AUTO_APPLIED', 'PENDING', 'APPROVED');

  if v_used >= v_rule.weekly_limit then
    v_body := jsonb_build_object('error',
      jsonb_build_object('code', 'REQUEST_LIMIT_EXCEEDED', 'message', '이번 주 요청 횟수를 다 썼어요'));
    insert into public.user_requests
      (user_id, request_id, request_type, status, reason_code, message, response, response_status)
    values
      (p_user_id, p_request_id, p_request_type, 'REJECTED', 'REQUEST_LIMIT_EXCEEDED', p_message, v_body, 409);
    return jsonb_build_object('status', 409, 'body', v_body);
  end if;

  if v_rule.auto_apply then
    update public.users u
    set request_offset_c = greatest(-1.0, least(1.0, u.request_offset_c + v_rule.delta_c))
    where u.id = p_user_id
    returning u.request_offset_c into v_offset;
    v_status := 'AUTO_APPLIED';
  else
    v_status := 'PENDING';
  end if;

  v_body := jsonb_build_object('status', v_status, 'request_offset_c', v_offset);
  insert into public.user_requests
    (user_id, request_id, request_type, status, message, response, response_status)
  values
    (p_user_id, p_request_id, p_request_type, v_status, p_message, v_body, 201);

  return jsonb_build_object('status', 201, 'body', v_body);
end;
$$;

-- ───────────────────────── B11 맞춤 요청 검토 ─────────────────────────
-- 승인: 지금의 판단 기준 보정 폭을 더한다(-1.0~1.0에서 멈춤). 반려: REJECTED·OPERATOR_REJECTED.
-- 처음 A14 응답(response)은 바꾸지 않는다. 재시도는 처음 응답(PENDING)을 그대로 받는다.
create function public.fn_review_request(
  p_id       bigint,
  p_decision text,
  p_admin    text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_req    public.user_requests%rowtype;
  v_delta  numeric;
  v_offset numeric;
  v_status text;
begin
  if p_decision is null or p_decision not in ('APPROVE', 'REJECT') then
    return jsonb_build_object('status', 400, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'INVALID_FIELD', 'message', 'decision은 APPROVE 또는 REJECT입니다')));
  end if;

  select * into v_req from public.user_requests ur where ur.id = p_id for update;
  if not found then
    return jsonb_build_object('status', 404, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'NOT_FOUND', 'message', '없는 요청입니다')));
  end if;
  if v_req.status <> 'PENDING' then
    return jsonb_build_object('status', 409, 'body', jsonb_build_object('error',
      jsonb_build_object('code', 'REQUEST_ALREADY_REVIEWED', 'message', '이미 처리된 요청입니다')));
  end if;

  if p_decision = 'APPROVE' then
    select r.delta_c into v_delta from public.request_rules r where r.request_type = v_req.request_type;
    update public.users u
    set request_offset_c = greatest(-1.0, least(1.0, u.request_offset_c + v_delta))
    where u.id = v_req.user_id
    returning u.request_offset_c into v_offset;
    v_status := 'APPROVED';
    update public.user_requests ur
    set status = v_status, reviewed_by = p_admin
    where ur.id = p_id;
  else
    select u.request_offset_c into v_offset from public.users u where u.id = v_req.user_id;
    v_status := 'REJECTED';
    update public.user_requests ur
    set status = v_status, reason_code = 'OPERATOR_REJECTED', reviewed_by = p_admin
    where ur.id = p_id;
  end if;

  return jsonb_build_object(
    'status', 200,
    'body', jsonb_build_object('id', p_id, 'status', v_status, 'request_offset_c', v_offset, 'reviewed_by', p_admin)
  );
end;
$$;

-- ───────────────────────── 실행 권한 ─────────────────────────
-- 함수는 만들 때 PUBLIC에 실행 권한이 붙고, Supabase는 anon·authenticated에도 기본으로 준다.
-- 앱·관리자 화면은 API 서버를 거치므로 service_role에만 남긴다.
revoke execute on function public.fn_points_config() from public, anon, authenticated;
revoke execute on function public.fn_create_user(text) from public, anon, authenticated;
revoke execute on function public.fn_save_collection(uuid, uuid, text, numeric, integer, timestamptz, integer, text, numeric) from public, anon, authenticated;
revoke execute on function public.fn_feedback(uuid, text, text, numeric) from public, anon, authenticated;
revoke execute on function public.fn_redeem(uuid, uuid, integer) from public, anon, authenticated;
revoke execute on function public.fn_request(uuid, uuid, text, text) from public, anon, authenticated;
revoke execute on function public.fn_review_request(bigint, text, text) from public, anon, authenticated;

grant execute on function public.fn_points_config() to service_role;
grant execute on function public.fn_create_user(text) to service_role;
grant execute on function public.fn_save_collection(uuid, uuid, text, numeric, integer, timestamptz, integer, text, numeric) to service_role;
grant execute on function public.fn_feedback(uuid, text, text, numeric) to service_role;
grant execute on function public.fn_redeem(uuid, uuid, integer) to service_role;
grant execute on function public.fn_request(uuid, uuid, text, text) to service_role;
grant execute on function public.fn_review_request(bigint, text, text) to service_role;
