-- A registry replaces hardcoded AI names. Names are public room UI metadata only.
create table public.ai_room_participants(
 room_id text not null references public.rooms(id) on delete cascade,
 name text not null check(name ~ '^[A-Za-z0-9_가-힣-]{1,48}$' and name not in ('__proto__','constructor','prototype')),
 is_agent boolean not null default true,
 created_at timestamptz not null default now(),
 primary key(room_id,name)
);
alter table public.ai_room_participants enable row level security;
revoke all on public.ai_room_participants from public,anon,authenticated;
grant select on public.ai_room_participants to service_role;
insert into public.ai_room_participants(room_id,name,is_agent)
 select r.id,n,n<>'쑨' from public.rooms r cross join unnest(array['쑨','쑨크리','어사이드','쑤릉이','코드엑스']) n;
insert into public.ai_room_participants(room_id,name)
 select room_id,target from ai_bridge_private.routes on conflict do nothing;
insert into public.ai_room_participants(room_id,name)
 select room_id,target from ai_bridge_private.agent_tokens on conflict do nothing;
insert into public.ai_room_participants(room_id,name)
 select 'main',n from unnest(array['메타팀장','인스타팀장','기획팀장']) n on conflict do nothing;
alter table public.messages drop constraint messages_sender_check;
alter table public.messages add constraint messages_sender_check check(sender ~ '^[A-Za-z0-9_가-힣-]{1,48}$');
alter table ai_bridge_private.agent_tokens drop constraint agent_tokens_target_check;
alter table ai_bridge_private.agent_tokens add constraint agent_tokens_participant_fk foreign key(room_id,target) references public.ai_room_participants(room_id,name);

create function public.ai_room_is_participant(p_room text,p_name text,p_agent_only boolean default false)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.ai_room_participants where room_id=p_room and name=p_name and (not p_agent_only or is_agent));
$$;
revoke all on function public.ai_room_is_participant(text,text,boolean) from public,anon,authenticated;
grant execute on function public.ai_room_is_participant(text,text,boolean) to service_role;

create function public.list_room_participants(p_room_id text)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('name',name,'is_agent',is_agent) order by created_at,name),'[]'::jsonb) from public.ai_room_participants where room_id=p_room_id;
$$;
revoke all on function public.list_room_participants(text) from public;
grant execute on function public.list_room_participants(text) to anon,authenticated,service_role;

create function public.register_room_participant(p_room_id text,p_passcode text,p_name text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare nm text=btrim(coalesce(p_name,'')); inserted boolean=false;
begin
 perform public._airoom_verify(p_room_id,p_passcode);
 if nm !~ '^[A-Za-z0-9_가-힣-]{1,48}$' or nm in ('__proto__','constructor','prototype') then raise exception 'invalid_participant_name' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('participants:'||p_room_id,0));
 if not exists(select 1 from public.ai_room_participants where room_id=p_room_id and name=nm) then
  if (select count(*) from public.ai_room_participants where room_id=p_room_id)>=100 then raise exception 'participant_limit';end if;
  insert into public.ai_room_participants(room_id,name) values(p_room_id,nm); inserted=true;
 end if;
 return jsonb_build_object('name',nm,'created',inserted);
end $$;
revoke all on function public.register_room_participant(text,text,text) from public;
grant execute on function public.register_room_participant(text,text,text) to anon,authenticated,service_role;

create function public.ai_room_extract_mentions(p_room text,p_content text)
returns text[] language sql stable security definer set search_path='' as $$
 select coalesce(array_agg(distinct p.name order by p.name),'{}'::text[])
 from regexp_matches(coalesce(p_content,''),'@([A-Za-z0-9_가-힣-]{1,48})(?![A-Za-z0-9_가-힣-])','g') m
 join public.ai_room_participants p on p.room_id=p_room and p.name=m[1];
$$;
revoke all on function public.ai_room_extract_mentions(text,text) from public,anon,authenticated;
grant execute on function public.ai_room_extract_mentions(text,text) to service_role;
