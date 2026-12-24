/* Private room media: credentials are sent only to the configured Supabase origin. */
(() => {
 'use strict';
 const LIMIT=50*1024*1024, TYPES=['image/jpeg','image/png','image/webp','image/gif','image/avif','image/heic','image/heif','video/mp4','video/webm','video/quicktime'];
 const EXT={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif',avif:'image/avif',heic:'image/heic',heif:'image/heif',mp4:'video/mp4',webm:'video/webm',mov:'video/quicktime'};
 let context,toast,selected=[],sendingId=null,busy=false,queue=new Map(),scheduled=false,sessionKey=null;
 const cache=new Map();
 const bytes=n=>n<1048576?(n/1024).toFixed(0)+' KB':(n/1048576).toFixed(1)+' MB';
 function ctx(){const c=context();if(!c?.passcode)throw new Error('먼저 방에 입장해 주세요.');return c;}
 async function request(action,params={}){
  const c=ctx(),u=new URL(c.url);if(u.protocol!=='https:'||!u.hostname.endsWith('.supabase.co'))throw new Error('파일 서버 주소를 확인해 주세요.');
  const res=await fetch(u.origin+'/functions/v1/ai-room-media',{method:'POST',headers:{'Content-Type':'application/json',apikey:c.key},body:JSON.stringify({room_id:c.roomId,passcode:c.passcode,action,...params}),signal:AbortSignal.timeout(60000)});
  const data=await res.json();if(!res.ok)throw new Error(({room_storage_limit:'방 저장 공간이 가득 찼어요. 관리자에게 알려 주세요.',unauthorized:'입장 정보를 다시 확인해 주세요.',invalid_file_type_or_size:'지원하지 않는 파일이거나 50MB를 넘었어요.'})[data.error]||'파일 처리에 실패했어요. 다시 시도해 주세요.');return data;
 }
 function resetContext(){const c=context?.(),key=c?.roomId+'|'+c?.passcode;if(key!==sessionKey){selected=[];sendingId=null;cache.clear();queue.clear();sessionKey=key;renderSelected();}}
 function renderSelected(){
  const box=document.getElementById('attachmentSelection');if(!box)return;box.replaceChildren();
  selected.forEach((item,i)=>{const row=document.createElement('div');row.className='attachment-selected';const label=document.createElement('span');label.textContent=item.file.name+' · '+bytes(item.file.size);const remove=document.createElement('button');remove.type='button';remove.textContent='×';remove.disabled=busy;remove.setAttribute('aria-label',item.file.name+' 첨부 취소');remove.onclick=async()=>{if(busy)return;if(item.id){try{await request('cancel',{id:item.id});}catch(e){toast(e.message);return;}}selected.splice(i,1);sendingId=null;renderSelected();};row.append(label,remove);box.append(row);});
 }
 function choose(files){resetContext();if(busy)return;for(const file of files){const mime=file.type||EXT[file.name.split('.').pop().toLowerCase()];if(!TYPES.includes(mime)||file.size<1||file.size>LIMIT){toast(file.name+': 이미지·영상만, 파일당 최대 50MB까지 가능해요.');continue;}if(selected.length>=6){toast('한 메시지에 최대 6개까지 첨부할 수 있어요.');break;}selected.push({file,mime,id:null,uploaded:false});}sendingId=null;renderSelected();}
 function card(file){
  const fig=document.createElement('figure');fig.className='attachment-card';
  const url=new URL(file.url);if(url.protocol!=='https:'||url.origin!==new URL(ctx().url).origin)return fig;
  if(file.mime.startsWith('image/')&&!/heic|heif/.test(file.mime)){
   const link=document.createElement('a');link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';const img=document.createElement('img');img.src=url.href;img.alt=file.original_name;img.loading='lazy';img.onerror=()=>{img.replaceWith(document.createTextNode('미리보기를 열 수 없어요. 아래 파일 열기를 이용해 주세요.'));};link.append(img);fig.append(link);
  }else if(file.mime.startsWith('video/')){const video=document.createElement('video');video.src=url.href;video.controls=true;video.preload='metadata';video.playsInline=true;video.setAttribute('aria-label',file.original_name);fig.append(video);}
  const caption=document.createElement('figcaption');caption.textContent=file.original_name+' · '+bytes(file.size);
  const link=document.createElement('a');link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';link.referrerPolicy='no-referrer';link.textContent='파일 열기 / 저장';
  fig.append(caption,link);return fig;
 }
 function paint(node,files){if(!node.isConnected)return;node.replaceChildren(...files.map(card));if(!files.length)node.textContent='첨부파일이 없거나 정리된 메시지입니다.';}
 async function flush(){
  scheduled=false;const batch=[...queue];queue.clear();if(!batch.length)return;
  try{const {files}=await request('list',{message_ids:batch.map(([id])=>Number(id))});for(const [id,nodes]of batch){const items=files.filter(f=>Number(f.message_id)===Number(id));cache.set(id,{files:items,until:Date.now()+20*60000});nodes.forEach(n=>paint(n,items));}}
  catch(e){for(const [,nodes]of batch)nodes.forEach(n=>{if(!n.isConnected)return;n.replaceChildren();const retry=document.createElement('button');retry.textContent='첨부파일 다시 불러오기';retry.type='button';retry.onclick=()=>{n.textContent='불러오는 중…';enqueue(n.dataset.messageId,n);};n.append(retry);});}
 }
 function enqueue(id,node){const nodes=queue.get(id)||[];nodes.push(node);queue.set(id,nodes);if(!scheduled){scheduled=true;setTimeout(flush,0);}}
 window.AiRoomMedia={
  init(getContext,showToast){context=getContext;toast=showToast;const row=document.querySelector('.composer-input-row');const input=document.createElement('input');input.type='file';input.id='attachmentInput';input.multiple=true;input.accept=TYPES.join(',');input.hidden=true;const button=document.createElement('button');button.id='attachBtn';button.type='button';button.textContent='📎';button.title='이미지·영상 첨부 (파일당 50MB, 최대 6개)';button.setAttribute('aria-label','이미지·영상 첨부');button.onclick=()=>{try{ctx();input.click();}catch(e){toast(e.message);}};input.onchange=()=>{choose(input.files);input.value='';};row.prepend(button,input);const box=document.createElement('div');box.id='attachmentSelection';box.setAttribute('aria-live','polite');row.before(box);const progress=document.createElement('div');progress.id='attachmentProgress';progress.setAttribute('role','status');row.after(progress);
   const composer=document.getElementById('composer');composer.addEventListener('dragover',e=>{if([...e.dataTransfer.types].includes('Files')){e.preventDefault();}});composer.addEventListener('drop',e=>{if(e.dataTransfer.files.length){e.preventDefault();choose(e.dataTransfer.files);}});document.getElementById('messageInput').addEventListener('paste',e=>{const files=[...e.clipboardData.files];if(files.length){e.preventDefault();choose(files);}});
   setInterval(()=>{if(!context()?.passcode)return;document.querySelectorAll('.message-attachments').forEach(n=>{const v=cache.get(n.dataset.messageId);if(!v||v.until<Date.now())enqueue(n.dataset.messageId,n);});},60000);
  },
  hasFiles(){resetContext();return selected.length>0;},
  mount(bubble,id,content){if(!content.includes('[첨부파일 '))return;resetContext();const node=document.createElement('div');node.className='message-attachments';node.dataset.messageId=String(id);node.textContent='첨부파일 불러오는 중…';bubble.append(node);const cached=cache.get(String(id));if(cached&&cached.until>Date.now())setTimeout(()=>paint(node,cached.files),0);else enqueue(String(id),node);},
  async send(payload){
   busy=true;renderSelected();document.getElementById('attachBtn').disabled=true;const progress=document.getElementById('attachmentProgress');
   try{for(let i=0;i<selected.length;i++){const item=selected[i];progress.textContent='첨부파일 업로드 중 '+(i+1)+' / '+selected.length;
    if(!item.id){const r=await request('init',{name:item.file.name,mime:item.mime,size:item.file.size});item.id=r.id;item.uploadUrl=r.upload_url;}
    if(!item.uploaded){const res=await fetch(item.uploadUrl,{method:'PUT',headers:{'Content-Type':item.mime,'x-upsert':'false'},body:item.file,signal:AbortSignal.timeout(180000)});if(!res.ok&&res.status!==409)throw new Error('파일 업로드가 중단됐어요. 다시 전송해 주세요.');await request('finalize',{id:item.id});item.uploaded=true;}
   }
   sendingId=sendingId||crypto.randomUUID();const {message}=await request('send',{sender:payload.sender,content:payload.content,status:payload.status,client_id:sendingId,ids:selected.map(i=>i.id)});selected=[];sendingId=null;renderSelected();return message;
   }finally{busy=false;document.getElementById('attachBtn').disabled=false;progress.textContent='';renderSelected();}
  },
 };
})();
