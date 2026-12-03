-- 의복 22벌과 쿠폰 품목을 마이그레이션으로 넣는다 (설계 3.5, API 명세 A11·B6 예시)
--
-- 왜 마이그레이션인가: seed.sql은 로컬 `supabase db reset`에서만 돌고 `supabase db push`는 seed를 넣지 않는다.
-- 그래서 원격 DB에는 의복·쿠폰이 0개였다 → 가입 지급(fn_create_user)·추천(A4)·쿠폰(A11)이 빈 목록으로 동작했다.
--
-- 의복 목록은 data/clothes.json과 같게 유지한다 (담당: 서종혁).
-- json을 고치면 새 마이그레이션을 만들어 같은 방식(upsert + 목록 밖 삭제)으로 맞춘다. 이미 적용된 이 파일은 고치지 않는다.
-- tests/unit/clothes-migration.test.ts가 json과 아래 values가 같은지 본다.
--
-- 어느 상태에서 돌아도 같은 결과: 원격(빈 DB), 예전 seed(6벌, coat_basic_01)가 들어간 로컬, CI(plain Postgres).

-- 0 넣을 목록 (아래 1~2단계가 같이 쓴다)
create temp table clothes_src (
  id         text primary key,
  name       text not null,
  slot       text not null,
  style      text not null,
  bands      text[] not null,
  is_default boolean not null,
  milestone  integer
);

insert into pg_temp.clothes_src (id, name, slot, style, bands, is_default, milestone) values
  ('padding_long_01',      '롱패딩', 'OUTER', 'MINIMAL', '{B1,B2}', false, 20),
  ('padding_short_01',     '숏패딩', 'OUTER', 'CASUAL', '{B1,B2}', false, 5),
  ('puffer_over_01',       '오버핏 푸퍼', 'OUTER', 'STREET', '{B1,B2}', false, null),
  ('down_sport_01',        '스포츠 다운 점퍼', 'OUTER', 'SPORTY', '{B1,B2}', false, null),
  ('coat_wool_01',         '울 코트', 'OUTER', 'MINIMAL', '{B3,B4}', true, null),
  ('fleece_basic_01',      '플리스 재킷', 'OUTER', 'CASUAL', '{B3,B4}', false, null),
  ('jumper_over_01',       '오버핏 점퍼', 'OUTER', 'STREET', '{B3,B4}', false, null),
  ('padding_light_01',     '경량 패딩', 'OUTER', 'SPORTY', '{B3,B4}', false, null),
  ('jacket_tailored_01',   '테일러드 재킷', 'OUTER', 'MINIMAL', '{B5,B6}', false, null),
  ('cardigan_thin_01',     '얇은 가디건', 'OUTER', 'CASUAL', '{B5,B6}', false, null),
  ('jacket_denim_01',      '데님 재킷', 'OUTER', 'STREET', '{B5,B6}', false, null),
  ('windbreaker_basic_01', '바람막이', 'OUTER', 'SPORTY', '{B5,B6}', false, null),
  ('knit_thick_01',        '두꺼운 니트', 'TOP', 'COMMON', '{B1}', false, null),
  ('knit_basic_01',        '기본 니트', 'TOP', 'COMMON', '{B2,B3}', true, null),
  ('mtm_basic_01',         '맨투맨', 'TOP', 'COMMON', '{B4}', false, null),
  ('tshirt_long_01',       '긴팔 티셔츠', 'TOP', 'COMMON', '{B5}', false, null),
  ('tshirt_short_01',      '반팔 티셔츠', 'TOP', 'COMMON', '{B6}', false, null),
  ('pants_fleece_01',      '기모 바지', 'BOTTOM', 'COMMON', '{B1}', false, null),
  ('pants_slacks_01',      '슬랙스', 'BOTTOM', 'COMMON', '{B2,B3,B4}', true, null),
  ('pants_cotton_01',      '면바지', 'BOTTOM', 'COMMON', '{B5,B6}', false, null),
  ('beanie_knit_01',       '니트 비니', 'ACC', 'COMMON', '{B1}', false, 10),
  ('scarf_gray_01',        '회색 목도리', 'ACC', 'COMMON', '{B2,B3}', true, null);

-- 1 목록에 없는 옷 지우기 (예전 seed의 coat_basic_01 등)
--   누가 가지고 있으면(closet_items) 조용히 넘기지 않고 멈춘다. on delete restrict라 그냥 지워도 실패하지만,
--   어떤 옷을 몇 명이 가졌는지 알려 주려고 먼저 확인한다. 그때는 사람이 옮길 옷을 정해 직접 정리한 뒤 다시 돌린다.
--   (wearing은 closet_items를 참조하므로 closet_items만 보면 된다)
do $$
declare
  v_used text;
begin
  select string_agg(format('%s(%s명)', t.item_id, t.n), ', ' order by t.item_id)
  into v_used
  from (
    select ci.item_id, count(*) as n
    from public.closet_items ci
    where not exists (select 1 from pg_temp.clothes_src s where s.id = ci.item_id)
    group by ci.item_id
  ) t;

  if v_used is not null then
    raise exception '목록(data/clothes.json)에 없는 옷을 가진 사용자가 있습니다: %', v_used
      using hint = 'closet_items·wearing에서 해당 옷을 정리하거나 다른 옷으로 바꾼 뒤 다시 실행하세요';
  end if;
end;
$$;

delete from public.clothes c
where not exists (select 1 from pg_temp.clothes_src s where s.id = c.id);

-- 2 upsert
--   milestone은 unique라 행마다 바로 검사된다. 기존 행끼리 milestone이 옮겨 가도 걸리지 않게 먼저 비운다.
update public.clothes set milestone = null where milestone is not null;

insert into public.clothes (id, name, slot, style, bands, is_default, milestone)
select s.id, s.name, s.slot, s.style, s.bands, s.is_default, s.milestone
from pg_temp.clothes_src s
on conflict (id) do update set
  name       = excluded.name,
  slot       = excluded.slot,
  style      = excluded.style,
  bands      = excluded.bands,
  is_default = excluded.is_default,
  milestone  = excluded.milestone;

drop table pg_temp.clothes_src;

-- 3 설계 3.5 "아우터는 스타일 4종, 상의·하의·소품은 COMMON" (20261201000000_init.sql의 TODO)
--   데이터를 맞춘 뒤에 건다.
alter table public.clothes
  add constraint clothes_style_by_slot_check check ((slot = 'OUTER') = (style <> 'COMMON'));

-- 4 쿠폰 품목: 같은 이름이 없을 때만 넣는다 (운영 중 관리자 화면에서 바꾼 재고·가격을 덮지 않는다)
insert into public.rewards (name, cost, stock, valid_days)
select '학생식당 아침밥', 1000, 50, 7
where not exists (select 1 from public.rewards r where r.name = '학생식당 아침밥');
