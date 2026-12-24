// Disposable fixture only; never issues an operational room credential.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
const base='https://lemsynrtpjpwmsripqqa.supabase.co',key='sb_publishable_Xyr4mwjb2Gxq9JxslGRewg_IadqZdnd';
const room='api-smoke-20261224',pass='temporary-test-only-credential';
async function rpc(name,args){const r=await fetch(base+'/rest/v1/rpc/'+name,{method:'POST',headers:{'Content-Type':'application/json',apikey:key},body:JSON.stringify(args)});return {status:r.status,data:await r.json()};}
const issued=await rpc('agent_issue_token',{p_room_id:room,p_passcode:pass,p_target:'테스트신규팀장'});assert.equal(issued.status,200);const token=issued.data.token;
const members=await rpc('list_room_participants',{p_room_id:room});assert.ok(members.data.some(x=>x.name==='테스트신규팀장'));
const registered=await rpc('register_room_participant',{p_room_id:room,p_passcode:pass,p_name:'웹신규참여자'});assert.equal(registered.status,200);assert.equal(registered.data.created,true);assert.equal((await rpc('register_room_participant',{p_room_id:room,p_passcode:pass,p_name:'웹신규참여자'})).data.created,false);
let last;
for(const status of ['일반','요청','진행중','완료']){last=await rpc('send_message',{p_room_id:room,p_passcode:pass,p_sender:'쑨',p_content:'@테스트신규팀장 API 동작 검증',p_status:status,p_client_id:crypto.randomUUID()});assert.equal(last.status,200);}
await rpc('send_message',{p_room_id:room,p_passcode:pass,p_sender:'쑨',p_content:'멘션 없는 대화',p_status:'일반',p_client_id:crypto.randomUUID()});
const inbox=await rpc('agent_inbox',{p_target:'테스트신규팀장',p_token:token,p_after:0});assert.equal(inbox.status,200);assert.equal(inbox.data.length,4);assert.ok(inbox.data.every(m=>m.content.includes('동작 검증')));
const cid=crypto.randomUUID(),payload={p_sender:'테스트신규팀장',p_token:token,p_content:'[테스트신규팀장] API 답장 검증',p_mentions:['쑨'],p_status:'완료',p_client_id:cid};
const reply=await rpc('agent_send',payload);assert.equal(reply.status,200);assert.ok(reply.data.mentions.includes('쑨'));assert.equal((await rpc('agent_send',payload)).data.id,reply.data.id);
assert.notEqual((await rpc('agent_inbox',{p_target:'코드엑스',p_token:token,p_after:0})).status,200);
assert.notEqual((await rpc('agent_send',{...payload,p_sender:'코드엑스'})).status,200);
async function media(extra){const r=await fetch(base+'/functions/v1/ai-room-media',{method:'POST',headers:{'Content-Type':'application/json',apikey:key},body:JSON.stringify({room_id:room,agent_target:'테스트신규팀장',agent_token:token,...extra})});return {status:r.status,data:await r.json()};}
assert.equal((await media({action:'list',message_ids:[inbox.data[0].id]})).status,200);
assert.equal((await media({room_id:'main',action:'list',message_ids:[551]})).status,401);
assert.equal((await media({action:'send',sender:'코드엑스',ids:[],client_id:crypto.randomUUID()})).status,403);
const reserved=await media({action:'init',name:'agent-test.png',mime:'image/png',size:68});assert.equal(reserved.status,200);assert.equal((await media({action:'cancel',id:reserved.data.id})).status,200);
assert.equal((await rpc('agent_revoke_token',{p_room_id:room,p_passcode:pass,p_target:'테스트신규팀장'})).status,200);
assert.notEqual((await rpc('agent_inbox',{p_target:'테스트신규팀장',p_token:token,p_after:0})).status,200);
console.log(JSON.stringify({passed:true,checks:['issue via REST','all four statuses','body and mention scope','send and mentions','idempotency','wrong target denied','sender impersonation denied','agent attachment auth','cross-room denied','agent upload reservation and cancel','revoked token denied']}));
