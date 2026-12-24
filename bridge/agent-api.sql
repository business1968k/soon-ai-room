-- Scoped, revocable 90-day credentials. Raw credentials are returned only on issuance.
create table ai_bridge_private.agent_tokens(
 room_id text not null references public.rooms(id) on delete cascade,
 target text not null check(target in ('쑨크리','어사이드','쑤릉이','코드엑스')),
 token_hash text not null,
 expires_at timestamptz not null,
 created_at timestamptz not null default now(),
 primary key(room_id,target)
);
alter table ai_bridge_private.agent_tokens enable row level security;
revoke all on ai_bridge_private.agent_tokens from public,anon,authenticated;

create function ai_bridge_private.require_agent(p_target text,p_token text)
returns ai_bridge_private.agent_tokens language plpgsql security definer set search_path='' as $$
declare t ai_bridge_private.agent_tokens;
begin
 if length(coalesce(p_token,''))<>64 then raise exception 'invalid_agent_token' using errcode='28000';end if;
 select * into t from ai_bridge_private.agent_tokens where target=p_target and token_hash=encode(extensions.digest(p_token,'sha256'),'hex') and expires_at>now();
 if t.room_id is null then raise exception 'invalid_agent_token' using errcode='28000';end if;
 return t;
end $$;
revoke all on function ai_bridge_private.require_agent(text,text) from public,anon,authenticated;

create function public.agent_issue_token(p_room_id text,p_passcode text,p_target text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare tok text; expiry timestamptz=now()+interval '90 days';
begin
 perform public._airoom_verify(p_room_id,p_passcode);
 if p_target not in ('쑨크리','어사이드','쑤릉이','코드엑스') or p_target is null then raise exception 'invalid_target';end if;
 tok=encode(extensions.gen_random_bytes(32),'hex');
 insert into ai_bridge_private.agent_tokens(room_id,target,token_hash,expires_at) values(p_room_id,p_target,encode(extensions.digest(tok,'sha256'),'hex'),expiry)
 on conflict(room_id,target) do update set token_hash=excluded.token_hash,expires_at=excluded.expires_at,created_at=now();
 return jsonb_build_object('target',p_target,'token',tok,'expires_at',expiry);
end $$;
create function public.agent_revoke_token(p_room_id text,p_passcode text,p_target text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform public._airoom_verify(p_room_id,p_passcode);
 delete from ai_bridge_private.agent_tokens where room_id=p_room_id and target=p_target;
 return jsonb_build_object('revoked',true,'target',p_target);
end $$;
create function public.agent_inbox(p_target text,p_token text,p_after bigint default 0,p_limit integer default 50)
returns jsonb language plpgsql security definer set search_path='' as $$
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
end $$;
create function public.agent_send(p_sender text,p_token text,p_content text,p_mentions text[] default '{}'::text[],p_status text default '일반',p_client_id text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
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
end $$;
create function public.ai_media_agent_context(p_target text,p_token text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t ai_bridge_private.agent_tokens;
begin t=ai_bridge_private.require_agent(p_target,p_token);return jsonb_build_object('room_id',t.room_id,'target',t.target);end $$;
revoke all on function public.ai_media_agent_context(text,text) from public,anon,authenticated;
grant execute on function public.ai_media_agent_context(text,text) to service_role;
revoke all on function public.agent_issue_token(text,text,text), public.agent_revoke_token(text,text,text),public.agent_inbox(text,text,bigint,integer),public.agent_send(text,text,text,text[],text,text) from public;
grant execute on function public.agent_issue_token(text,text,text),public.agent_revoke_token(text,text,text),public.agent_inbox(text,text,bigint,integer),public.agent_send(text,text,text,text[],text,text) to anon,authenticated,service_role;
