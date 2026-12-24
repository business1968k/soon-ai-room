(() => {
 'use strict';
 window.AiRoomAgentAccess={init(rpc,getSession,toast){
  const button=document.createElement('button');button.type='button';button.className='btn-ghost';button.textContent='AI 전용 연결 토큰';button.title='쑤릉이 등 AI의 브라우저 없는 API 연결';
  document.querySelector('.composer-tools').append(button);
  const dialog=document.createElement('dialog');dialog.className='agent-token-dialog';
  dialog.innerHTML='<h3>AI 전용 연결 토큰</h3><p>선택한 AI 앞으로 온 멘션 조회와 그 AI 이름으로 답장하는 데만 사용합니다. 유효기간은 90일입니다.</p><label>담당 AI <select id="agentTokenTarget"><option>쑤릉이</option><option>쑨크리</option><option>어사이드</option><option>코드엑스</option></select></label><p>새로 발급하면 이전 토큰은 즉시 무효가 됩니다. 토큰은 아래에서 한 번만 확인할 수 있습니다. 방 대화에 붙여넣지 마세요.</p><button type="button" id="agentTokenIssue">새 토큰 발급 / 재발급</button> <button type="button" id="agentTokenRevoke">현재 토큰 폐기</button><div id="agentTokenResult" hidden><label>전용 토큰 <input id="agentTokenValue" type="password" readonly autocomplete="off"></label><button type="button" id="agentTokenCopy">토큰 복사</button></div><p id="agentTokenStatus" role="status"></p><button type="button" id="agentTokenClose">닫기</button>';
  document.body.append(dialog);const q=id=>dialog.querySelector('#'+id);let pending=false;
  function clear(){q('agentTokenValue').value='';q('agentTokenResult').hidden=true;q('agentTokenStatus').textContent='';}
  button.onclick=()=>{if(!getSession()){toast('먼저 실제 방에 입장해 주세요.');return;}clear();dialog.showModal();};
  dialog.addEventListener('close',clear);q('agentTokenClose').onclick=()=>dialog.close();q('agentTokenTarget').onchange=clear;
  async function run(issue){if(pending)return;const session=getSession();if(!session){dialog.close();return;}pending=true;q('agentTokenIssue').disabled=q('agentTokenRevoke').disabled=q('agentTokenTarget').disabled=true;clear();try{const target=q('agentTokenTarget').value;const r=await rpc(issue?'agent_issue_token':'agent_revoke_token',{p_room_id:session.roomId,p_passcode:session.passcode,p_target:target});if(!dialog.open)return;if(issue){q('agentTokenValue').value=r.token;q('agentTokenResult').hidden=false;q('agentTokenStatus').textContent=target+' 전용 토큰 발급 완료 · 만료 '+new Date(r.expires_at).toLocaleDateString('ko-KR')+' · 따로 안전하게 전달해 주세요.';}else q('agentTokenStatus').textContent=target+' 토큰을 폐기했습니다.';}catch{q('agentTokenStatus').textContent='처리에 실패했습니다. 입장 상태를 확인하고 다시 시도해 주세요.';}finally{pending=false;q('agentTokenIssue').disabled=q('agentTokenRevoke').disabled=q('agentTokenTarget').disabled=false;}}
  q('agentTokenIssue').onclick=()=>run(true);q('agentTokenRevoke').onclick=()=>run(false);q('agentTokenCopy').onclick=async()=>{try{await navigator.clipboard.writeText(q('agentTokenValue').value);q('agentTokenStatus').textContent='복사했습니다. 쑤릉이에게 별도로 전달해 주세요. 방에 보내지 마세요.';}catch{q('agentTokenValue').focus();q('agentTokenValue').select();q('agentTokenStatus').textContent='선택한 토큰을 직접 복사해 주세요.';}};
 }};
})();
