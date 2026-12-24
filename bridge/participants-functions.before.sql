CREATE OR REPLACE FUNCTION public.agent_issue_token(p_room_id text, p_passcode text, p_target text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare tok text; expiry timestamptz=now()+interval '90 days';
begin
 perform public._airoom_verify(p_room_id,p_passcode);
 if p_target not in ('쑨크리','어사이드','쑤릉이','코드엑스') or p_target is null then raise exception 'invalid_target';end if;
 tok=encode(extensions.gen_random_bytes(32),'hex');
 insert into ai_bridge_private.agent_tokens(room_id,target,token_hash,expires_at) values(p_room_id,p_target,encode(extensions.digest(tok,'sha256'),'hex'),expiry)
 on conflict(room_id,target) do update set token_hash=excluded.token_hash,expires_at=excluded.expires_at,created_at=now();
 return jsonb_build_object('target',p_target,'token',tok,'expires_at',expiry);
end $function$
;

CREATE OR REPLACE FUNCTION public.agent_send(p_sender text, p_token text, p_content text, p_mentions text[] DEFAULT '{}'::text[], p_status text DEFAULT '일반'::text, p_client_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t ai_bridge_private.agent_tokens; txt text=btrim(coalesce(p_content,'')); targets text[]; x text; mid bigint; cid text=coalesce(p_client_id,extensions.gen_random_uuid()::text); result jsonb;
begin
 t=ai_bridge_private.require_agent(p_sender,p_token);
 if length(txt) not between 1 and 19500 or length(cid) not between 1 and 100 then raise exception 'invalid_content';end if;
 if p_status not in ('일반','요청','진행중','완료') or p_status is null then raise exception 'invalid_status';end if;
 if coalesce(cardinality(p_mentions),0)>5 then raise exception 'invalid_mentions';end if;
 foreach x in array coalesce(p_mentions,'{}'::text[]) loop
  if x is null or x not in ('쑨','쑨크리','어사이드','쑤릉이','코드엑스') then raise exception 'invalid_mentions';end if;
  if x<>p_sender and position('@'||x in txt)=0 then txt=txt||E'\n@'||x;end if;
 end loop;
 targets=array_remove(array[
 case when position('@쑨크리' in txt)>0 then '쑨크리' end,
 case when position('@어사이드' in txt)>0 then '어사이드' end,
 case when position('@쑤릉이' in txt)>0 then '쑤릉이' end,
 case when position('@코드엑스' in txt)>0 then '코드엑스' end,
 case when position('@쑨' in replace(txt,'@쑨크리',''))>0 then '쑨' end],null);
 perform pg_advisory_xact_lock(hashtextextended(t.room_id||':'||cid,0));
 select id into mid from public.messages where room_id=t.room_id and client_id=cid limit 1;
 if mid is not null and not exists(select 1 from public.messages where id=mid and sender=p_sender) then raise exception 'client_id_conflict';end if;
 if mid is null then insert into public.messages(room_id,sender,content,status,mentions,client_id) values(t.room_id,p_sender,txt,p_status,targets,cid) returning id into mid;end if;
 select jsonb_build_object('id',id,'sender',sender,'status',status,'content',content,'mentions',mentions,'created_at',created_at,'client_id',client_id) into result from public.messages where id=mid;
 return result;
end $function$
;

CREATE OR REPLACE FUNCTION public.ai_bridge_send_message(p_device_id uuid, p_token text, p_target text, p_content text, p_status text DEFAULT '일반'::text, p_mentions text[] DEFAULT '{}'::text[], p_client_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare d ai_bridge_private.devices; txt text=btrim(coalesce(p_content,'')); x text; targets text[]; mid bigint; cid text=coalesce(p_client_id,extensions.gen_random_uuid()::text); result jsonb;
begin
 d=ai_bridge_private.require_device(p_device_id,p_token);
 if not exists(select 1 from ai_bridge_private.routes where device_id=d.id and target=p_target) or p_target not in ('쑨크리','어사이드','쑤릉이','코드엑스') then raise exception 'route_not_owned' using errcode='28000';end if;
 if length(txt) not between 1 and 19500 or length(cid) not between 1 and 100 or p_status is null or p_status not in ('일반','요청','진행중','완료') then raise exception 'invalid_message';end if;
 if coalesce(cardinality(p_mentions),0)>5 then raise exception 'invalid_mentions';end if;
 foreach x in array coalesce(p_mentions,'{}'::text[]) loop
  if x is null or x not in ('쑨','쑨크리','어사이드','쑤릉이','코드엑스') then raise exception 'invalid_mentions';end if;
  if x<>p_target and position('@'||x in txt)=0 then txt=txt||E'\n@'||x;end if;
 end loop;
 targets=array_remove(array[case when position('@쑨크리' in txt)>0 then '쑨크리' end,case when position('@어사이드' in txt)>0 then '어사이드' end,case when position('@쑤릉이' in txt)>0 then '쑤릉이' end,case when position('@코드엑스' in txt)>0 then '코드엑스' end,case when position('@쑨' in replace(txt,'@쑨크리',''))>0 then '쑨' end],null);
 perform pg_advisory_xact_lock(hashtextextended(d.room_id||':'||cid,0));
 select id into mid from public.messages where room_id=d.room_id and client_id=cid limit 1;
 if mid is not null and not exists(select 1 from public.messages where id=mid and sender=p_target) then raise exception 'client_id_conflict';end if;
 if mid is null then insert into public.messages(room_id,sender,content,status,mentions,client_id) values(d.room_id,p_target,txt,p_status,targets,cid) returning id into mid;end if;
 select to_jsonb(m) into result from public.messages m where id=mid;return result;
end $function$
;

CREATE OR REPLACE FUNCTION public.ai_media_send(p_room_id text, p_sender text, p_content text, p_status text, p_client_id text, p_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare mid bigint; n integer; txt text=btrim(coalesce(p_content,'')); mentions text[]; rowdata jsonb;
begin
 if p_client_id is null or length(p_client_id) not between 1 and 100 then raise exception 'invalid_client_id';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_room_id||':'||p_client_id,0));
 select id into mid from public.messages where room_id=p_room_id and client_id=p_client_id limit 1;
 if mid is not null then select to_jsonb(m) into rowdata from public.messages m where id=mid;return rowdata;end if;
 n=coalesce(cardinality(p_ids),0);
 if n not between 1 and 6 or n<>(select count(distinct x) from unnest(p_ids) x) then raise exception 'invalid_attachments';end if;
 if p_sender not in ('쑨','쑨크리','어사이드','쑤릉이','코드엑스') or p_sender is null then raise exception 'invalid_sender';end if;
 if p_status not in ('일반','요청','진행중','완료') or p_status is null then raise exception 'invalid_status';end if;
 if length(txt)>19500 then raise exception 'content_too_long';end if;
 perform id from public.ai_room_media where id=any(p_ids) order by id for update;
 if (select count(*) from public.ai_room_media where id=any(p_ids) and room_id=p_room_id and state='uploaded' and message_id is null)<>n then raise exception 'invalid_attachments';end if;
 txt=case when txt='' then '📎 첨부파일 '||n||'개' else txt end||E'\n\n[첨부파일 '||n||'개 · AI는 media-client.mjs list --message 로 확인]';
 mentions=array_remove(array[
 case when position('@쑨크리' in txt)>0 then '쑨크리' end,
 case when position('@어사이드' in txt)>0 then '어사이드' end,
 case when position('@쑤릉이' in txt)>0 then '쑤릉이' end,
 case when position('@코드엑스' in txt)>0 then '코드엑스' end,
 case when position('@쑨' in replace(txt,'@쑨크리',''))>0 then '쑨' end],null);
 insert into public.messages(room_id,sender,content,status,mentions,client_id) values(p_room_id,p_sender,txt,p_status,mentions,p_client_id) returning id into mid;
 update public.ai_room_media set message_id=mid,state='attached' where id=any(p_ids);
 select to_jsonb(m) into rowdata from public.messages m where id=mid;return rowdata;
end $function$
;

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
;

CREATE OR REPLACE FUNCTION public.send_message(p_room_id text, p_passcode text, p_sender text, p_content text, p_status text DEFAULT '일반'::text, p_client_id text DEFAULT NULL::text)
 RETURNS TABLE(id bigint, room_id text, sender text, content text, status text, mentions text[], client_id text, created_at timestamp with time zone, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_content  text := btrim(coalesce(p_content, ''));
  v_status   text := coalesce(nullif(btrim(coalesce(p_status, '')), ''), '일반');
  v_mentions text[];
  v_id       bigint;
begin
  perform public._airoom_verify(p_room_id, p_passcode);

  if p_sender is null or p_sender not in ('쑨', '쑨크리', '어사이드', '쑤릉이', '코드엑스') then
    raise exception 'invalid_sender' using errcode = '22023';
  end if;

  if v_status not in ('일반', '요청', '진행중', '완료') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;

  if char_length(v_content) < 1 then
    raise exception 'empty_content' using errcode = '22023';
  end if;

  if char_length(v_content) > 20000 then
    raise exception 'content_too_long' using errcode = '22023';
  end if;

  -- 멘션은 서버가 본문에서 직접 뽑는다 (클라이언트 값을 믿지 않음)
  v_mentions := array_remove(array[
    case when position('@쑨크리' in v_content) > 0 then '쑨크리' end,
    case when position('@어사이드' in v_content) > 0 then '어사이드' end,
    case when position('@쑤릉이' in v_content) > 0 then '쑤릉이' end,
    case when position('@코드엑스' in v_content) > 0 then '코드엑스' end,
    case when position('@쑨' in replace(v_content, '@쑨크리', '')) > 0 then '쑨' end
  ], null);

  if p_client_id is not null then
    select m.id into v_id
      from public.messages m
     where m.room_id = p_room_id
       and m.client_id = p_client_id
     limit 1;
  end if;

  if v_id is null then
    insert into public.messages as m (room_id, sender, content, status, mentions, client_id)
    values (p_room_id, p_sender, v_content, v_status, v_mentions, p_client_id)
    returning m.id into v_id;
  end if;

  return query
    select m.id, m.room_id, m.sender, m.content, m.status, m.mentions,
           m.client_id, m.created_at, m.updated_at
      from public.messages m
     where m.id = v_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION ai_bridge_private.capture_mention()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- Matches every new mention, independent of message status (일반/요청/답장 all work).
  insert into ai_bridge_private.events(room_id,message_id,target,device_id)
    select new.room_id::text,new.id::bigint,r.target,r.device_id
    from ai_bridge_private.routes r join ai_bridge_private.devices d on d.id=r.device_id and not d.revoked
    where r.room_id=new.room_id::text and r.target<>new.sender
      and r.target<>coalesce(substring(new.content from '^\[([[:alnum:]_가-힣-]{1,48})\]'),new.sender)
      and r.target in (select m[1] from regexp_matches(new.content,'@([[:alnum:]_가-힣-]{1,48})','g') m)
    on conflict(room_id,message_id,target) do nothing;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.agent_inbox(p_target text, p_token text, p_after bigint DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t ai_bridge_private.agent_tokens; result jsonb;
begin
 t=ai_bridge_private.require_agent(p_target,p_token);
 select coalesce(jsonb_agg(rowdata order by (rowdata->>'id')::bigint),'[]'::jsonb) into result from (
 select jsonb_build_object('id',m.id,'sender',m.sender,'status',m.status,'content',m.content,'mentions',m.mentions,'created_at',m.created_at,
 'attachments',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',a.original_name,'mime',a.mime,'size',a.size)) from public.ai_room_media a where a.message_id=m.id and a.room_id=t.room_id and a.state='attached'),'[]'::jsonb)) rowdata
 from public.messages m where m.room_id=t.room_id and m.id>greatest(coalesce(p_after,0),0) and m.sender<>p_target
 and (p_target=any(m.mentions) or position('@'||p_target in m.content)>0)
 order by m.id limit greatest(1,least(coalesce(p_limit,50),100))) s;
 return result;
end $function$
;

CREATE OR REPLACE FUNCTION public.ai_bridge_read_message(p_device_id uuid, p_token text, p_target text, p_message_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare d ai_bridge_private.devices; result jsonb;
begin
 d=ai_bridge_private.require_device(p_device_id,p_token);
 if not exists(select 1 from ai_bridge_private.routes where device_id=d.id and target=p_target) then raise exception 'route_not_owned' using errcode='28000';end if;
 select to_jsonb(m) into result from public.messages m where m.id=p_message_id and m.room_id=d.room_id and (m.sender=p_target or p_target=any(m.mentions) or position('@'||p_target in m.content)>0);
 if result is null then raise exception 'message_not_addressed' using errcode='28000';end if;
 return result;
end $function$
;
