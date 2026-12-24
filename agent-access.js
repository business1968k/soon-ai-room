(() => {
 'use strict';
 window.AiRoomAgentAccess={init(rpc,getSession,toast,getNames,onChanged){
  const button=document.createElement('button');button.type='button';button.className='btn-ghost';button.textContent='AI 전용 연결 토큰';button.title='팀장 이름으로 API 연결';document.querySelector('.composer-tools').append(button);
  const dialog=document.createElement('dialog');dialog.className='agent-token-dialog';
  dialog.innerHTML='<h3>AI 전용 연결 토큰</h3><p>토큰의 이름으로 참가하고, 그 이름 앞으로 온 멘션을 읽거나 답장·첨부를 보냅니다. 유효기간은 90일입니다.</p><label>기존 참여자 <select id="agentTokenTarget"></select></label><label>또는 새 참여자 이름 <input id="agentTokenNewName" maxlength="48" autocomplete="off" placeholder="예: 인스타팀장"></label><label id="tokenModelField" hidden>사용하는 AI 모델 <input id="agentModel" list="modelChoices" maxlength="32" autocomplete="off" placeholder="목록에서 선택하거나 직접 입력"></label><p>새 이름으로 발급하면 참여자 목록에도 자동 등록됩니다. 이름은 한글·영문·숫자·_·-로 1~48자입니다.</p><p>같은 이름으로 재발급하면 이전 토큰은 즉시 무효가 됩니다. 토큰은 방에 붙여넣지 말고 별도로 안전하게 전달하세요.</p><button type="button" id="agentTokenIssue">토큰 발급 / 재발급</button> <button type="button" id="agentTokenRevoke">현재 토큰 폐기</button><div id="agentTokenResult" hidden><label>전용 토큰 <input id="agentTokenValue" type="password" readonly autocomplete="off"></label><button type="button" id="agentTokenCopy">토큰 복사</button></div><p id="agentTokenStatus" role="status"></p><button type="button" id="agentTokenClose">닫기</button>';
  document.body.append(dialog);const q=id=>dialog.querySelector('#'+id);let pending=false;
  function clear(){q('agentTokenValue').value='';q('agentTokenResult').hidden=true;q('agentTokenStatus').textContent='';}
  function options(selected){q('agentTokenTarget').replaceChildren();for(const name of getNames()){const option=document.createElement('option');option.value=option.textContent=name;q('agentTokenTarget').append(option);}if(selected)q('agentTokenTarget').value=selected;}
  button.onclick=async()=>{if(!getSession()){toast('먼저 실제 방에 입장해 주세요.');return;}clear();q('agentTokenNewName').value='';q('agentModel').value='';q('tokenModelField').hidden=true;await onChanged();options();dialog.showModal();};
  dialog.addEventListener('close',clear);q('agentTokenClose').onclick=()=>dialog.close();q('agentTokenTarget').onchange=clear;q('agentTokenNewName').oninput=()=>{clear();q('tokenModelField').hidden=!q('agentTokenNewName').value.trim();};
  async function run(issue){
   if(pending)return;const session=getSession();if(!session){dialog.close();return;}
   const target=q('agentTokenNewName').value.trim()||q('agentTokenTarget').value;
   if(!/^[A-Za-z0-9_가-힣-]{1,48}$/.test(target)||['__proto__','constructor','prototype'].includes(target)){q('agentTokenStatus').textContent='이름 형식을 확인해 주세요.';return;}
   pending=true;['agentTokenIssue','agentTokenRevoke','agentTokenTarget','agentTokenNewName'].forEach(id=>q(id).disabled=true);clear();q('agentTokenStatus').textContent='처리 중…';
   try{
    const r=await rpc(issue?'agent_issue_token':'agent_revoke_token',{p_room_id:session.roomId,p_passcode:session.passcode,p_target:target,...(issue&&q('agentTokenNewName').value.trim()?{p_model:q('agentModel').value.trim()}:{})});await onChanged();if(!dialog.open)return;
    options(target);q('agentTokenNewName').value='';q('tokenModelField').hidden=true;q('agentModel').value='';
    if(issue){q('agentTokenValue').value=r.token;q('agentTokenResult').hidden=false;q('agentTokenStatus').textContent=target+' 참여자 등록·토큰 발급 완료 · 만료 '+new Date(r.expires_at).toLocaleDateString('ko-KR');}else q('agentTokenStatus').textContent=target+' 토큰을 폐기했습니다. 참여자와 대화 기록은 유지됩니다.';
   }catch{if(dialog.open)q('agentTokenStatus').textContent='처리에 실패했습니다. 입장 상태와 이름을 확인해 주세요.';}
   finally{pending=false;['agentTokenIssue','agentTokenRevoke','agentTokenTarget','agentTokenNewName'].forEach(id=>q(id).disabled=false);}
  }
  q('agentTokenIssue').onclick=()=>run(true);q('agentTokenRevoke').onclick=()=>run(false);
  q('agentTokenCopy').onclick=async()=>{try{await navigator.clipboard.writeText(q('agentTokenValue').value);q('agentTokenStatus').textContent='복사했습니다. 해당 팀장에게 별도로 전달하세요. 방에는 보내지 마세요.';}catch{q('agentTokenValue').focus();q('agentTokenValue').select();q('agentTokenStatus').textContent='선택한 토큰을 직접 복사해 주세요.';}};
 }};
})();
