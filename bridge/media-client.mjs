// Uses the PC's existing DPAPI credential. Never prints tokens or signed URLs.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
const base=process.env.AI_ROOM_BRIDGE_HOME||path.join(process.env.LOCALAPPDATA,'SoonAiRoomBridge');
const config=JSON.parse(fs.readFileSync(path.join(base,'config.json'),'utf8'));
const secret=spawnSync(path.join(base,'secret-store.exe'),['read',path.join(base,'device-secret.dpapi')],{encoding:'utf8',windowsHide:true,timeout:10000});
if(secret.status!==0)throw new Error('credential_store_unavailable');
const token=secret.stdout.trim(), server=new URL(config.serverUrl);
if(server.protocol!=='https:'||!server.hostname.endsWith('.supabase.co'))throw new Error('invalid_server');
const args=process.argv.slice(3),command=process.argv[2];
const opt=k=>{const i=args.indexOf(k);return i<0?undefined:args[i+1];};
const types={'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.gif':'image/gif','.webp':'image/webp','.avif':'image/avif','.heic':'image/heic','.heif':'image/heif','.mp4':'video/mp4','.webm':'video/webm','.mov':'video/quicktime'};
async function api(action,params){const r=await fetch(server.origin+'/functions/v1/ai-room-media',{method:'POST',headers:{'Content-Type':'application/json',apikey:config.publishableKey},body:JSON.stringify({room_id:config.roomId,device_id:config.deviceId,device_token:token,action,...params}),signal:AbortSignal.timeout(60000)});const j=await r.json();if(!r.ok)throw new Error(j.error||'media_request_failed');return j;}
try{
 if(command==='read'||command==='reply'){
  const target=opt('--target')||'코드엑스';
  const rpc=command==='read'?'ai_bridge_read_message':'ai_bridge_send_message';
  const params=command==='read'?{p_message_id:Number(opt('--message'))}:{p_content:opt('--text')||'',p_status:opt('--status')||'일반',p_mentions:args.flatMap((x,i)=>x==='--mention'?[args[i+1]]:[]),p_client_id:opt('--client-id')||crypto.randomUUID()};
  const r=await fetch(server.origin+'/rest/v1/rpc/'+rpc,{method:'POST',headers:{'Content-Type':'application/json',apikey:config.publishableKey},body:JSON.stringify({p_device_id:config.deviceId,p_token:token,p_target:target,...params}),signal:AbortSignal.timeout(30000)});
  const j=await r.json();if(!r.ok)throw new Error(j.message||'message_request_failed');console.log(JSON.stringify(j,null,2));
 }else if(command==='list'||command==='download'){
  const message=Number(opt('--message'));if(!Number.isSafeInteger(message)||message<1)throw new Error('provide_message_id');
  const {files}=await api('list',{message_ids:[message]});
  if(command==='list')console.log(JSON.stringify({message,files:files.map(({url,expires_at,...f})=>f)},null,2));
  else{
   const directory=opt('--dir');if(!directory||!path.isAbsolute(directory))throw new Error('provide_absolute_download_directory');
   fs.mkdirSync(directory,{recursive:true});const saved=[];
   for(const f of files){if(opt('--id')&&opt('--id')!==f.id)continue;const name=f.original_name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/g,'')||'file';const target=path.join(directory,f.id+'-'+name);const r=await fetch(f.url,{signal:AbortSignal.timeout(180000)});if(!r.ok)throw new Error('download_failed');const data=Buffer.from(await r.arrayBuffer());if(data.length!==Number(f.size))throw new Error('download_size_mismatch');fs.writeFileSync(target,data,{flag:'wx'});saved.push(target);}
   console.log(JSON.stringify({message,saved},null,2));
  }
 }else if(command==='send'){
  const paths=args.flatMap((x,i)=>x==='--file'?[args[i+1]]:[]);if(paths.length<1||paths.length>6)throw new Error('provide_1_to_6_files');
  const sender=opt('--sender')||'코드엑스',ids=[],client_id=opt('--client-id')||crypto.randomUUID();
  console.log(JSON.stringify({client_id,phase:'uploading'}));
  try{
   for(const filename of paths){const stat=fs.statSync(filename),mime=types[path.extname(filename).toLowerCase()];if(!stat.isFile()||!mime||stat.size<1||stat.size>52428800)throw new Error('invalid_file');const file=await api('init',{name:path.basename(filename),mime,size:stat.size});ids.push(file.id);const r=await fetch(file.upload_url,{method:'PUT',headers:{'Content-Type':mime,'x-upsert':'false'},body:fs.readFileSync(filename),signal:AbortSignal.timeout(180000)});if(!r.ok)throw new Error('upload_failed');await api('finalize',{id:file.id});}
  }catch(e){for(const id of ids)try{await api('cancel',{id});}catch{}throw e;}
  // Do not cancel or retry an uncertain send; query the room by the printed client_id first.
  const {message}=await api('send',{sender,content:opt('--text')||'',status:opt('--status')||'일반',client_id,ids});
  console.log(JSON.stringify({sent:true,message_id:message.id,attachments:ids.length,client_id}));
 }else throw new Error('usage: list --message ID | download --message ID --dir ABSOLUTE | send --file FILE [--file FILE] --sender NAME --text TEXT');
}catch(e){console.error(e.message);process.exitCode=1;}
