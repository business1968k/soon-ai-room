import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomInt} from 'node:crypto';
test('loopback receiver enforces Origin/nonce and does not treat unpaired as ready',{timeout:12000},async()=>{
  const port=randomInt(49152,65000),endpoint=`http://127.0.0.1:${port}`;
  const child=spawn(process.execPath,[fileURLToPath(new URL('./receiver.mjs',import.meta.url)),'run'],{
    env:{...process.env,AI_ROOM_BRIDGE_HOME:mkdtempSync(path.join(tmpdir(),'ai-room-receiver-test-')),AI_ROOM_BRIDGE_TEST_PORT:String(port)},windowsHide:true,stdio:'ignore'});
  try {
    let response;
    for(let i=0;i<30;i++){
      try{response=await fetch(endpoint+'/health',{headers:{Origin:'https://business1968k.github.io'},signal:AbortSignal.timeout(500)});break;}catch{await new Promise(r=>setTimeout(r,100));}
    }
    assert.ok(response,'receiver started');
    const h=await response.json();assert.equal(h.running,true);assert.equal(h.paired,false);assert.equal(h.serverOnline,false);assert.equal(h.registeredRoutes,0);
    assert.equal((await fetch(endpoint+'/health',{headers:{Origin:'https://evil.example'}})).status,403);
    assert.equal((await fetch(endpoint+'/health')).status,403);
    assert.equal((await fetch(endpoint+'/pair',{method:'POST',headers:{Origin:'https://business1968k.github.io','Content-Type':'application/json'},body:'{}'})).status,403);
    assert.equal((await fetch(endpoint+'/pair',{method:'POST',headers:{Origin:'https://business1968k.github.io','Content-Type':'application/json','X-AI-Room-Nonce':h.nonce},body:'{}'})).status,400);
    const preflight=await fetch(endpoint+'/pair',{method:'OPTIONS',headers:{Origin:'https://business1968k.github.io','Access-Control-Request-Private-Network':'true'}});
    assert.equal(preflight.status,204);assert.equal(preflight.headers.get('Access-Control-Allow-Private-Network'),'true');
  }finally{if(child.exitCode===null){child.kill();await Promise.race([new Promise(r=>child.once('exit',r)),new Promise(r=>setTimeout(r,1000))]);}}
});
