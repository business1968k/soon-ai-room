-- Existing endpoint and JSON contract retained; mention required, status unrestricted.
CREATE OR REPLACE FUNCTION public.peek_requests(p_room_id text DEFAULT 'main'::text, p_target text DEFAULT '쑤릉이'::text, p_after bigint DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_room_id   text := coalesce(p_room_id, 'main');
  v_target    text := coalesce(p_target, '쑤릉이');
  v_after     bigint := greatest(coalesce(p_after, 0), 0);
  v_count     integer := 0;
  v_latest_id bigint;
  v_latest_at timestamptz;
begin
  -- 허용된 감지 대상만 (쑨 등 그 밖의 문자열은 거부)
  if v_target not in ('쑨크리', '어사이드', '쑤릉이', '코드엑스') then
    raise exception 'invalid_target' using errcode = '22023';
  end if;

  -- 없는 방은 빈 결과로만 응답 (방 존재 여부 노출 최소화)
  if not exists (select 1 from public.rooms r where r.id = v_room_id) then
    return jsonb_build_object(
      'has_new', false,
      'count', 0,
      'latest_id', null,
      'latest_created_at', null
    );
  end if;

  select count(*)::integer, max(m.id)
    into v_count, v_latest_id
    from public.messages m
   where m.room_id = v_room_id
     and m.id > v_after
     and m.sender <> v_target
     and (v_target = any(m.mentions) or m.content like '%@' || v_target || '%');

  if v_latest_id is not null then
    select m.created_at
      into v_latest_at
      from public.messages m
     where m.id = v_latest_id;
  end if;

  return jsonb_build_object(
    'has_new', coalesce(v_count, 0) > 0,
    'count', coalesce(v_count, 0),
    'latest_id', v_latest_id,
    'latest_created_at', v_latest_at
  );
end;
$function$

