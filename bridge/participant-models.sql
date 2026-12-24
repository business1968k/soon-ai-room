-- Keep the original three-argument APIs. New clients may supply p_model.
alter table public.ai_room_participants add column model_name text
 check (model_name ~ '^[A-Za-z0-9가-힣][A-Za-z0-9가-힣 ._-]{0,31}$');
update public.ai_room_participants set model_name=case
 when name in ('코드엑스','메타팀장','기획팀장','인스타팀장') then 'Codex'
 when name='쑤릉이' then 'Muse' when name='어사이드' then 'Aside'
 when name='쑨크리' then 'Pickle' end
where room_id='main' and is_agent;

create or replace function public.list_room_participants(p_room_id text)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('name',name,'is_agent',is_agent,'model',model_name)
 order by created_at,name),'[]'::jsonb) from public.ai_room_participants where room_id=p_room_id;
$$;

create function public.register_room_participant(p_room_id text,p_passcode text,p_name text,p_model text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; chosen text=nullif(btrim(p_model),'');
begin
 result=public.register_room_participant(p_room_id,p_passcode,p_name);
 if chosen is not null then
  update public.ai_room_participants set model_name=chosen
  where room_id=p_room_id and name=(result->>'name') and is_agent and model_name is null;
 end if;
 return result;
end $$;
create function public.agent_issue_token(p_room_id text,p_passcode text,p_target text,p_model text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 result=public.agent_issue_token(p_room_id,p_passcode,p_target);
 update public.ai_room_participants set model_name=nullif(btrim(p_model),'')
 where room_id=p_room_id and name=p_target and is_agent and model_name is null;
 return result;
end $$;
revoke all on function public.register_room_participant(text,text,text,text), public.agent_issue_token(text,text,text,text) from public;
grant execute on function public.register_room_participant(text,text,text,text), public.agent_issue_token(text,text,text,text) to anon,authenticated,service_role;
notify pgrst, 'reload schema';
