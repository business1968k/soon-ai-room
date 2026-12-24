-- Private media metadata. Existing message RPC signatures stay unchanged.
create table public.ai_room_media (
 id uuid primary key default extensions.gen_random_uuid(),
 room_id text not null references public.rooms(id) on delete cascade,
 message_id bigint references public.messages(id) on delete cascade,
 object_path text not null unique,
 original_name text not null check(length(original_name) between 1 and 180),
 mime text not null,
 size bigint not null check(size between 1 and 52428800),
 state text not null default 'reserved' check(state in ('reserved','uploaded','attached')),
 created_at timestamptz not null default now()
);
create index ai_room_media_messages on public.ai_room_media(room_id,message_id);
alter table public.ai_room_media enable row level security;
revoke all on public.ai_room_media from public,anon,authenticated;
grant all on public.ai_room_media to service_role;

create function public.ai_media_device_context(p_device_id uuid,p_token text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare d ai_bridge_private.devices;
begin
 d=ai_bridge_private.require_device(p_device_id,p_token);
 return jsonb_build_object('room_id',d.room_id,'targets',(select jsonb_agg(target) from ai_bridge_private.routes where device_id=d.id));
end $$;
revoke all on function public.ai_media_device_context(uuid,text) from public,anon,authenticated;
grant execute on function public.ai_media_device_context(uuid,text) to service_role;

create function public.ai_media_send(p_room_id text,p_sender text,p_content text,p_status text,p_client_id text,p_ids uuid[])
returns jsonb language plpgsql security definer set search_path='' as $$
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
end $$;
revoke all on function public.ai_media_send(text,text,text,text,text,uuid[]) from public,anon,authenticated;
grant execute on function public.ai_media_send(text,text,text,text,text,uuid[]) to service_role;
