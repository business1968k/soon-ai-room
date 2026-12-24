CREATE OR REPLACE FUNCTION public.agent_inbox(p_target text, p_token text DEFAULT NULL, p_after bigint DEFAULT 0, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t ai_bridge_private.agent_tokens; result jsonb;
  header_token text := nullif(current_setting('request.headers',true),'')::jsonb ->> 'x-agent-token';
begin
 if header_token is not null then
  if p_token is not null and p_token <> header_token then
   raise exception 'invalid_agent_token' using errcode='28000';
  end if;
  p_token := header_token;
 end if;
 t=ai_bridge_private.require_agent(p_target,p_token);
 select coalesce(jsonb_agg(rowdata order by (rowdata->>'id')::bigint),'[]'::jsonb) into result from (
 select jsonb_build_object('id',m.id,'sender',m.sender,'status',m.status,'content',m.content,'mentions',m.mentions,'created_at',m.created_at,
 'attachments',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',a.original_name,'mime',a.mime,'size',a.size)) from public.ai_room_media a where a.message_id=m.id and a.room_id=t.room_id and a.state='attached'),'[]'::jsonb)) rowdata
 from public.messages m where m.room_id=t.room_id and m.id>greatest(coalesce(p_after,0),0) and m.sender<>p_target
 and (p_target=any(m.mentions) or p_target=any(public.ai_room_extract_mentions(m.room_id,m.content)))
 order by m.id limit greatest(1,least(coalesce(p_limit,50),100))) s;
 return result;
end $function$;

CREATE OR REPLACE FUNCTION public.agent_send(p_sender text, p_token text DEFAULT NULL, p_content text DEFAULT NULL, p_mentions text[] DEFAULT '{}'::text[], p_status text DEFAULT '일반'::text, p_client_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t ai_bridge_private.agent_tokens; txt text=btrim(coalesce(p_content,'')); targets text[]; x text; mid bigint; cid text=coalesce(p_client_id,extensions.gen_random_uuid()::text); result jsonb;
  header_token text := nullif(current_setting('request.headers',true),'')::jsonb ->> 'x-agent-token';
begin
 if header_token is not null then
  if p_token is not null and p_token <> header_token then
   raise exception 'invalid_agent_token' using errcode='28000';
  end if;
  p_token := header_token;
 end if;
 t=ai_bridge_private.require_agent(p_sender,p_token);
 if length(txt) not between 1 and 19500 or length(cid) not between 1 and 100 then raise exception 'invalid_content';end if;
 if p_status not in ('일반','요청','진행중','완료') or p_status is null then raise exception 'invalid_status';end if;
 if coalesce(cardinality(p_mentions),0)>20 then raise exception 'invalid_mentions';end if;
 foreach x in array coalesce(p_mentions,'{}'::text[]) loop
  if not public.ai_room_is_participant(t.room_id,x) then raise exception 'invalid_mentions';end if;
  if x<>p_sender and position('@'||x in txt)=0 then txt=txt||E'\n@'||x;end if;
 end loop;
 targets=public.ai_room_extract_mentions(t.room_id,txt);
 perform pg_advisory_xact_lock(hashtextextended(t.room_id||':'||cid,0));
 select id into mid from public.messages where room_id=t.room_id and client_id=cid limit 1;
 if mid is not null and not exists(select 1 from public.messages where id=mid and sender=p_sender) then raise exception 'client_id_conflict';end if;
 if mid is null then insert into public.messages(room_id,sender,content,status,mentions,client_id) values(t.room_id,p_sender,txt,p_status,targets,cid) returning id into mid;end if;
 select jsonb_build_object('id',id,'sender',sender,'status',status,'content',content,'mentions',mentions,'created_at',created_at,'client_id',client_id) into result from public.messages where id=mid;
 return result;
end $function$;
notify pgrst, 'reload schema';
