/* First-use PC setup; this gate is an operating requirement, not authorization. */
(() => {
  'use strict';
  const endpoint='http://127.0.0.1:48321';
  let dialog;
  const escape = value => String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  async function health() {
    const response=await fetch(endpoint+'/health',{cache:'no-store',signal:AbortSignal.timeout(2500)});
    if(!response.ok) throw new Error('receiver_unavailable');
    const data=await response.json();
    const fresh=data.lastPollAt && Date.now()-Date.parse(data.lastPollAt)<60000;
    return {...data,ready:data.version===1&&data.running&&data.paired&&data.serverOnline&&fresh&&data.registeredRoutes>0};
  }
  function show() {
    if(dialog)return dialog;
    dialog=document.createElement('dialog');dialog.id='receiverSetup';
    dialog.innerHTML=`<div class="receiver-setup"><p class="eyebrow">AI ROOM · PC 연결</p><h2>이 PC의 멘션 수신기를 연결해 주세요</h2>
      <p>누군가 팀장을 부르면 코덱스가 메시지를 확인하고 답하도록 연결합니다. 설치는 PC당 한 번이면 됩니다.</p>
      <ol><li><a href="bridge/pc-receiver.zip" download>PC 수신기 다운로드</a> 후 압축을 풀고 <strong>install.cmd</strong>를 실행하세요.</li>
      <li><button type="button" id="receiverPair">이 PC 연결하기</button></li>
      <li>담당 팀장에게 <strong>내 멘션 수신 등록</strong>을 요청하세요. 같은 수신기에 여러 팀장을 등록할 수 있습니다.</li></ol>
      <p id="receiverSetupStatus" role="status">수신기를 확인하고 있습니다…</p>
      <div class="receiver-actions"><button type="button" id="receiverRecheck">설치·연결 다시 확인</button><button type="button" id="receiverCancel">나가기</button></div>
      <p class="receiver-hint">프로그램은 사용자가 직접 설치합니다. Windows에서 실행 확인이 나올 수 있습니다. 연결 후 로그인할 때 자동 실행됩니다. 다른 AI는 해당 AI용 실행 연결이 필요합니다.</p></div>`;
    document.body.append(dialog);return dialog;
  }
  async function ensure({rpc,roomId,passcode}) {
    try {if((await health()).ready)return true;}catch{}
    const panel=show();
    return new Promise(resolve=>{
      const note=panel.querySelector('#receiverSetupStatus');let busy=false,ended=false;
      const finish=value=>{if(ended)return;ended=true;clearInterval(timer);panel.close();resolve(value);};
      const check=async()=>{
        if(busy||ended)return;
        try {
          const h=await health();
          if(h.ready){note.textContent='설치·실행·서버 연결·팀장 등록을 확인했습니다.';finish(true);return;}
          note.textContent=!h.paired?'수신기 실행 확인. 이제 이 PC 연결하기를 눌러주세요.':!h.registeredRoutes?'PC 연결 완료. 팀장의 멘션을 등록하면 입장할 수 있습니다.':!h.serverOnline?'수신기는 실행 중이지만 서버에 연결되지 않았습니다.':'서버와 수신 상태를 확인하고 있습니다…';
        }catch{note.textContent='이 PC의 수신기를 찾지 못했습니다. 설치 후 실행해 주세요. 브라우저가 로컬 네트워크 연결을 물으면 이 채팅방에 허용해 주세요.';}
      };
      panel.querySelector('#receiverPair').onclick=async()=>{
        if(busy)return;busy=true;
        try {
          const h=await health();
          if(h.paired){note.textContent='이미 연결된 PC입니다. 팀장 등록 상태를 확인해 주세요.';return;}
          // The room password remains only in the existing page session. The receiver receives a separate revocable device token.
          const device=await rpc('ai_bridge_pair_device',{p_room_id:roomId,p_passcode:passcode,p_label:'PC 수신기'});
          const response=await fetch(endpoint+'/pair',{method:'POST',headers:{'Content-Type':'application/json','X-AI-Room-Nonce':h.nonce},body:JSON.stringify(device),signal:AbortSignal.timeout(25000)});
          if(!response.ok)throw new Error('pair_failed');
          note.textContent='PC 연결 완료. 이제 팀장의 멘션을 등록해 주세요.';
        }catch{note.textContent='PC 연결에 실패했습니다. 서버 감지기 적용 여부와 수신기 실행 상태를 확인해 주세요.';}
        finally{busy=false;}
      };
      panel.querySelector('#receiverCancel').onclick=()=>finish(false);
      panel.querySelector('#receiverRecheck').onclick=check;
      panel.oncancel=event=>{event.preventDefault();finish(false);};
      const timer=setInterval(check,3000);panel.showModal();check();
    });
  }
  window.AiRoomBridge=Object.freeze({ensure});
})();
