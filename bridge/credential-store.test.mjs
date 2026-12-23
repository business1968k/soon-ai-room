import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
test('Windows credential helper encrypts and decrypts through pipes without PowerShell scripts',()=>{
  const helper=fileURLToPath(new URL('./secret-store.exe',import.meta.url));
  const file=path.join(mkdtempSync(path.join(tmpdir(),'ai-room-dpapi-')),'protected.bin');
  const secret=randomBytes(32).toString('hex');
  const saved=spawnSync(helper,['write',file],{input:secret,encoding:'utf8',windowsHide:true,timeout:5000});
  assert.equal(saved.status,0);
  assert.ok(!readFileSync(file).includes(Buffer.from(secret)));
  const loaded=spawnSync(helper,['read',file],{encoding:'utf8',windowsHide:true,timeout:5000});
  assert.equal(loaded.status,0);assert.equal(loaded.stdout,secret);
});
