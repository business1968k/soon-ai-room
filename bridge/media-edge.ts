import { createClient } from 'npm:@supabase/supabase-js@2.49.8';
const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
const BUCKET='ai-room-media', LIMIT=50*1024*1024;
const TYPES=['image/jpeg','image/png','image/webp','image/gif','image/avif','image/heic','image/heif','video/mp4','video/webm','video/quicktime'];
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(code:string)=>{throw new Error(code);};
let bucketReady=false;
async function bucket(){
 if(bucketReady)return;
 const {data,error}=await db.storage.getBucket(BUCKET);
 if(error){const r=await db.storage.createBucket(BUCKET,{public:false,fileSizeLimit:LIMIT,allowedMimeTypes:TYPES});if(r.error&&!/already exists/i.test(r.error.message))fail('storage_unavailable');}
 else if(data.public)fail('unsafe_bucket_configuration');
 bucketReady=true;
}
Deno.serve(async(req)=>{
 const origin=req.headers.get('Origin');
 const allowed=origin==='https://business1968k.github.io';
 const headers:Record<string,string>={'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin'};
 if(allowed)Object.assign(headers,{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'content-type,apikey,authorization,x-agent-token','Access-Control-Allow-Methods':'POST,OPTIONS'});
 const out=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers});
 if(origin&&!allowed)return out({error:'origin_denied'},403);
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return out({error:'method_not_allowed'},405);
 try{
  const text=await req.text();if(text.length>50000)return out({error:'request_too_large'},413);
  const b=JSON.parse(text),room=String(b.room_id||'');let targets:string[]|null=null,agent:string|null=null;
  if(!/^[A-Za-z0-9_-]{2,40}$/.test(room))return out({error:'invalid_room'},400);
  const headerToken=req.headers.get('x-agent-token');
  if(headerToken!==null && b.agent_token!=null && headerToken!==b.agent_token)
   return out({error:'unauthorized'},401);
  if(headerToken!==null || b.agent_target!=null || b.agent_token!=null){
   const token=headerToken??b.agent_token;
   if(!b.agent_target||typeof token!=='string'||token.length!==64)return out({error:'unauthorized'},401);
   const {data,error}=await db.rpc('ai_media_agent_context',{p_target:b.agent_target,p_token:token});
   if(error||data?.room_id!==room)return out({error:'unauthorized'},401);agent=data.target;targets=[agent!];
  }else if(b.device_id&&b.device_token){
   const {data,error}=await db.rpc('ai_media_device_context',{p_device_id:b.device_id,p_token:b.device_token});
   if(error||data?.room_id!==room)return out({error:'unauthorized'},401);targets=data.targets||[];
  }else{
   const {data,error}=await db.rpc('join_room',{p_room_id:room,p_passcode:String(b.passcode||'')});
   if(error||!data?.ok)return out({error:'unauthorized'},401);
  }
  await bucket();
  if(b.action==='init'){
   if(!TYPES.includes(b.mime)||!Number.isSafeInteger(b.size)||b.size<1||b.size>LIMIT)fail('invalid_file_type_or_size');
   const name=String(b.name||'file').replace(/[\u0000-\u001f\u007f/\\]/g,'_').slice(0,180);
   // Bound pending uploads and storage commitments per room, including unfinished reservations.
   const {data:usage,error:ue}=await db.from('ai_room_media').select('size,state').eq('room_id',room);
   if(ue)fail('metadata_unavailable');
   if((usage||[]).filter(x=>x.state!=='attached').length>=24||(usage||[]).reduce((s,x)=>s+Number(x.size),0)+b.size>1024*1024*1024)fail('room_storage_limit');
   const id=crypto.randomUUID(),object_path=room+'/'+id;
   const {error}=await db.rpc('ai_media_reserve',{p_id:id,p_room:room,p_path:object_path,p_name:name||'file',p_mime:b.mime,p_size:b.size,p_owner:agent});if(error)fail('room_storage_limit');
   const {data,error:se}=await db.storage.from(BUCKET).createSignedUploadUrl(object_path);
   if(se){await db.from('ai_room_media').delete().eq('id',id);fail('upload_url_failed');}
   return out({id,upload_url:data!.signedUrl});
  }
  if(b.action==='finalize'||b.action==='cancel'){
   if(!UUID.test(b.id))fail('invalid_id');
   const {data:r,error}=await db.from('ai_room_media').select('*').eq('id',b.id).eq('room_id',room).single();
   if(error||!r)fail('attachment_not_found');
   if(agent&&r.owner_target!==agent)return out({error:'forbidden'},403);
   if(b.action==='cancel'){
    if(r.message_id)fail('already_attached');
    const {data:removed,error:de}=await db.from('ai_room_media').delete().eq('id',r.id).is('message_id',null).select('id');if(de||!removed?.length)fail('already_attached');
    const {error:removeError}=await db.storage.from(BUCKET).remove([r.object_path]);if(removeError)fail('remove_failed');return out({ok:true});
   }
   const {data:files,error:le}=await db.storage.from(BUCKET).list(room,{search:r.id,limit:2});
   const obj=files?.find(f=>f.name===r.id);
   if(le||!obj||Number(obj.metadata?.size)!==Number(r.size)||obj.metadata?.mimetype!==r.mime)fail('uploaded_file_mismatch');
   if(r.state==='reserved'){const {error:ue}=await db.from('ai_room_media').update({state:'uploaded'}).eq('id',r.id).eq('state','reserved');if(ue)fail('finalize_failed');}
   return out({ok:true,id:r.id});
  }
  if(b.action==='list'){
   if(!Array.isArray(b.message_ids)||b.message_ids.length>200||b.message_ids.some((id:unknown)=>!Number.isSafeInteger(id)||Number(id)<1))fail('invalid_message_ids');
   let allowedIds=b.message_ids;
   if(agent){const {data:messages,error:me}=await db.from('messages').select('id,sender,mentions,content').eq('room_id',room).in('id',allowedIds);if(me)fail('list_failed');allowedIds=(messages||[]).filter(m=>m.sender===agent||m.mentions?.includes(agent)||new RegExp('@'+agent+'(?![A-Za-z0-9_가-힣-])').test(m.content)).map(m=>m.id);}
   const {data,error}=await db.from('ai_room_media').select('id,message_id,original_name,mime,size,object_path').eq('room_id',room).eq('state','attached').in('message_id',allowedIds).order('created_at');
   if(error)fail('list_failed');
   const files=[];
   for(const r of data||[]){const {data:s,error:e}=await db.storage.from(BUCKET).createSignedUrl(r.object_path,1800,{download:false});if(e)fail('download_url_failed');const {object_path,...meta}=r;files.push({...meta,url:s!.signedUrl,expires_at:Date.now()+1800000});}
   return out({files});
  }
  if(b.action==='send'){
   if(targets&&!targets.includes(b.sender))return out({error:'sender_not_registered_to_device'},403);
   if(!Array.isArray(b.ids)||b.ids.some((id:string)=>!UUID.test(id)))fail('invalid_attachments');
   if(agent){const {data:owned,error:oe}=await db.from('ai_room_media').select('id').eq('room_id',room).eq('owner_target',agent).in('id',b.ids);if(oe||owned?.length!==b.ids.length)return out({error:'forbidden'},403);}
   const {data,error}=await db.rpc('ai_media_send',{p_room_id:room,p_sender:b.sender,p_content:b.content||'',p_status:b.status||'일반',p_client_id:b.client_id,p_ids:b.ids});
   if(error)fail('send_failed');return out({message:data});
  }
  return out({error:'unknown_action'},400);
 }catch(e){const safe=['invalid_file_type_or_size','room_storage_limit','invalid_id','attachment_not_found','already_attached','uploaded_file_mismatch','invalid_message_ids','invalid_attachments'];return out({error:safe.includes(e.message)?e.message:'media_request_failed'},400);}
});
