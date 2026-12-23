begin;
drop trigger if exists ai_bridge_capture on public.messages;
drop function if exists public.ai_bridge_pair_device(text,text,text);
drop function if exists public.ai_bridge_register_route(uuid,text,text);
drop function if exists public.ai_bridge_poll(uuid,text);
drop function if exists public.ai_bridge_ping(uuid,text);
drop function if exists public.ai_bridge_ack(uuid,text,bigint,text);
drop function if exists public.ai_bridge_revoke_device(text,text,uuid);
-- Preserve private tables/queue for recovery. No historical messages are changed.
commit;
