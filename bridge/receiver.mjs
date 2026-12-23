import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { notificationText, validateRoute, shouldDeliver, budgetAvailable, validateRoomUrl, classifyCodexDelivery } from './receiver-core.mjs';

const base = process.env.AI_ROOM_BRIDGE_HOME || path.join(process.env.LOCALAPPDATA || os.homedir(), 'SoonAiRoomBridge');
const port = Number(process.env.AI_ROOM_BRIDGE_TEST_PORT || 48321);
if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('invalid_port');
fs.mkdirSync(base, {recursive:true});
const configFile = path.join(base, 'config.json');
const stateFile = path.join(base, 'delivery-state.json');
const statusFile = path.join(base, 'status.json');
const helper = path.join(path.dirname(fileURLToPath(import.meta.url)), 'secret-store.exe');
const defaultConfig = {version:1, roomUrl:'https://business1968k.github.io/soon-ai-room/', serverUrl:'https://lemsynrtpjpwmsripqqa.supabase.co', publishableKey:'sb_publishable_Xyr4mwjb2Gxq9JxslGRewg_IadqZdnd', roomId:'main', routes:[], pollMs:15000};
function read(file, fallback) {try {return JSON.parse(fs.readFileSync(file,'utf8'));} catch {return fallback;}}
function write(file, obj) {const tmp = file + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp,JSON.stringify(obj,null,2)); fs.renameSync(tmp,file);}
let config = {...defaultConfig,...read(configFile,{})};
let state = read(stateFile,{});
let status = {version:1, installed:true, running:true, paired:false, serverOnline:false, registeredRoutes:config.routes.length, lastPollAt:null};
let token;
function protect(action, value) {
  const result = spawnSync(helper,[action,path.join(base,'device-secret.dpapi')],{input:value || '',encoding:'utf8',windowsHide:true,timeout:10000});
  if (result.status !== 0) throw new Error('credential_store_failed');
  return result.stdout.trim();
}
try {if(config.deviceId) token = protect('read');} catch {status.error='credential_store_unavailable';}
async function rpc(name, args) {
  const u = new URL(config.serverUrl);
  if (u.protocol !== 'https:' || !u.hostname.endsWith('.supabase.co')) throw new Error('invalid_server');
  const res = await fetch(`${u.origin}/rest/v1/rpc/${name}`,{method:'POST',headers:{'Content-Type':'application/json',apikey:config.publishableKey},body:JSON.stringify(args),signal:AbortSignal.timeout(12000)});
  if(!res.ok) throw new Error(`server_http_${res.status}`);
  return res.json();
}
const auth = () => ({p_device_id:config.deviceId,p_token:token});
const command = process.argv[2] || 'run';
const values = process.argv.slice(3);
function arg(k) {const i=values.indexOf(k); return i<0?undefined:values[i+1];}
if (command === 'configure') {
  config.roomUrl=validateRoomUrl(arg('--room-url'));
  write(configFile,config);console.log(JSON.stringify({configured:true,roomUrl:config.roomUrl}));process.exit(0);
}
if (command === 'register') {
  const route = validateRoute({mention:arg('--mention'),adapter:'codex',threadId:arg('--thread') || process.env.CODEX_THREAD_ID});
  config.routes=config.routes.filter(r=>r.mention!==route.mention); config.routes.push(route); write(configFile,config);
  console.log(JSON.stringify({registered:true,mention:route.mention,threadId:route.threadId}));
  process.exit(0);
}
if (command === 'register-external') {
  const source=arg('--file');
  const route=validateRoute(read(source,{}));
  config.routes=config.routes.filter(r=>r.mention!==route.mention); config.routes.push(route); write(configFile,config);
  console.log(JSON.stringify({registered:true,mention:route.mention,adapter:route.adapter})); process.exit(0);
}
if (command === 'status') {console.log(JSON.stringify(read(statusFile,{running:false}),null,2));process.exit(0);}
if (command !== 'run' && command !== 'once') throw new Error('unknown_command');

// A process lock prevents two receivers on the same PC from sending duplicate wakes.
const lock=path.join(base,'receiver.lock');
try {fs.writeFileSync(lock,String(process.pid),{flag:'wx'});} catch {
  const pid=Number(fs.readFileSync(lock,'utf8')); let alive=false;
  try {process.kill(pid,0);alive=true;} catch {}
  if(alive) {console.log('receiver_already_running');process.exit(0);}
  fs.unlinkSync(lock); fs.writeFileSync(lock,String(process.pid),{flag:'wx'});
}
process.on('exit',()=>{try {fs.unlinkSync(lock);} catch {}});
process.on('SIGINT',()=>process.exit(0));
process.on('SIGTERM',()=>process.exit(0));
function saveStatus() {status.paired=Boolean(config.deviceId&&token);status.registeredRoutes=config.routes.length;write(statusFile,{...status,checkedAt:new Date().toISOString()});}
function invoke(route,event) {
  const roomUrl=validateRoomUrl(config.roomUrl);
  const text=notificationText(event,roomUrl);
  if(route.adapter==='codex') {
    let executable=config.codexExecutable;
    if(!executable) {
      const lookup=spawnSync(helper,['codex-path'],{encoding:'utf8',windowsHide:true,timeout:15000});
      if(lookup.status===0)executable=lookup.stdout.trim();
    }
    return spawnSync(executable || 'codex.exe',['queue','--thread',route.threadId,'--message',text,'--resume'],{encoding:'utf8',windowsHide:true,timeout:30000});
  }
  // External adapters are local, explicitly enrolled executables. Incoming text never becomes code or arguments.
  return spawnSync(route.executable,route.args,{input:JSON.stringify({version:1,mention:event.target,messageId:event.message_id,roomUrl}),encoding:'utf8',windowsHide:true,timeout:30000});
}
let polling=false;
const registered = new Set();
async function tick() {
  if(polling)return; polling=true;
  try {
    config={...defaultConfig,...read(configFile,{})};
    if(!token || !config.deviceId) {saveStatus();return;}
    for(const route of config.routes) {
      validateRoute(route);
      if(!registered.has(route.mention)) {
        await rpc('ai_bridge_register_route',{...auth(),p_target:route.mention});
        registered.add(route.mention);
      }
    }
    const events=await rpc('ai_bridge_poll',auth());
    status.serverOnline=true;status.lastPollAt=new Date().toISOString();delete status.error;
    for (const event of events) {
      const route=config.routes.find(r=>r.mention===event.target);
      if(!route)continue;
      if(state[event.id]) {
        // Reconcile an earlier successful queue with an interrupted server acknowledgement.
        await rpc('ai_bridge_ack',{...auth(),p_event_id:event.id,p_outcome:state[event.id].outcome}); continue;
      }
      if(!shouldDeliver(event,route,state))continue;
      const history=(state._wakeHistory||[]).filter(t=>Date.now()-t<86400000);
      if(!budgetAvailable(history)) {status.error='wake_budget_exceeded';continue;}
      // Persist before invoking: ambiguous queue outcomes must NEVER cause automatic retries.
      state._wakeHistory=[...history,Date.now()];
      state[event.id]={outcome:'unconfirmed',at:new Date().toISOString()};write(stateFile,state);
      const result=invoke(route,event);
      const delivery=route.adapter==='codex'?classifyCodexDelivery(result):{outcome:result.status===0?'queued':'unconfirmed',wakeState:'adapter_accepted',errorCode:result.error?.code||null};
      const outcome=delivery.outcome;
      status.lastCommand={exitCode:result.status,errorCode:delivery.errorCode};
      state[event.id]={outcome,at:new Date().toISOString()};write(stateFile,state);
      await rpc('ai_bridge_ack',{...auth(),p_event_id:event.id,p_outcome:outcome});
      if(outcome==='unconfirmed')status.error='delivery_unconfirmed_manual_check_required';
      status.lastDelivery={messageId:event.message_id,target:event.target,outcome,wakeState:delivery.wakeState};
    }
  }catch(err){status.serverOnline=false;status.error=/^[a-z_]+(?:_\d+)?$/.test(err.message)?err.message:'connection_failed';}
  finally{polling=false;saveStatus();}
}
if(command==='once') {await tick();console.log(JSON.stringify(status));process.exit(0);}

let pairingNonce=crypto.randomBytes(24).toString('hex');
const local=http.createServer(async(req,res)=>{
  const origin=req.headers.origin;
  const allowedOrigins=new Set([new URL(validateRoomUrl(config.roomUrl)).origin]);
  if(process.env.AI_ROOM_BRIDGE_DEV==='1')allowedOrigins.add('http://127.0.0.1:48322');
  if(req.headers.host!==`127.0.0.1:${port}` || !allowedOrigins.has(origin)) {res.writeHead(403);res.end();return;}
  res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');res.setHeader('Cache-Control','no-store');
  if(req.method==='OPTIONS') {res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type, X-AI-Room-Nonce');res.setHeader('Access-Control-Allow-Private-Network','true');res.writeHead(204);res.end();return;}
  res.setHeader('Content-Type','application/json');
  if(req.url==='/health' && req.method==='GET') {res.end(JSON.stringify({...status,nonce:pairingNonce}));return;}
  if(req.url==='/pair' && req.method==='POST') {
    if(req.headers['x-ai-room-nonce']!==pairingNonce) {res.writeHead(403);res.end('{}');return;}
    let body=''; for await(const part of req){body+=part;if(body.length>8192){res.writeHead(413);res.end();return;}}
    try {
      const data=JSON.parse(body);
      if(!/^[a-f0-9-]{36}$/.test(data.deviceId)||!/^[a-f0-9]{64}$/.test(data.token))throw new Error('invalid_pairing');
      const oldConfig=config,oldToken=token;
      config={...config,deviceId:data.deviceId};token=data.token;
      try{await rpc('ai_bridge_ping',auth());}catch(err){config=oldConfig;token=oldToken;throw err;}
      protect('write',token);config={...defaultConfig,...read(configFile,{}),deviceId:data.deviceId};write(configFile,config);registered.clear();pairingNonce=crypto.randomBytes(24).toString('hex');
      status.paired=true; await tick();res.end(JSON.stringify({paired:true}));
    } catch {res.writeHead(400);res.end(JSON.stringify({error:'pairing_failed'}));} return;
  }
  res.writeHead(404);res.end('{}');
});
local.listen(port,'127.0.0.1',()=>{saveStatus();tick();});
setInterval(tick,Math.max(10000,config.pollMs));
