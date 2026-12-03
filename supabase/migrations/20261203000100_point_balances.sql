-- 포인트 잔액 집계: 사용자별 point_ledger 합계와 (선택) 그날 한국 날짜의 수집 적립 합.
-- A3·A10·B2가 원장을 1000행씩 읽어 서버에서 더하던 것을 DB 한 번의 group by로 바꾼다.
--   p_user_ids null → 원장이 있는 모든 사용자(B2). 원장이 없는 사용자는 행이 없다(호출하는 쪽에서 0으로 본다)
--   p_kst_day null  → today_collect는 0
create or replace function public.fn_point_balances(p_user_ids uuid[] default null, p_kst_day date default null)
returns table (user_id uuid, balance bigint, today_collect bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select l.user_id,
         sum(l.amount)::bigint,
         coalesce(sum(l.amount) filter (where l.reason = 'COLLECT' and l.kst_day = p_kst_day), 0)::bigint
  from public.point_ledger l
  where p_user_ids is null or l.user_id = any (p_user_ids)
  group by l.user_id
$$;

revoke execute on function public.fn_point_balances(uuid[], date) from public, anon, authenticated;
grant execute on function public.fn_point_balances(uuid[], date) to service_role;
