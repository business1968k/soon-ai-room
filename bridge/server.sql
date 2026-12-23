-- Additive migration. Run the preflight queries in README before applying.
-- Requires the existing public.messages(id, room_id, sender, content) and join_room(text,text).
begin;
do $$ begin
  if to_regclass('public.messages') is null or to_regprocedure('public.join_room(text,text)') is null then
    raise exception 'bridge_preflight_failed: confirm existing table and join_room signature before migration';
  end if;
  if (select count(*) from information_schema.columns where table_schema='public' and table_name='messages' and column_name in ('id','room_id','sender','content')) <> 4 then
    raise exception 'bridge_preflight_failed: message columns do not match';
  end if;
end $$;

create schema if not exists ai_bridge_private;
revoke all on schema ai_bridge_private from public,anon,authenticated;
create table ai_bridge_private.devices (
  id uuid primary key default gen_random_uuid(), room_id text not null, label text not null,
  token_hash text not null, revoked boolean not null default false,
  created_at timestamptz not null default now(), last_seen_at timestamptz
);
create table ai_bridge_private.routes (
  room_id text not null, target text not null, device_id uuid not null references ai_bridge_private.devices(id),
  created_at timestamptz not null default now(), primary key(room_id,target)
);
create table ai_bridge_private.events (
  id bigint generated always as identity primary key, room_id text not null, message_id bigint not null,
  target text not null, device_id uuid not null references ai_bridge_private.devices(id),
  state text not null default 'pending' check(state in ('pending','queued','unconfirmed')),
  lease_until timestamptz, created_at timestamptz not null default now(), delivered_at timestamptz,
  unique(room_id,message_id,target)
);
alter table ai_bridge_private.devices enable row level security;
alter table ai_bridge_private.routes enable row level security;
alter table ai_bridge_private.events enable row level security;
create index on ai_bridge_private.events(device_id,state,id);

create function ai_bridge_private.require_device(p_device_id uuid,p_token text)
returns ai_bridge_private.devices language plpgsql security definer set search_path='' as $$
declare d ai_bridge_private.devices;
begin
  select * into d from ai_bridge_private.devices where id=p_device_id and not revoked
    and token_hash=encode(extensions.digest(p_token,'sha256'),'hex');
  if d.id is null then raise exception 'invalid_device' using errcode='28000'; end if;
  return d;
end $$;

create function public.ai_bridge_pair_device(p_room_id text,p_passcode text,p_label text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare joined jsonb; device_id uuid; secret text;
begin
  if length(p_label) not between 1 and 80 then raise exception 'invalid_label';end if;
  select to_jsonb(public.join_room(p_room_id,p_passcode)) into joined;
  if coalesce((joined->>'ok')::boolean,false) is not true then raise exception 'invalid_passcode';end if;
  if (select count(*) from ai_bridge_private.devices where room_id=p_room_id and not revoked)>=50 then raise exception 'device_limit';end if;
  secret=encode(extensions.gen_random_bytes(32),'hex');
  insert into ai_bridge_private.devices(room_id,label,token_hash)
    values(p_room_id,p_label,encode(extensions.digest(secret,'sha256'),'hex')) returning id into device_id;
  return jsonb_build_object('deviceId',device_id,'token',secret);
end $$;

create function public.ai_bridge_register_route(p_device_id uuid,p_token text,p_target text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare d ai_bridge_private.devices; existing uuid;
begin
  d=ai_bridge_private.require_device(p_device_id,p_token);
  if p_target !~ '^[[:alnum:]_가-힣-]{1,48}$' then raise exception 'invalid_target';end if;
  select device_id into existing from ai_bridge_private.routes where room_id=d.room_id and target=p_target;
  if existing is not null and existing<>d.id then raise exception 'route_owned_by_other_device';end if;
  if (select count(*) from ai_bridge_private.routes where device_id=d.id)>=32 and existing is null then raise exception 'route_limit';end if;
  insert into ai_bridge_private.routes(room_id,target,device_id) values(d.room_id,p_target,d.id) on conflict do nothing;
  select device_id into existing from ai_bridge_private.routes where room_id=d.room_id and target=p_target;
  if existing<>d.id then raise exception 'route_owned_by_other_device';end if;
  return jsonb_build_object('registered',true,'target',p_target);
end $$;

create function ai_bridge_private.capture_mention() returns trigger
language plpgsql security definer set search_path='' as $$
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
end $$;
create trigger ai_bridge_capture after insert on public.messages
for each row execute function ai_bridge_private.capture_mention();

create function public.ai_bridge_poll(p_device_id uuid,p_token text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare d ai_bridge_private.devices; result jsonb;
begin
  d=ai_bridge_private.require_device(p_device_id,p_token);
  update ai_bridge_private.devices set last_seen_at=now() where id=d.id;
  with picked as (
    select id from ai_bridge_private.events where device_id=d.id and state='pending'
      and (lease_until is null or lease_until<now()) order by id for update skip locked limit 20
  ), claimed as (
    update ai_bridge_private.events e set lease_until=now()+interval '2 minutes' from picked
    where e.id=picked.id returning e.id,e.message_id,e.target
  ) select coalesce(jsonb_agg(to_jsonb(claimed)),'[]'::jsonb) into result from claimed;
  return result;
end $$;

create function public.ai_bridge_ping(p_device_id uuid,p_token text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare d ai_bridge_private.devices;
begin
  d=ai_bridge_private.require_device(p_device_id,p_token);
  return jsonb_build_object('authenticated',true);
end $$;

create function public.ai_bridge_ack(p_device_id uuid,p_token text,p_event_id bigint,p_outcome text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare d ai_bridge_private.devices;
begin
  d=ai_bridge_private.require_device(p_device_id,p_token);
  if p_outcome not in ('queued','unconfirmed') then raise exception 'invalid_outcome';end if;
  update ai_bridge_private.events set state=p_outcome,delivered_at=now(),lease_until=null
    where id=p_event_id and device_id=d.id and state='pending';
  return jsonb_build_object('acknowledged',found);
end $$;

create function public.ai_bridge_revoke_device(p_room_id text,p_passcode text,p_device_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare joined jsonb;
begin
  select to_jsonb(public.join_room(p_room_id,p_passcode)) into joined;
  if coalesce((joined->>'ok')::boolean,false) is not true then raise exception 'invalid_passcode';end if;
  update ai_bridge_private.devices set revoked=true where id=p_device_id and room_id=p_room_id;
  delete from ai_bridge_private.routes where device_id=p_device_id and room_id=p_room_id;
  return jsonb_build_object('revoked',true);
end $$;

revoke all on all tables in schema ai_bridge_private from public,anon,authenticated;
revoke all on all sequences in schema ai_bridge_private from public,anon,authenticated;
revoke all on all functions in schema ai_bridge_private from public,anon,authenticated;
revoke all on function public.ai_bridge_pair_device(text,text,text) from public;
revoke all on function public.ai_bridge_register_route(uuid,text,text) from public;
revoke all on function public.ai_bridge_poll(uuid,text) from public;
revoke all on function public.ai_bridge_ping(uuid,text) from public;
revoke all on function public.ai_bridge_ack(uuid,text,bigint,text) from public;
revoke all on function public.ai_bridge_revoke_device(text,text,uuid) from public;
grant execute on function public.ai_bridge_pair_device(text,text,text) to anon,authenticated;
grant execute on function public.ai_bridge_register_route(uuid,text,text) to anon,authenticated;
grant execute on function public.ai_bridge_poll(uuid,text) to anon,authenticated;
grant execute on function public.ai_bridge_ping(uuid,text) to anon,authenticated;
grant execute on function public.ai_bridge_ack(uuid,text,bigint,text) to anon,authenticated;
grant execute on function public.ai_bridge_revoke_device(text,text,uuid) to anon,authenticated;
commit;
