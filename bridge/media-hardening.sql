alter table public.ai_room_media add column owner_target text;
create function public.ai_media_reserve(p_id uuid,p_room text,p_path text,p_name text,p_mime text,p_size bigint,p_owner text)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('media:'||p_room,0));
 if (select count(*) from public.ai_room_media where room_id=p_room and state<>'attached')>=24 or (select coalesce(sum(size),0) from public.ai_room_media where room_id=p_room)+p_size>1073741824 then raise exception 'room_storage_limit';end if;
 insert into public.ai_room_media(id,room_id,object_path,original_name,mime,size,owner_target) values(p_id,p_room,p_path,p_name,p_mime,p_size,p_owner);
end $$;
revoke all on function public.ai_media_reserve(uuid,text,text,text,text,bigint,text) from public,anon,authenticated;
grant execute on function public.ai_media_reserve(uuid,text,text,text,text,bigint,text) to service_role;

grant execute on function public.join_room(text,text) to service_role;
grant select on public.messages to service_role;
