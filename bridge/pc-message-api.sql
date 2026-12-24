-- The paired PC can read only a message addressed to one of its own registered routes.
create function public.ai_bridge_read_message(p_device_id uuid,p_token text,p_target text,p_message_id bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare d ai_bridge_private.devices; result jsonb;
begin
 d=ai_bridge_private.require_device(p_device_id,p_token);
 if not exists(select 1 from ai_bridge_private.routes where device_id=d.id and target=p_target) then raise exception 'route_not_owned' using errcode='28000';end if;
 select to_jsonb(m) into result from public.messages m where m.id=p_message_id and m.room_id=d.room_id and (m.sender=p_target or p_target=any(m.mentions) or position('@'||p_target in m.content)>0);
 if result is null then raise exception 'message_not_addressed' using errcode='28000';end if;
 return result;
end $$;
create function public.ai_bridge_send_message(p_device_id uuid,p_token text,p_target text,p_content text,p_status text default '일반',p_mentions text[] default '{}',p_client_id text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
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
end $$;
revoke all on function public.ai_bridge_read_message(uuid,text,text,bigint),public.ai_bridge_send_message(uuid,text,text,text,text,text[],text) from public;
grant execute on function public.ai_bridge_read_message(uuid,text,text,bigint),public.ai_bridge_send_message(uuid,text,text,text,text,text[],text) to anon,authenticated,service_role;
