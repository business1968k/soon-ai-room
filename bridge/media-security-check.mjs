import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import assert from 'node:assert/strict';
const base=process.env.AI_ROOM_BRIDGE_HOME;const c=JSON.parse(fs.readFileSync(path.join(base,'config.json'),'utf8'));
const h=spawnSync(path.join(base,'secret-store.exe'),['read',path.join(base,'device-secret.dpapi')],{encoding:'utf8',windowsHide:true});if(h.status!==0)throw new Error('credential_store_unavailable');const token=h.stdout.trim();
const auth={room_id:c.roomId,device_id:c.deviceId,device_token:token};const endpoint=c.serverUrl+'/functions/v1/ai-room-media';
async function call(body,origin){const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',apikey:c.publishableKey,...(origin?{Origin:origin}:{})},body:JSON.stringify(body)});return {status:r.status,data:await r.json()};}
assert.equal((await call({room_id:c.roomId,action:'list',message_ids:[551]})).status,401);
assert.equal((await call({...auth,device_token:'bad',action:'list',message_ids:[551]})).status,401);
assert.equal((await call({...auth,room_id:'wrong-room',action:'list',message_ids:[551]})).status,401);
assert.equal((await call({...auth,action:'init',name:'x.svg',mime:'image/svg+xml',size:100})).status,400);
assert.equal((await call({...auth,action:'init',name:'x.mp4',mime:'video/mp4',size:52428801})).status,400);
assert.equal((await call({...auth,action:'list',message_ids:[551]},'https://not-the-room.example')).status,403);
const meta=await call({...auth,action:'list',message_ids:[551]});assert.equal(meta.status,200);assert.equal(meta.data.files.length,2);
const signed=await fetch(meta.data.files[0].url);assert.equal(signed.status,200);
const direct=await fetch(c.serverUrl+'/storage/v1/object/public/ai-room-media/'+c.roomId+'/'+meta.data.files[0].id);assert.notEqual(direct.status,200);
const table=await fetch(c.serverUrl+'/rest/v1/ai_room_media?select=id',{headers:{apikey:c.publishableKey}});assert.notEqual(table.status,200);
console.log(JSON.stringify({passed:9,checks:['missing credential','bad credential','room isolation','SVG denial','size limit','origin restriction','authenticated list','signed read/private bucket','anonymous metadata denied']}));
