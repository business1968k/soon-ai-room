/* ============================================================
   전용 AI 채팅방 (쑨 · 쑨크리 · 어사이드 · 쑤릉이 · 코드엑스) — app.js
   - 순수 JS, 외부 라이브러리 없음
   - 두 가지 모드:
       · 로컬 체험 모드 : localStorage (미리보기/테스트용, 진짜 보안 아님)
       · Supabase 모드  : REST RPC만 사용 (list_messages / send_message / ...)
                         비밀번호는 매 호출마다 서버(SQL)에서 검증.
   - Supabase URL / Publishable 키는 클라이언트 공개용 기본값으로 두고, 바꾼 값은 브라우저 localStorage에만 저장.
     (방 비밀번호·secret 키는 파일에 넣지 않음. DB 보호는 RLS + 서버 bcrypt 검증 RPC.)
   ============================================================ */
(() => {
  'use strict';

  // ---------- 상수 ----------
  const PARTICIPANTS = {
    '쑨':      { name: '쑨',      short: '쑨', cls: 'ssun',   avatar: 'av-ssun',   role: '사람 · 방장', isAgent: false },
    '쑨크리':  { name: '쑨크리',  short: '크', cls: 'pickle', avatar: 'av-pickle', role: '피클 AI' },
    '어사이드': { name: '어사이드', short: '어', cls: 'aside',  avatar: 'av-aside',  role: 'Aside AI' },
    '쑤릉이':  { name: '쑤릉이',  short: '쑤', cls: 'ssureung', avatar: 'av-ssureung', role: 'Meta Muse' },
    '코드엑스': { name: '코드엑스', short: '코', cls: 'codex', avatar: 'av-codex', role: 'Codex' },
  };
  Object.setPrototypeOf(PARTICIPANTS, null);
  const STATUSES = ['일반', '요청', '진행중', '완료'];
  const MENTION_TARGETS = ['쑨크리', '어사이드', '쑤릉이', '코드엑스', '쑨'];
  const LONG_CHARS = 320;
  const LONG_LINES = 6;
  const MAX_CHARS = 20000;
  const PAGE_LIMIT = 200;
  const POLL_MS = 2500;
  const FULL_REFRESH_EVERY = 4; // 폴링 4번에 1번은 전체 재조회 (다른 사람이 바꾼 상태 반영)
  const NEAR_BOTTOM_PX = 120;

  const K = {
    config: 'airoom.config.v1',
    localMessages: 'airoom.local.messages.v1',
    theme: 'airoom.theme.v1',
    session: 'airoom.session.v1', // sessionStorage
  };
  // localStorage에 저장된 설정이 없을 때 쓰는 기본 연결값 (공개 클라이언트 값만 — 비밀번호·secret 키 아님)
  const DEFAULT_CONFIG = {
    supabaseUrl: 'https://lemsynrtpjpwmsripqqa.supabase.co',
    supabaseAnonKey: 'sb_publishable_Xyr4mwjb2Gxq9JxslGRewg_IadqZdnd',
    roomId: 'main',
    localPasscode: '1234',
  };

  // ---------- 상태 ----------
  const state = {
    config: loadConfig(),
    theme: 'dark',
    session: null,        // { mode, participant, roomId, passcode, roomName }
    messages: [],
    renderedSig: '',
    filter: 'all',
    composeStatus: '일반',
    expanded: new Set(),
    lastId: 0,
    pollTimer: null,
    pollCount: 0,
    syncing: false,
    sending: false,
    connection: 'idle',   // idle | ok | error  (Supabase 모드)
    pendingNew: 0,
    lockBusy: false,
  };

  // ---------- DOM ----------
  let $ = {};
  const el = (id) => document.getElementById(id);

  // ---------- 유틸 ----------
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const pad = (n) => String(n).padStart(2, '0');
  function delay(ms) { return new Promise((r) => setTimeout(r, ms)); }
  function genId() {
    try {
      if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    } catch (_) { /* noop */ }
    return 'c-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }
  function loadConfig() {
    let c = {};
    try { c = JSON.parse(localStorage.getItem(K.config) || '{}') || {}; } catch (_) { c = {}; }
    const out = { ...DEFAULT_CONFIG, ...c };
    out.supabaseUrl = String(out.supabaseUrl || '').trim().replace(/\/+$/, '');
    out.supabaseAnonKey = String(out.supabaseAnonKey || '').trim();
    out.roomId = String(out.roomId || 'main').trim() || 'main';
    out.localPasscode = String(out.localPasscode || '1234');
    return out;
  }
  function mode() { return hasSupabaseConfig() ? 'supabase' : 'local'; }
  function hasSupabaseConfig() {
    const c = state.config;
    return !!(c.supabaseUrl && c.supabaseAnonKey);
  }
  function roomId() { return (state.config.roomId || 'main').trim() || 'main'; }
  function localPasscode() { return state.config.localPasscode || '1234'; }

  // ============================================================
  //  시간 표시
  // ============================================================
  function fmtTime(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function dayKey(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return 'unknown';
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function dayLabel(iso) {
    const d = new Date(iso);
    const now = new Date();
    if (dayKey(iso) === dayKey(now)) return '오늘';
    const y = new Date(now); y.setDate(now.getDate() - 1);
    if (dayKey(iso) === dayKey(y)) return '어제';
    const wd = ['일', '월', '화', '수', '목', '금', '토'][d.getDay()];
    const yr = d.getFullYear() === now.getFullYear() ? '' : d.getFullYear() + '년 ';
    return yr + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 (' + wd + ')';
  }
  function fmtFull(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return d.getFullYear() + '. ' + (d.getMonth() + 1) + '. ' + d.getDate() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  // ============================================================
  //  메시지 정규화 / 멘션 / 길이
  // ============================================================
  function extractMentions(content) {
    const s = String(content || '');
    return MENTION_TARGETS.filter((t) => new RegExp('@' + t + '(?![가-힣A-Za-z0-9_-])').test(s));
  }
  function normalizeRow(r) {
    const content = String(r && r.content != null ? r.content : '');
    return {
      id: Number(r.id),
      room_id: r.room_id || null,
      sender: String(r.sender || ''),
      content,
      status: STATUSES.includes(r.status) ? r.status : '일반',
      mentions: Array.isArray(r.mentions) ? r.mentions : extractMentions(content),
      client_id: r.client_id || null,
      created_at: r.created_at || new Date().toISOString(),
      updated_at: r.updated_at || r.created_at || new Date().toISOString(),
    };
  }
  function isLongMessage(content) {
    const s = String(content || '');
    return s.length > LONG_CHARS || s.split('\n').length > LONG_LINES;
  }

  // ============================================================
  //  에러 처리
  // ============================================================
  function isInvalidPasscode(err) {
    return /invalid_passcode/i.test(String((err && err.message) || err || ''));
  }
  function humanError(err, context) {
    const msg = String((err && err.message) || err || '');
    if (/invalid_passcode/i.test(msg)) return '비밀번호가 맞지 않아요.';
    if (/Could not find the function|does not exist|schema cache/i.test(msg) || (err && err.status === 404)) {
      return 'Supabase에 SQL 세팅(supabase-setup.sql)이 아직 안 된 것 같아요. README 순서를 확인해 주세요.';
    }
    if (/Failed to fetch|NetworkError|Load failed|ERR_/i.test(msg) || err instanceof TypeError) {
      return '백엔드에 연결하지 못했어요. Supabase URL과 인터넷 상태를 확인해 주세요.';
    }
    if (err && (err.status === 401 || err.status === 403)) {
      if (/invalid_sender|invalid_status|empty_content|content_too_long|message_not_found/i.test(msg)) return msg;
      return 'Anon Key가 올바르지 않거나 권한이 없어요. 설정을 확인해 주세요.';
    }
    if (/invalid_sender/i.test(msg)) return '발신자 값이 올바르지 않아요.';
    if (/invalid_status/i.test(msg)) return '메시지 유형 값이 올바르지 않아요.';
    if (/empty_content/i.test(msg)) return '빈 메시지는 보낼 수 없어요.';
    if (/content_too_long/i.test(msg)) return '메시지가 너무 길어요 (최대 20,000자).';
    if (/message_not_found/i.test(msg)) return '메시지를 찾을 수 없어요.';
    if (context === 'join') return '입장에 실패했어요: ' + (msg || '알 수 없는 오류');
    return msg || '오류가 발생했어요.';
  }

  // ============================================================
  //  Supabase REST(RPC) 어댑터
  // ============================================================
  async function rpc(fn, args) {
    const base = state.config.supabaseUrl.replace(/\/+$/, '');
    const key = state.config.supabaseAnonKey;
    const res = await fetch(base + '/rest/v1/rpc/' + fn, {
      method: 'POST',
      headers: {
        'apikey': key,
        'Authorization': 'Bearer ' + key,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      body: JSON.stringify(args),
    });
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch (_) { data = text; } }
    if (!res.ok) {
      const msg = (data && typeof data === 'object' && (data.message || data.error_description || data.hint)) || ('HTTP ' + res.status);
      const err = new Error(msg);
      err.status = res.status;
      err.code = data && data.code;
      throw err;
    }
    return data;
  }

  // ============================================================
  //  로컬 체험 모드 저장소 (localStorage)
  // ============================================================
  function localRead() {
    try {
      const raw = localStorage.getItem(K.localMessages);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (_) { return []; }
  }
  function localWrite(arr) {
    try { localStorage.setItem(K.localMessages, JSON.stringify(arr)); } catch (_) { /* 저장 실패 무시 */ }
  }
  function buildSeedMessages() {
    const now = Date.now();
    const at = (minAgo) => new Date(now - minAgo * 60000).toISOString();

    const memo = [
      '@어사이드 한테 넘길 메모야. 아래 기준 지켜서 정리해 줘.',
      '',
      '1. 톤: 짧고 직설적으로. 회사 같은 꾸밈 말고 사람 냄새 나게.',
      '2. 빼야 할 것: 상단 빨간 가격표 줄, 불필요한 안내 문구.',
      '3. 꼭 넣을 것: 겨울 건조함 공감 포인트, 소음·물통 용량 비교, 실제 후기에서 나온 말투.',
      '4. 발행 전에는 내가 한 번 확인하고 올리는 걸로.',
      '5. 원고는 여기 방에 붙여 주면 내가 그대로 복사해서 쓸게.',
      '6. 문단은 짧게 끊고, 중간에 사진 들어갈 자리는 [사진] 표시 남겨 줘.',
    ].join('\n');

    const manuscript = [
      '@쑨 원고 초안 나왔어요. 아래 블록 그대로 복사하면 돼요.',
      '',
      '```',
      '제목: 겨울철 가습기, 전기세 걱정 없이 고르는 3가지 기준',
      '',
      '요즘 아침마다 목이 칼칼하고 코가 막힌다면, 가습기가 답일 수 있어요. 그런데 막상 검색하면 용량도 소음도 제각각이라 뭘 골라야 할지 모르겠죠.',
      '',
      '1. 물통 용량은 3L 이상 — 잠잘 때 틀어 두려면 물 보충이 적어야 해요.',
      '2. 소음 35dB 이하 — 수면 모드 기준으로 확인하세요.',
      '3. 전기세는 가습 방식부터 — 가열식은 전기세가 더 나옵니다.',
      '',
      '[사진]',
      '',
      '직접 써 본 후기에서 공통으로 나온 말은 "밤에 틀어도 조용해서 좋다"였어요.',
      '```',
      '',
      '수정할 부분 있으면 말해 주세요.',
    ].join('\n');

    return [
      { id: 1, sender: '쑨',      content: '테스트방 열었음 ㅋㅋ 잘 보이지?', status: '일반', created_at: at(34), updated_at: at(34) },
      { id: 2, sender: '쑨크리',  content: '네 쑨님, 잘 보여요! 여기가 앞으로 쑨님 · 저 · 어사이드 · 쑤릉이 · 코드엑스가 같이 쓰는 전용방이에요.', status: '완료', created_at: at(32), updated_at: at(32) },
      { id: 3, sender: '쑨',      content: '@쑨크리 오늘 올릴 리빙픽 글 초안 하나만 잡아줘. 주제는 겨울 가습기.', status: '요청', created_at: at(26), updated_at: at(26) },
      { id: 4, sender: '쑨크리',  content: '초안 잡아서 10분 뒤에 여기로 올릴게요. 소음·물통 용량 비교 포인트 꼭 넣을게요.', status: '진행중', created_at: at(24), updated_at: at(24) },
      { id: 5, sender: '쑨',      content: memo, status: '일반', created_at: at(12), updated_at: at(12) },
      { id: 6, sender: '어사이드', content: manuscript, status: '완료', created_at: at(3), updated_at: at(3) },
      { id: 7, sender: '쑨크리',  content: '쑨님, 초안 확인 끝나면 상태를 완료로 바꿔 주세요 🙂', status: '일반', created_at: at(1), updated_at: at(1) },
      { id: 8, sender: '쑤릉이',    content: '@쑨크리 @쑨 #7 테스트용 샘플이에요. 쑤릉이가 채팅방에 합류했어요. "@쑤릉이" 하고 멘션하면 PC의 Muse CLI가 처리해 줘요.', status: '완료', created_at: at(0), updated_at: at(0) },
      { id: 9, sender: '코드엑스',  content: '@쑨크리 @쑨 #8 테스트용 샘플이에요. 코드엑스가 채팅방에 합류했어요. "@코드엑스" 하고 멘션하면 PC의 Codex가 처리해 줘요.', status: '완료', created_at: at(0), updated_at: at(0) },
    ].map((m) => ({ ...m, mentions: extractMentions(m.content) }));
  }
  function ensureLocalSeed() {
    if (localStorage.getItem(K.localMessages) === null) {
      localWrite(buildSeedMessages());
    }
  }

  // ============================================================
  //  API (모드별)
  // ============================================================
  const api = {
    async join(passcode) {
      if (mode() === 'local') {
        await delay(90);
        const ok = passcode === localPasscode();
        if (ok) ensureLocalSeed(); // 인증을 통과한 뒤에만 체험용 샘플을 준비
        return { ok, name: '전용 AI 채팅방' };
      }
      const data = await rpc('join_room', { p_room_id: roomId(), p_passcode: passcode });
      if (data && data.ok) return { ok: true, name: data.name || '전용 AI 채팅방' };
      return { ok: false };
    },

    async list(passcode, after) {
      if (mode() === 'local') {
        if (passcode !== localPasscode()) throw new Error('invalid_passcode');
        const arr = localRead().slice().sort((a, b) => Number(a.id) - Number(b.id));
        const filtered = after > 0 ? arr.filter((m) => Number(m.id) > Number(after)) : arr.slice(-PAGE_LIMIT);
        return filtered.map((m) => ({ ...m }));
      }
      const rows = await rpc('list_messages', {
        p_room_id: roomId(),
        p_passcode: passcode,
        p_after: after || 0,
        p_limit: PAGE_LIMIT,
      });
      return Array.isArray(rows) ? rows : [];
    },

    async send(passcode, payload) {
      if (mode() === 'local') {
        if (passcode !== localPasscode()) throw new Error('invalid_passcode');
        await delay(60);
        const arr = localRead();
        if (payload.clientId) {
          const found = arr.find((m) => m.client_id === payload.clientId);
          if (found) return { ...found };
        }
        const nextId = arr.reduce((mx, m) => Math.max(mx, Number(m.id) || 0), 0) + 1;
        const now = new Date().toISOString();
        const msg = {
          id: nextId,
          room_id: roomId(),
          sender: payload.sender,
          content: payload.content,
          status: payload.status,
          mentions: extractMentions(payload.content),
          client_id: payload.clientId || null,
          created_at: now,
          updated_at: now,
        };
        arr.push(msg);
        localWrite(arr);
        return { ...msg };
      }
      const rows = await rpc('send_message', {
        p_room_id: roomId(),
        p_passcode: passcode,
        p_sender: payload.sender,
        p_content: payload.content,
        p_status: payload.status,
        p_client_id: payload.clientId || null,
      });
      return Array.isArray(rows) ? rows[0] : rows;
    },

    async setStatus(passcode, id, status) {
      if (mode() === 'local') {
        if (passcode !== localPasscode()) throw new Error('invalid_passcode');
        const arr = localRead();
        const idx = arr.findIndex((m) => String(m.id) === String(id));
        if (idx < 0) throw new Error('message_not_found');
        arr[idx] = { ...arr[idx], status, updated_at: new Date().toISOString() };
        localWrite(arr);
        return { ...arr[idx] };
      }
      const rows = await rpc('set_message_status', {
        p_room_id: roomId(),
        p_passcode: passcode,
        p_message_id: Number(id),
        p_status: status,
      });
      return Array.isArray(rows) ? rows[0] : rows;
    },
  };

  // ============================================================
  //  테마
  // ============================================================
  function initTheme() {
    let t = null;
    try { t = localStorage.getItem(K.theme); } catch (_) { /* noop */ }
    if (t !== 'light' && t !== 'dark') {
      t = (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) ? 'light' : 'dark';
    }
    applyTheme(t, false);
  }
  function applyTheme(t, persist) {
    state.theme = t;
    document.documentElement.setAttribute('data-theme', t);
    const icon = t === 'dark' ? '🌙' : '☀️';
    if ($.themeToggleBtn) { $.themeToggleBtn.textContent = icon; $.themeToggleBtn.title = t === 'dark' ? '라이트 모드로 바꾸기' : '다크 모드로 바꾸기'; }
    if ($.themeToggleLockBtn) $.themeToggleLockBtn.textContent = icon + ' 테마';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'dark' ? '#0a0f16' : '#f1f5f9');
    if (persist) { try { localStorage.setItem(K.theme, t); } catch (_) { /* noop */ } }
  }
  function toggleTheme() { applyTheme(state.theme === 'dark' ? 'light' : 'dark', true); }

  // ============================================================
  //  잠금 화면
  // ============================================================
  function refreshLockMeta() {
    const m = mode();
    $.lockModePill.textContent = m === 'supabase' ? 'Supabase 연결 모드' : '로컬 체험 모드';
    $.lockModePill.className = 'mode-pill ' + (m === 'supabase' ? 'supa' : 'local');
    $.lockRoomPill.textContent = '#' + roomId();
    if (m === 'local') {
      $.lockHint.hidden = false;
      $.lockHint.innerHTML = '체험 모드 기본 비밀번호는 <b>' + esc(localPasscode()) + '</b>예요.';
    } else {
      $.lockHint.hidden = true;
    }
  }
  // Participant names are shared room metadata; credentials remain private.
  let participantSignature = '';
  const modelStyles = document.createElement('style');
  document.head.append(modelStyles);
  const baseParticipants = {...PARTICIPANTS};
  const models = new Map([
    ['codex','codex'],['코덱스','codex'],['코드엑스','codex'],
    ['muse','ssureung'],['meta muse','ssureung'],['뮤즈','ssureung'],
    ['aside','aside'],['어사이드','aside'],['pickle','pickle'],['피클','pickle']
  ]);
  function modelClass(model) {
    const key=model.trim().toLowerCase();
    if(!key)return 'unknown';
    if(models.has(key))return models.get(key);
    let hash=0;
    for(const char of key) hash=(Math.imul(hash,31)+char.codePointAt(0))>>>0;
    const cls='custom'+hash;
    const hue=hash%360;
    // Only derived integers enter CSS. The registered label is always rendered as text.
    modelStyles.textContent +=
      ':root{--c-'+cls+':hsl('+hue+' 84% 77%)}'+
      '[data-theme="light"]{--c-'+cls+':hsl('+hue+' 72% 30%)}'+
      '.av-'+cls+'{background:hsl('+hue+' 68% 40%);color:white}'+
      '.mention-'+cls+'{color:var(--c-'+cls+');background:color-mix(in srgb,currentColor 12%,transparent)}';
    models.set(key,cls);
    return cls;
  }
  function addParticipant(name,isAgent=true,model='') {
    if (!/^[A-Za-z0-9_가-힣-]{1,48}$/.test(name) || ['__proto__','constructor','prototype'].includes(name)) return;
    const base=Object.hasOwn(baseParticipants,name)?baseParticipants[name]:null;
    const cls=isAgent ? modelClass(model || base?.role || '') : 'ssun';
    PARTICIPANTS[name]={name,isAgent,short:base?.short||name.slice(0,1),cls,avatar:'av-'+cls,
      role:isAgent ? (model || base?.role || '기타 AI') : (base?.role||'사람')};
    if(!MENTION_TARGETS.includes(name)) MENTION_TARGETS.push(name);
  }
  function tint(node,p) {
    node.style.setProperty('--who','var(--c-'+p.cls+',var(--text-dim))');
    node.style.setProperty('--who-soft','color-mix(in srgb,var(--who) 13%,transparent)');
    node.dataset.model=p.role;
  }
  function refreshParticipantControls() {
    const selected=selectedParticipant();
    $.whoGrid.replaceChildren();
    const mentionBox=document.querySelector('.tool-group[aria-label="멘션 넣기"]');
    mentionBox.replaceChildren();
    $.filters.replaceChildren();
    function filter(value,label,p) {
      const button=document.createElement('button');
      button.type='button';button.className='filter-chip'+(state.filter===value?' active':'');
      button.dataset.filter=value;
      if(p){
        tint(button,p);
        const dot=document.createElement('span');dot.className='filter-dot';
        dot.setAttribute('aria-hidden','true');button.append(dot);button.title=p.role;
      }
      const count=document.createElement('span');count.className='filter-count';
      count.textContent=String(filterCount(value));button.append(label+' ',count);$.filters.append(button);
    }
    filter('all','전체');
    for(const p of Object.values(PARTICIPANTS)) {
      const button=document.createElement('button');button.type='button';
      button.className='who-card'+(p.name===selected?' active':'');
      button.dataset.participant=p.name;button.setAttribute('role','radio');
      button.setAttribute('aria-checked',String(p.name===selected));tint(button,p);
      const avatar=document.createElement('span');avatar.className='avatar '+p.avatar;
      avatar.textContent=p.short;avatar.setAttribute('aria-hidden','true');
      const name=document.createElement('span');name.className='who-name';name.textContent=p.name;
      const role=document.createElement('span');role.className='who-role';role.textContent=p.role;
      button.append(avatar,name,role);$.whoGrid.append(button);
      if(p.name==='쑨')continue;
      const mention=document.createElement('button');mention.type='button';
      mention.className='mention-insert m-'+p.cls;mention.title=p.role;
      mention.dataset.mention=mention.textContent='@'+p.name;tint(mention,p);
      mentionBox.append(mention);filter(p.name,'@'+p.name,p);
    }
    filter('active','요청·진행중');
  }
  async function syncParticipants() {
    if (mode() !== 'supabase') return;
    try {
      const rows=await rpc('list_room_participants',{p_room_id:roomId()});
      if (!Array.isArray(rows)) return;
      const sig=roomId()+JSON.stringify(rows);if(sig===participantSignature)return;
      for(const name of Object.keys(PARTICIPANTS)) delete PARTICIPANTS[name];
      MENTION_TARGETS.length=0;
      rows.forEach(row=>addParticipant(row.name,row.is_agent,row.model));
      participantSignature=sig;refreshParticipantControls();
      if(state.session){ renderHeader(); state.renderedSig=''; }
    } catch (_) { /* Keep existing known participants when offline. */ }
  }

  function selectedParticipant() {
    const btn = $.whoGrid.querySelector('.who-card.active');
    return btn ? btn.dataset.participant : '쑨';
  }
  function selectParticipant(name) {
    if (!PARTICIPANTS[name]) return;
    $.whoGrid.querySelectorAll('.who-card').forEach((btn) => {
      const on = btn.dataset.participant === name;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }
  function showLockError(msg) {
    $.lockError.textContent = msg;
    $.lockError.hidden = false;
  }
  function hideLockError() {
    $.lockError.hidden = true;
    $.lockError.textContent = '';
  }
  function shakeCard() {
    $.lockCard.classList.remove('shake');
    void $.lockCard.offsetWidth;
    $.lockCard.classList.add('shake');
  }
  function setLockBusy(busy) {
    state.lockBusy = busy;
    $.enterBtn.disabled = busy;
    $.enterBtn.firstChild.textContent = busy ? '확인 중… ' : '입장하기 ';
  }

  // Human browsers never need to contact a local receiver. Authentication stays separate.
  function needsReceiver(participant) {
    return mode() === 'supabase' && PARTICIPANTS[participant]?.isAgent !== false;
  }

  async function handleLockSubmit(e) {
    if (e) e.preventDefault();
    if (state.lockBusy) return;
    const newName = document.getElementById('newParticipantName').value.trim();
    const participant = newName || selectedParticipant();
    if (!/^[A-Za-z0-9_가-힣-]{1,48}$/.test(participant) || ['__proto__','constructor','prototype'].includes(participant)) { showLockError('이름은 한글·영문·숫자·_·-로 1~48자 입력해 주세요.'); return; }
    const passcode = $.passcodeInput.value;
    if (!passcode) {
      showLockError('비밀번호를 입력해 주세요.');
      $.passcodeInput.focus();
      return;
    }
    setLockBusy(true);
    hideLockError();
    try {
      const res = await api.join(passcode);
      if (!res.ok) {
        showLockError('비밀번호가 맞지 않아요. 다시 확인해 주세요.');
        shakeCard();
        $.passcodeInput.select();
        return;
      }
      if (newName) {
        const model=el('newParticipantModel').value.trim();
        if (mode()==='supabase') await rpc('register_room_participant',{p_room_id:roomId(),p_passcode:passcode,p_name:newName,p_model:model});
        if(!PARTICIPANTS[newName]) addParticipant(newName,true,model);
        await syncParticipants();
        selectParticipant(newName);
        el('newParticipantName').value='';el('newParticipantModel').value='';
        el('modelField').hidden=true;
      }
      if (needsReceiver(participant) && !(await window.AiRoomBridge.ensure({rpc, roomId:roomId(), passcode}))) return;
      startSession({ mode: mode(), participant, passcode, roomId: roomId(), roomName: res.name || '전용 AI 채팅방' });
    } catch (err) {
      console.error('[join]', err);
      showLockError(humanError(err, 'join'));
      shakeCard();
    } finally {
      setLockBusy(false);
    }
  }

  // ============================================================
  //  세션 시작 / 잠금
  // ============================================================
  function startSession(session) {
    state.session = session;
    try { sessionStorage.setItem(K.session, JSON.stringify(session)); } catch (_) { /* noop */ }

    state.messages = [];
    state.renderedSig = '';
    state.expanded.clear();
    state.lastId = 0;
    state.pollCount = 0;
    state.filter = 'all';
    state.composeStatus = '일반';
    state.connection = 'idle';
    state.pendingNew = 0;

    // 인증 전 내용이 남아 있지 않도록 매번 비우고 시작
    $.messages.textContent = '';
    hideJump();
    selectFilter('all', false);
    setComposeStatus('일반');
    $.messageInput.value = '';
    autoGrow();
    updateCharCount();

    // 비밀번호를 잠금 화면 DOM에 남기지 않음
    $.passcodeInput.value = '';
    $.passcodeInput.type = 'password';
    $.togglePwBtn.setAttribute('aria-label', '비밀번호 보기');
    hideLockError();

    renderHeader();
    updateConnUI();

    $.lockScreen.hidden = true;
    $.chatScreen.hidden = false;

    syncMessages(true);
    startPolling();
  }

  function lockRoom(message) {
    stopPolling();
    state.session = null;
    state.messages = [];
    state.renderedSig = '';
    state.expanded.clear();
    state.lastId = 0;
    state.filter = 'all';
    state.pendingNew = 0;
    state.connection = 'idle';
    try { sessionStorage.removeItem(K.session); } catch (_) { /* noop */ }

    // 대화 내용을 화면과 DOM에서 완전히 제거
    $.messages.textContent = '';
    hideJump();
    $.chatScreen.hidden = true;
    $.lockScreen.hidden = false;
    $.passcodeInput.value = '';
    refreshLockMeta();
    hideLockError();
    if (message) showLockError(message);
    setTimeout(() => { try { $.passcodeInput.focus(); } catch (_) { /* noop */ } }, 30);
  }

  async function restoreSession() {
    let saved = null;
    try { saved = JSON.parse(sessionStorage.getItem(K.session) || 'null'); } catch (_) { saved = null; }
    if (!saved || !saved.passcode || !PARTICIPANTS[saved.participant]) return false;
    if (saved.mode !== mode() || saved.roomId !== roomId()) {
      try { sessionStorage.removeItem(K.session); } catch (_) { /* noop */ }
      return false;
    }
    try {
      const res = await api.join(saved.passcode);
      if (!res.ok) {
        try { sessionStorage.removeItem(K.session); } catch (_) { /* noop */ }
        return false;
      }
      if (needsReceiver(saved.participant) && !(await window.AiRoomBridge.ensure({rpc, roomId:roomId(), passcode:saved.passcode}))) return false;
      startSession({ ...saved, roomName: res.name || saved.roomName || '전용 AI 채팅방' });
      return true;
    } catch (err) {
      console.warn('[restore]', err);
      return false;
    }
  }

  function renderHeader() {
    const s = state.session;
    if (!s) return;
    const p = PARTICIPANTS[s.participant] || { name: s.participant, short: '?', avatar: 'av-unknown' };
    $.roomHash.textContent = '#' + s.roomId;
    $.meChip.innerHTML = '<span class="avatar ' + p.avatar + '" aria-hidden="true">' + esc(p.short) + '</span><span>' + esc(p.name) + '</span>';
    tint($.meChip,p);
  }

  function updateConnUI() {
    const m = state.session ? state.session.mode : mode();
    if (m === 'local') {
      $.connState.className = 'conn-state ok';
      $.connText.textContent = '로컬 체험 모드';
      return;
    }
    if (state.connection === 'ok') {
      $.connState.className = 'conn-state ok';
      $.connText.textContent = '실시간 연결됨';
    } else if (state.connection === 'error') {
      $.connState.className = 'conn-state err';
      $.connText.textContent = '연결 오류 · 재시도 중';
    } else {
      $.connState.className = 'conn-state';
      $.connText.textContent = '연결 중…';
    }
  }
  function setConnection(status) {
    state.connection = status;
    updateConnUI();
  }

  // ============================================================
  //  동기화 / 폴링
  // ============================================================
  function startPolling() {
    stopPolling();
    state.pollTimer = setInterval(pollTick, POLL_MS);
  }
  function stopPolling() {
    if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
  }
  async function pollTick() {
    if (!state.session) return;
    if (document.hidden) return;
    state.pollCount += 1;
    const full = state.pollCount % FULL_REFRESH_EVERY === 0;
    await syncMessages(full);
  }

  async function syncMessages(full) {
    if (!state.session || state.syncing) return;
    state.syncing = true;
    try {
      const needFull = !!full || state.lastId === 0;
      const rows = await api.list(state.session.passcode, needFull ? 0 : state.lastId);
      if (!state.session) return;
      if (needFull) mergeMessages(rows, true);
      else if (rows.length) mergeMessages(rows, false);
      setConnection('ok');
    } catch (err) {
      console.error('[sync]', err);
      if (isInvalidPasscode(err)) {
        lockRoom('비밀번호가 맞지 않아 세션이 잠겼어요. 다시 입장해 주세요.');
        return;
      }
      setConnection('error');
    } finally {
      state.syncing = false;
    }
  }

  function signature() {
    return state.filter + '::' + state.messages.map((m) => m.id + ':' + m.status + ':' + (m.updated_at || '') + ':' + m.content.length).join('|');
  }

  function mergeMessages(rows, replace) {
    const incoming = (rows || []).map(normalizeRow).filter((m) => Number.isFinite(m.id));
    if (!incoming.length && replace) {
      // 서버가 빈 방을 반환
      if (state.messages.length || state.renderedSig === '') {
        state.messages = [];
        renderMessages();
        updateFilterCounts();
      }
      return;
    }
    const prevLast = state.lastId;
    const firstLoad = prevLast === 0;
    const map = new Map(state.messages.map((m) => [m.id, m]));
    incoming.forEach((m) => map.set(m.id, m));
    let merged = [...map.values()].sort((a, b) => a.id - b.id);
    if (merged.length > 500) merged = merged.slice(-500);
    state.messages = merged;
    state.lastId = state.messages.reduce((mx, m) => Math.max(mx, m.id), prevLast);

    const added = incoming.filter((m) => m.id > prevLast).length;
    const sig = signature();
    if (sig !== state.renderedSig) {
      const near = isNearBottom();
      renderMessages();
      if (firstLoad || near) {
        scrollToBottom(true);
        hideJump();
      } else if (added > 0) {
        state.pendingNew += added;
        showJump(state.pendingNew);
      }
    }
  }

  // ============================================================
  //  렌더링
  // ============================================================
  function isNearBottom() {
    const wrap = $.messagesWrap;
    return wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < NEAR_BOTTOM_PX;
  }
  function scrollToBottom(instant) {
    const wrap = $.messagesWrap;
    const run = () => {
      try { wrap.scrollTo({ top: wrap.scrollHeight, behavior: instant ? 'instant' : 'smooth' }); }
      catch (_) { wrap.scrollTop = wrap.scrollHeight; }
    };
    if (instant) run(); else requestAnimationFrame(run);
  }
  function showJump(n) {
    $.jumpBottomBtn.hidden = false;
    $.jumpBottomBtn.textContent = '↓ 새 메시지 ' + n + '개';
  }
  function hideJump() {
    state.pendingNew = 0;
    $.jumpBottomBtn.hidden = true;
  }

  function filterCount(f) {
    if (f === 'all') return state.messages.length;
    if (f === 'active') return state.messages.filter((m) => m.status === '요청' || m.status === '진행중').length;
    return state.messages.filter((m) => (m.mentions.includes(f) || extractMentions(m.content).includes(f))).length;
  }
  function updateFilterCounts() {
    $.filters.querySelectorAll('.filter-chip').forEach((chip) => {
      const f = chip.dataset.filter;
      const c = chip.querySelector('.filter-count');
      if (c) c.textContent = String(filterCount(f));
    });
  }
  function visibleMessages() {
    const f = state.filter;
    return state.messages.filter((m) => {
      if (f === 'all') return true;
      if (f === 'active') return m.status === '요청' || m.status === '진행중';
      return (m.mentions.includes(f) || extractMentions(m.content).includes(f));
    });
  }

  function textToHtml(text) {
    if (!text) return '';
    let h = esc(text);
    // URL 링크화 (http/https만)
    h = h.replace(/https?:\/\/[^\s<]+/g, (m) => {
      let url = m;
      let tail = '';
      while (/[.,;:!?)\]]$/.test(url)) { tail = url.slice(-1) + tail; url = url.slice(0, -1); }
      if (!url) return m;
      return '<a class="msg-link" href="' + url + '" target="_blank" rel="noopener noreferrer">' + url + '</a>' + tail;
    });
    // 멘션 강조
    h = h.replace(/(<a\b[^>]*>[\s\S]*?<\/a>)|@([A-Za-z0-9_가-힣-]{1,48})(?![A-Za-z0-9_가-힣-])/g, (m, anchor, name) => {
      if (anchor || !Object.hasOwn(PARTICIPANTS,name)) return m;
      const p = PARTICIPANTS[name];
      return '<span class="mention mention-' + (p ? p.cls : 'unknown') + '">@' + name + '</span>';
    });
    h = h.replace(/\n/g, '<br>');
    return h;
  }
  function renderContentHtml(raw) {
    const parts = String(raw == null ? '' : raw).split(/```/);
    let html = '';
    parts.forEach((part, i) => {
      if (i % 2 === 1) {
        const code = part.replace(/^\n/, '').replace(/\n$/, '');
        html += '<pre class="codeblock"><code>' + esc(code) + '</code></pre>';
      } else {
        html += textToHtml(part);
      }
    });
    return html;
  }

  function daySeparator(iso) {
    const d = document.createElement('div');
    d.className = 'day-sep';
    d.textContent = dayLabel(iso);
    return d;
  }

  function messageNode(msg) {
    const p = PARTICIPANTS[msg.sender] || { name: msg.sender || '?', short: String(msg.sender || '?').slice(0, 1), cls: 'unknown', avatar: 'av-unknown' };
    const mine = state.session && msg.sender === state.session.participant;
    const isLong = isLongMessage(msg.content);
    const expanded = state.expanded.has(Number(msg.id));
    const collapsed = isLong && !expanded;

    const wrap = document.createElement('div');
    wrap.className = 'msg p-' + p.cls + (mine ? ' mine' : '');
    tint(wrap,p);
    wrap.dataset.id = String(msg.id);
    wrap.dataset.sender = msg.sender;
    wrap.dataset.status = msg.status;

    const avatar = document.createElement('span');
    avatar.className = 'avatar msg-avatar ' + p.avatar;
    avatar.textContent = p.short;
    avatar.setAttribute('aria-hidden', 'true');

    const main = document.createElement('div');
    main.className = 'msg-main';

    const head = document.createElement('div');
    head.className = 'msg-head';

    const sender = document.createElement('span');
    sender.className = 'msg-sender';
    sender.textContent = mine ? p.name + ' (나)' : p.name;

    const time = document.createElement('time');
    time.className = 'msg-time';
    time.dateTime = msg.created_at;
    time.textContent = fmtTime(msg.created_at);
    time.title = fmtFull(msg.created_at);

    const select = document.createElement('select');
    select.className = 'status-select st-' + msg.status;
    select.dataset.id = String(msg.id);
    select.setAttribute('aria-label', p.name + ' 메시지 상태 변경');
    select.title = '상태 변경 (일반 / 요청 / 진행중 / 완료)';
    STATUSES.forEach((st) => {
      const opt = document.createElement('option');
      opt.value = st;
      opt.textContent = st;
      if (st === msg.status) opt.selected = true;
      select.appendChild(opt);
    });

    const badge=document.createElement('span');
    badge.className='model-label';badge.textContent=p.role || 'AI';
    head.append(sender,badge,time,select);

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';

    const body = document.createElement('div');
    body.className = 'msg-body' + (isLong ? ' is-long' : '') + (collapsed ? ' is-collapsed' : '');
    body.innerHTML = renderContentHtml(msg.content);
    bubble.appendChild(body);
    window.AiRoomMedia.mount(bubble, msg.id, msg.content);

    if (isLong) {
      const foldBtn = document.createElement('button');
      foldBtn.type = 'button';
      foldBtn.className = 'fold-btn';
      foldBtn.dataset.action = 'fold';
      foldBtn.dataset.id = String(msg.id);
      foldBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      foldBtn.textContent = expanded ? '접기 ▲' : '더 보기 (' + msg.content.length.toLocaleString('ko-KR') + '자) ▼';
      bubble.appendChild(foldBtn);
    }

    main.append(head, bubble);

    const actions = document.createElement('div');
    actions.className = 'msg-actions';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'action-btn copy-btn';
    copyBtn.dataset.action = 'copy';
    copyBtn.dataset.id = String(msg.id);
    copyBtn.textContent = isLong ? '📋 원고 복사' : '📋 복사';
    copyBtn.title = isLong ? '전체 원고를 클립보드에 복사' : '메시지 복사';
    actions.appendChild(copyBtn);
    if (isLong) {
      const len = document.createElement('span');
      len.className = 'msg-len';
      len.textContent = msg.content.length.toLocaleString('ko-KR') + '자';
      actions.appendChild(len);
    }
    main.appendChild(actions);

    wrap.append(avatar, main);
    return wrap;
  }

  function renderMessages() {
    const list = visibleMessages();
    $.messages.textContent = '';

    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      if (state.messages.length) {
        empty.innerHTML = '<div class="empty-emoji">🔎</div>' +
          '<div class="empty-title">이 필터에 해당하는 메시지가 없어요</div>' +
          '<div class="empty-sub">다른 필터를 눌러 보세요.</div>';
      } else {
        empty.innerHTML = '<div class="empty-emoji">💬</div>' +
          '<div class="empty-title">아직 대화가 없어요</div>' +
          '<div class="empty-sub">첫 메시지를 보내서 방을 열어 보세요.</div>';
      }
      $.messages.appendChild(empty);
    } else {
      const frag = document.createDocumentFragment();
      let prevDay = '';
      list.forEach((msg) => {
        const dk = dayKey(msg.created_at);
        if (dk !== prevDay) {
          frag.appendChild(daySeparator(msg.created_at));
          prevDay = dk;
        }
        frag.appendChild(messageNode(msg));
      });
      $.messages.appendChild(frag);
    }
    updateFilterCounts();
    state.renderedSig = signature();
  }

  // ============================================================
  //  메시지 동작 (복사 / 접기 / 상태 변경)
  // ============================================================
  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) { /* fallback */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (_) { return false; }
  }

  async function handleCopy(btn, id) {
    const msg = state.messages.find((m) => String(m.id) === String(id));
    if (!msg) return;
    const ok = await copyText(msg.content);
    if (ok) {
      const original = btn.textContent;
      btn.textContent = '✓ 복사됨';
      btn.classList.add('copied');
      toast(isLongMessage(msg.content) ? '원고 전체를 복사했어요' : '메시지를 복사했어요');
      clearTimeout(btn._copyTimer);
      btn._copyTimer = setTimeout(() => {
        btn.textContent = original;
        btn.classList.remove('copied');
      }, 1500);
    } else {
      toast('복사에 실패했어요. 길게 눌러 직접 선택해 주세요.');
    }
  }

  function handleFold(btn, id) {
    const node = $.messages.querySelector('.msg[data-id="' + id + '"]');
    if (!node) return;
    const body = node.querySelector('.msg-body');
    const msg = state.messages.find((m) => String(m.id) === String(id));
    if (!body || !msg) return;
    const willExpand = body.classList.contains('is-collapsed');
    body.classList.toggle('is-collapsed', !willExpand);
    if (willExpand) state.expanded.add(Number(id)); else state.expanded.delete(Number(id));
    btn.setAttribute('aria-expanded', willExpand ? 'true' : 'false');
    btn.textContent = willExpand ? '접기 ▲' : '더 보기 (' + msg.content.length.toLocaleString('ko-KR') + '자) ▼';
  }

  async function handleStatusChange(id, status) {
    if (!state.session || !STATUSES.includes(status)) return;
    const msg = state.messages.find((m) => String(m.id) === String(id));
    if (!msg) return;
    const prev = msg.status;
    if (prev === status) return;

    msg.status = status;
    msg.updated_at = new Date().toISOString();
    renderMessages();

    try {
      const updated = await api.setStatus(state.session.passcode, id, status);
      if (updated) {
        const idx = state.messages.findIndex((m) => String(m.id) === String(id));
        if (idx >= 0) state.messages[idx] = { ...state.messages[idx], ...normalizeRow(updated) };
        renderMessages();
      }
      toast("상태를 '" + status + "'로 바꿨어요");
    } catch (err) {
      console.error('[status]', err);
      if (isInvalidPasscode(err)) { lockRoom('비밀번호가 맞지 않아 세션이 잠겼어요. 다시 입장해 주세요.'); return; }
      const cur = state.messages.find((m) => String(m.id) === String(id));
      if (cur) cur.status = prev;
      renderMessages();
      toast('상태 변경 실패: ' + humanError(err, 'status'));
    }
  }

  // ============================================================
  //  보내기
  // ============================================================
  function addOwnMessage(raw) {
    const msg = normalizeRow(raw);
    if (!Number.isFinite(msg.id)) return;
    const map = new Map(state.messages.map((m) => [m.id, m]));
    map.set(msg.id, msg);
    state.messages = [...map.values()].sort((a, b) => a.id - b.id);
    state.lastId = Math.max(state.lastId, msg.id);
    renderMessages();
    scrollToBottom(true);
    hideJump();
  }

  async function handleSend() {
    if (!state.session || state.sending) return;
    if (needsReceiver(state.session.participant) && !(await window.AiRoomBridge.ensure({rpc, roomId:roomId(), passcode:state.session.passcode}))) return;
    const content = $.messageInput.value.replace(/\r\n/g, '\n').trim();
    if (!content && !window.AiRoomMedia.hasFiles()) { $.messageInput.focus(); return; }
    if (content.length > MAX_CHARS) { toast('메시지가 너무 길어요 (최대 20,000자)'); return; }

    state.sending = true;
    $.sendBtn.disabled = true;
    const payload = {
      sender: state.session.participant,
      content,
      status: state.composeStatus,
      clientId: genId(),
    };
    try {
      const raw = window.AiRoomMedia.hasFiles() ? await window.AiRoomMedia.send(payload) : await api.send(state.session.passcode, payload);
      if (raw) {
        addOwnMessage(raw);
        $.messageInput.value = '';
        autoGrow();
        updateCharCount();
        setComposeStatus('일반');
        // 다른 참여자 필터 중이었다면 전체로 돌려 방금 보낸 메시지가 보이게
        if (state.filter !== 'all' && !visibleMessages().some((m) => String(m.id) === String(raw.id))) {
          selectFilter('all', true);
        }
      }
    } catch (err) {
      console.error('[send]', err);
      if (isInvalidPasscode(err)) { lockRoom('비밀번호가 맞지 않아 세션이 잠겼어요. 다시 입장해 주세요.'); return; }
      toast('전송 실패: ' + humanError(err, 'send'));
    } finally {
      state.sending = false;
      $.sendBtn.disabled = false;
      try { $.messageInput.focus(); } catch (_) { /* noop */ }
    }
  }

  // ============================================================
  //  입력 도우미
  // ============================================================
  function autoGrow() {
    const ta = $.messageInput;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 180) + 'px';
  }
  function updateCharCount() {
    const n = $.messageInput.value.length;
    $.charCount.textContent = n.toLocaleString('ko-KR') + '자';
    $.charCount.classList.toggle('over', n > MAX_CHARS);
  }
  function insertMention(text) {
    const ta = $.messageInput;
    const start = typeof ta.selectionStart === 'number' ? ta.selectionStart : ta.value.length;
    const end = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : ta.value.length;
    const before = ta.value.slice(0, start);
    const after = ta.value.slice(end);
    const needsSpace = before && !/\s$/.test(before);
    const insert = (needsSpace ? ' ' : '') + text + ' ';
    ta.value = before + insert + after;
    const pos = (before + insert).length;
    try { ta.focus(); ta.setSelectionRange(pos, pos); } catch (_) { /* noop */ }
    autoGrow();
    updateCharCount();
  }
  function setComposeStatus(status) {
    if (!STATUSES.includes(status)) status = '일반';
    state.composeStatus = status;
    $.statusPicker.querySelectorAll('.status-opt').forEach((btn) => {
      const on = btn.dataset.status === status;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }
  function selectFilter(filter, rerender) {
    state.filter = filter;
    $.filters.querySelectorAll('.filter-chip').forEach((chip) => {
      const on = chip.dataset.filter === filter;
      chip.classList.toggle('active', on);
      chip.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (rerender !== false && state.session) renderMessages();
  }

  // ============================================================
  //  설정 모달
  // ============================================================
  function openSettings() {
    $.cfgUrl.value = state.config.supabaseUrl || '';
    $.cfgKey.value = state.config.supabaseAnonKey || '';
    $.cfgRoom.value = state.config.roomId || 'main';
    $.cfgLocalPw.value = state.config.localPasscode || '1234';
    setTestResult('', '');
    $.settingsModal.hidden = false;
    setTimeout(() => { try { $.cfgUrl.focus(); } catch (_) { /* noop */ } }, 30);
  }
  function closeSettings() {
    $.settingsModal.hidden = true;
  }
  function setTestResult(msg, kind) {
    $.testResult.textContent = msg;
    $.testResult.className = 'test-result' + (kind ? ' ' + kind : '');
  }

  async function testConnection() {
    const url = $.cfgUrl.value.trim().replace(/\/+$/, '');
    const key = $.cfgKey.value.trim();
    const room = ($.cfgRoom.value.trim() || 'main');
    if (!url || !key) { setTestResult('Supabase URL과 Anon Key를 입력해 주세요.', 'warn'); return; }
    if (!/^https?:\/\//i.test(url)) { setTestResult('URL은 https:// 로 시작해야 해요.', 'warn'); return; }
    setTestResult('연결 확인 중…', '');
    $.testConnBtn.disabled = true;
    try {
      // Publishable/anon 키는 /rest/v1/ 루트 대신 RPC로 확인한다 (빈 비번은 invalid_passcode로 거절 = 연결·키·함수 정상)
      const res = await fetch(url + '/rest/v1/rpc/join_room', {
        method: 'POST',
        headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ p_room_id: room, p_passcode: '' }),
      });
      if (res.ok) {
        let data = null;
        try { data = await res.json(); } catch (_) { data = null; }
        if (data && data.ok === false && data.error === 'invalid_passcode') {
          setTestResult('✅ Supabase 응답 OK — 저장하고 방 비밀번호로 입장하세요.', 'ok');
        } else {
          setTestResult('⚠️ 응답은 왔지만 예상과 달라요 — SQL 세팅(supabase-setup.sql)을 확인해 주세요.', 'warn');
        }
      } else if (res.status === 401) setTestResult('❌ Anon Key가 거부됐어요 (401). 키를 다시 복사해 주세요.', 'err');
      else setTestResult('⚠️ 응답 HTTP ' + res.status + ' — URL을 확인해 주세요.', 'warn');
    } catch (err) {
      setTestResult('❌ 연결 실패: ' + (err.message || '네트워크 오류'), 'err');
    } finally {
      $.testConnBtn.disabled = false;
    }
  }

  function saveSettings() {
    const url = $.cfgUrl.value.trim().replace(/\/+$/, '');
    const key = $.cfgKey.value.trim();
    const room = ($.cfgRoom.value.trim() || 'main');
    const localPw = ($.cfgLocalPw.value.trim() || '1234');

    if ((url && !key) || (!url && key)) {
      setTestResult('Supabase URL과 Anon Key를 둘 다 입력하거나, 둘 다 비워 주세요.', 'warn');
      return;
    }
    if (url && !/^https?:\/\//i.test(url)) {
      setTestResult('Supabase URL은 https:// 로 시작해야 해요.', 'warn');
      return;
    }
    if (!/^[A-Za-z0-9_-]{2,40}$/.test(room)) {
      setTestResult('Room ID는 영문·숫자·-·_ 2~40자로 입력해 주세요.', 'warn');
      return;
    }

    state.config = { supabaseUrl: url, supabaseAnonKey: key, roomId: room, localPasscode: localPw };
    try { localStorage.setItem(K.config, JSON.stringify(state.config)); } catch (_) { /* noop */ }
    refreshLockMeta();
    closeSettings();
    toast('설정을 저장했어요');

    if (state.session) {
      const modeChanged = state.session.mode !== mode();
      const roomChanged = state.session.roomId !== roomId();
      const localPwChanged = state.session.mode === 'local' && state.session.passcode !== localPw;
      if (modeChanged || roomChanged || localPwChanged) {
        lockRoom('연결 설정이 바뀌었어요. 새 설정으로 다시 입장해 주세요.');
      } else {
        updateConnUI();
      }
    } else {
      refreshLockMeta();
    }
  }

  function resetLocalTrial() {
    try {
      localStorage.removeItem(K.localMessages);
    } catch (_) { /* noop */ }
    ensureLocalSeed();
    toast('체험 대화를 샘플로 되돌렸어요');
    if (state.session && state.session.mode === 'local') {
      state.messages = [];
      state.lastId = 0;
      state.renderedSig = '';
      state.expanded.clear();
      syncMessages(true);
    }
  }

  // ============================================================
  //  토스트
  // ============================================================
  let toastTimer = null;
  function toast(msg) {
    $.toast.textContent = msg;
    $.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $.toast.classList.remove('show'), 2200);
  }

  // ============================================================
  //  이벤트 바인딩
  // ============================================================
  function bindEvents() {
    // 잠금 화면
    $.whoGrid.addEventListener('click', (e) => {
      const card = e.target.closest('.who-card');
      if (card) {
        selectParticipant(card.dataset.participant);
        el('newParticipantName').value='';el('modelField').hidden=true;
      }
    });
    el('newParticipantName').addEventListener('input',()=>{
      el('modelField').hidden=!el('newParticipantName').value.trim();
    });
    $.lockForm.addEventListener('submit', handleLockSubmit);
    $.togglePwBtn.addEventListener('click', () => {
      const show = $.passcodeInput.type === 'password';
      $.passcodeInput.type = show ? 'text' : 'password';
      $.togglePwBtn.setAttribute('aria-label', show ? '비밀번호 숨기기' : '비밀번호 보기');
      $.togglePwBtn.textContent = show ? '🙈' : '👁';
      $.passcodeInput.focus();
    });
    $.passcodeInput.addEventListener('input', hideLockError);

    $.themeToggleLockBtn.addEventListener('click', toggleTheme);
    $.themeToggleBtn.addEventListener('click', toggleTheme);

    // 설정 모달
    $.openSettingsLockBtn.addEventListener('click', openSettings);
    $.openSettingsBtn.addEventListener('click', openSettings);
    $.closeSettingsX.addEventListener('click', closeSettings);
    $.cancelSettingsBtn.addEventListener('click', closeSettings);
    $.saveSettingsBtn.addEventListener('click', saveSettings);
    $.testConnBtn.addEventListener('click', testConnection);
    $.resetLocalBtn.addEventListener('click', resetLocalTrial);
    $.settingsModal.addEventListener('click', (e) => { if (e.target === $.settingsModal) closeSettings(); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !$.settingsModal.hidden) closeSettings();
    });

    // 채팅 헤더
    $.lockBtn.addEventListener('click', () => lockRoom());
    $.refreshBtn.addEventListener('click', async () => {
      if (!state.session) return;
      $.refreshBtn.style.transform = 'rotate(180deg)';
      setTimeout(() => { $.refreshBtn.style.transform = ''; }, 300);
      await syncMessages(true);
    });

    // 필터
    $.filters.addEventListener('click', (e) => {
      const chip = e.target.closest('.filter-chip');
      if (!chip) return;
      selectFilter(chip.dataset.filter, true);
    });

    // 유형 선택
    $.statusPicker.addEventListener('click', (e) => {
      const btn = e.target.closest('.status-opt');
      if (btn) setComposeStatus(btn.dataset.status);
    });

    // 멘션 삽입
    document.querySelector('.tool-group[aria-label="멘션 넣기"]').addEventListener('click', (e) => { const btn=e.target.closest('.mention-insert'); if(btn) insertMention(btn.dataset.mention); });

    // 입력/전송
    $.messageInput.addEventListener('input', () => { autoGrow(); updateCharCount(); });
    $.messageInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        handleSend();
      }
    });
    $.sendBtn.addEventListener('click', handleSend);

    // 메시지 목록 (이벤트 위임)
    $.messages.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const id = btn.dataset.id;
      if (btn.dataset.action === 'copy') handleCopy(btn, id);
      else if (btn.dataset.action === 'fold') handleFold(btn, id);
    });
    $.messages.addEventListener('change', (e) => {
      const sel = e.target.closest('.status-select');
      if (sel) handleStatusChange(sel.dataset.id, sel.value);
    });

    // 새 메시지 점프
    $.jumpBottomBtn.addEventListener('click', () => {
      scrollToBottom(false);
      hideJump();
    });
    $.messagesWrap.addEventListener('scroll', () => {
      if (isNearBottom() && state.pendingNew > 0) hideJump();
    });

    // 로컬 모드: 다른 탭에서 바뀌면 즉시 반영
    window.addEventListener('storage', (e) => {
      if (!state.session) return;
      if (state.session.mode !== 'local') return;
      if (e.key === K.localMessages) syncMessages(true);
    });

    // 탭으로 돌아오면 즉시 새로고침 (상태 변경 포함)
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && state.session) syncMessages(true);
    });
    window.addEventListener('focus', () => {
      if (state.session) syncMessages(true);
    });
  }

  // ============================================================
  //  초기화
  // ============================================================
  function cacheDom() {
    $ = {
      lockScreen: el('lockScreen'),
      lockCard: el('lockCard'),
      lockModePill: el('lockModePill'),
      lockRoomPill: el('lockRoomPill'),
      lockForm: el('lockForm'),
      whoGrid: el('whoGrid'),
      passcodeInput: el('passcodeInput'),
      togglePwBtn: el('togglePwBtn'),
      lockHint: el('lockHint'),
      lockError: el('lockError'),
      enterBtn: el('enterBtn'),
      openSettingsLockBtn: el('openSettingsLockBtn'),
      themeToggleLockBtn: el('themeToggleLockBtn'),

      chatScreen: el('chatScreen'),
      roomHash: el('roomHash'),
      connState: el('connState'),
      connText: el('connText'),
      meChip: el('meChip'),
      themeToggleBtn: el('themeToggleBtn'),
      refreshBtn: el('refreshBtn'),
      openSettingsBtn: el('openSettingsBtn'),
      lockBtn: el('lockBtn'),
      filters: el('filters'),
      messagesWrap: el('messagesWrap'),
      messages: el('messages'),
      jumpBottomBtn: el('jumpBottomBtn'),
      statusPicker: el('statusPicker'),
      messageInput: el('messageInput'),
      sendBtn: el('sendBtn'),
      charCount: el('charCount'),

      settingsModal: el('settingsModal'),
      closeSettingsX: el('closeSettingsX'),
      cfgUrl: el('cfgUrl'),
      cfgKey: el('cfgKey'),
      cfgRoom: el('cfgRoom'),
      testConnBtn: el('testConnBtn'),
      testResult: el('testResult'),
      cfgLocalPw: el('cfgLocalPw'),
      resetLocalBtn: el('resetLocalBtn'),
      cancelSettingsBtn: el('cancelSettingsBtn'),
      saveSettingsBtn: el('saveSettingsBtn'),

      toast: el('toast'),
    };
  }

  function init() {
    cacheDom();
    window.AiRoomMedia.init(() => state.session && mode() === 'supabase' ? ({url:state.config.supabaseUrl,key:state.config.supabaseAnonKey,roomId:roomId(),passcode:state.session.passcode}) : null, toast);
    window.AiRoomAgentAccess.init(rpc, () => state.session && mode() === 'supabase' ? ({roomId:roomId(),passcode:state.session.passcode}) : null, toast, () => Object.keys(PARTICIPANTS).filter(n=>n!=='쑨'), syncParticipants);
    initTheme();
    bindEvents();
    refreshLockMeta();

    // 세션 복원: join_room(또는 로컬 비번) 검증을 통과해야만 채팅 화면을 보여 준다
    (async () => {
      await syncParticipants();
      const restored = await restoreSession();
      setInterval(syncParticipants,15000);
      if (!restored) {
        $.chatScreen.hidden = true;
        $.lockScreen.hidden = false;
        refreshLockMeta();
      }
    })();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
