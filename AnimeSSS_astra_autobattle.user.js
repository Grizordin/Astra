// ==UserScript==
// @name         AnimeSSS — Астра · Автобой PvE
// @namespace    https://animesss.tv/
// @version      1.4.0
// @description  Автобой PvE. При первом входе на каждой версии отправляет в Discord ник, клуб, сайт, версию, IP, страну и User-Agent. Журнал уходит в Cloudflare после боя.
// @homepageURL  https://github.com/Grizordin/Astra
// @supportURL   https://github.com/Grizordin/Astra/issues
// @updateURL    https://raw.githubusercontent.com/Grizordin/Astra/main/AnimeSSS_astra_autobattle.meta.js
// @downloadURL  https://raw.githubusercontent.com/Grizordin/Astra/main/AnimeSSS_astra_autobattle.user.js
// @match        https://animesss.tv/*
// @match        https://animesss.com/*
// @run-at       document-start
// @connect      animesss-astra-logs.inaricyn69.workers.dev
// @connect      raw.githubusercontent.com
// @grant        GM_info
// @grant        unsafeWindow
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_listValues
// @noframes
// ==/UserScript==

(() => {
  'use strict';

  const query = new URLSearchParams(location.search);
  const route = location.pathname.match(/^\/clubs_war_battle(?:\/(\d+))?\/?$/);
  if (self!==top || !['animesss.tv','animesss.com'].includes(location.hostname) || query.get('cw_preview')==='1') return;
  const inBattle=!!route || (location.pathname==='/index.php' && query.get('do')==='clubs_war_battle');
  const installed=Symbol.for('animesss.astra.autobattle');
  if(window[installed])return; window[installed]=true;
  function astraEvents() {
    const modes = ['free','pace','max','manual'];
    const kinds = ['hit','cast','ultimate','slots','signal','join','hero','move','shield','repair'];
    const actions = {
      battle_basic: 'basic', battle_supply: 'supply', battle_supply_card: 'supply_card',
      battle_ultimate: 'ultimate', battle_slots: 'slots', battle_signal: 'signal',
      battle_join: 'join', battle_set_hero: 'hero', battle_move: 'move',
      battle_repair: 'repair', battle_repair_card: 'repair', battle_shield: 'shield'
    };
    const num = n => (typeof n === 'number' || (typeof n === 'string' && /^\d+$/.test(n))) &&
      Number.isSafeInteger(+n) && +n >= 0 ? +n : null;
    const positive = n => num(n) || null;
    const rank = r => typeof r === 'string' && /^[bcde]$/i.test(r) ? r.toLowerCase() : '';
    function recipe(value) {
      if (typeof value !== 'string' || !/^(?:[cde]{3}|bbb)$/i.test(value)) return '';
      return value.toLowerCase().split('').sort().join('');
    }
    function reason(s) {
      // Only the local planner's explanation, never server messages or player details.
      if (typeof s !== 'string' || /@|https?:|\/\/|hash|token|session|cookie|passw|csrf|secret|login|user_?id|request_?id|\d{9}|[a-z\d_-]{24}/i.test(s)) return '';
      return s.replace(/[\x00-\x1f<>]/g,' ').trim().slice(0,100);
    }
    function damage(d) {
      if (num(d.total_damage) !== null) return num(d.total_damage);
      const parts = [d.core,d.gate,d.shield].map(num).filter(x => x !== null);
      return parts.length ? num(parts.reduce((a,b) => a+b,0)) : null;
    }
    const key = (battle, ts, kind) => 'b'+battle+':'+ts+':'+kind;
    function make(battle, ts, kind, d, meta, method, eventId, castId) {
      const r = rank(d.rank) || rank(meta.rank);
      const spent = num(d.spent) ?? num(meta.qty) ?? 0;
      const combo = recipe(meta.combo) || recipe(d.combo) ||
        (d.combo === 'support' ? 'cde' : d.combo === 'focus' && r ? r.repeat(3) : '');
      return {
        id:key(battle,ts,kind), ts, kind, mode:modes.includes(meta.mode) ? meta.mode : 'unknown',
        method, rank:r, qty:kind === 'cast' || spent > 3 ? 0 : spent, combo,
        damage:kind === 'hit' || kind === 'ultimate' ? damage(d) : null,
        power:num(d.power), energy:num(meta.energy) ?? num(d.energy),
        weak:num(d.weakness_bps) && r ? r : rank(meta.weak),
        bonus:num(d.weakness_bps) ?? num(d.bonus_bps), reason:reason(meta.reason),
        resolveAt:positive(d.resolves_at_ms), castId:positive(d.cast_id) || positive(castId),
        eventId:positive(eventId)
      };
    }
    function fromState(data, mode='unknown') {
      const battle = positive(data?.battle?.id), viewer = positive(data?.viewer?.user_id);
      if (!battle || !viewer || data.ok === false || !Array.isArray(data.events)) return [];
      const rows = [];
      for (const event of data.events) {
        if (positive(event?.user_id) !== viewer || !positive(event.id) || !positive(event.at_ms)) continue;
        const kind = event.kind === 'set_hero' ? 'hero' : event.kind;
        if (!kinds.includes(kind)) continue;
        const d = event.data || {};
        const method = kind === 'cast' ? 'ultimate' : kind !== 'hit' ? kind :
          rank(d.rank) || positive(d.spent) ? 'supply' :
          d.awakened || d.element === 'laser' || num(d.spent) === 0 ? 'basic' : 'unknown';
        rows.push(make(battle,+event.at_ms,kind,d,{mode},method,event.id,event.cast_id));
      }
      return merge([],rows);
    }
    function fromReply(data, meta) {
      const battle = positive(data?.battle_id), ts = positive(data?.server_time_ms);
      if (!battle || !ts || data.ok !== true || !Object.hasOwn(actions,meta?.action)) return [];
      const method = actions[meta.action], d = data.result || {};
      const kind = method === 'ultimate' ? 'cast' :
        ['basic','supply','supply_card'].includes(method) ? (d.guard ? 'shield' : 'hit') : method;
      return [make(battle,ts,kind,d,meta,method,data.event_id,data.cast_id)];
    }

    // A receipt and its journal entry describe one action. The journal is the
    // source of damage and the receipt carries the original local decision.
    function combine(a,b) {
      if (!a) return {...b};
      const prefer = (x,y) => x.mode !== 'unknown' && y.mode === 'unknown' ||
        x.mode === y.mode && (!!x.reason && !y.reason || x.method === 'supply_card' && y.method !== x.method);
      const [meta,other] = prefer(b,a) ? [b,a] : [a,b];
      const hit = a.eventId && !b.eventId ? a : b.eventId && !a.eventId ? b :
        a.ts < b.ts ? a : b.ts < a.ts ? b : other;
      const result = {...hit,mode:meta.mode};
      for (const k of ['power','damage','eventId','castId','resolveAt','bonus']) result[k] ??= a[k] ?? b[k];
      for (const k of ['weak','reason','combo']) result[k] = meta[k] || other[k];
      result.rank ||= other.rank || meta.rank;
      result.qty ||= other.qty || meta.qty;
      result.energy = meta.energy ?? other.energy;
      result.method = meta.method === 'unknown' || other.method === 'supply_card' ? other.method : meta.method;
      return result;
    }
    function merge(existingArray,incomingArray) {
      const byEvent = new Map(), receipts = new Map(), byTime = new Map();
      const local=new Map();
      for (const row of [...existingArray,...incomingArray]) {
        if(row?.id?.startsWith('m:') && ['start','stop','attempt'].includes(row.kind)){
          local.set(row.id,row);continue;
        }
        const battle = /^b(\d+):/.exec(row?.id)?.[1];
        if (!battle || !kinds.includes(row.kind) || !positive(row.ts)) continue;
        const map = row.eventId ? byEvent : receipts;
        const id = row.eventId ? battle+':'+row.eventId : key(battle,row.ts,row.kind);
        map.set(id,combine(map.get(id),row));
      }
      for (const row of byEvent.values()) {
        const id = key(row.id.split(':')[0].slice(1),row.ts,row.kind);
        if (!byTime.has(id)) byTime.set(id,[]);
        byTime.get(id).push(row);
      }
      const rows = [];
      for (const [id,group] of byTime) {
        const receipt = receipts.get(id);
        receipts.delete(id);
        // Two distinct event IDs are two actions, even if their clocks coincide.
        // An ambiguous receipt cannot safely label either entry.
        group.sort((a,b) => a.eventId-b.eventId);
        group.forEach((row,i) => {
          const item = receipt && group.length === 1 ? combine(row,receipt) : row;
          item.id = i ? id+':'+row.eventId : id;
          rows.push(item);
        });
      }
      rows.push(...receipts.values(),...local.values());
      rows.sort((a,b) => a.ts-b.ts || a.id.localeCompare(b.id));
      const castIds = new Map(), deadlines = new Map();
      for (const row of rows) {
        const battle = row.id.split(':')[0]+':';
        if (row.kind === 'cast') {
          if (row.castId) castIds.set(battle+row.castId,row);
          if (row.resolveAt) {
            const id = battle+row.resolveAt;
            deadlines.set(id,deadlines.has(id) ? null : row);
          }
        } else if (row.kind === 'ultimate') {
          const cast = (row.castId && castIds.get(battle+row.castId)) || deadlines.get(battle+row.ts);
          if (!cast || (cast.castId && row.castId && cast.castId!==row.castId) ||
              (cast.combo && row.combo && cast.combo!==row.combo)) continue;
          if (cast.mode !== 'unknown') row.mode = cast.mode;
          row.reason = cast.reason || row.reason;
          row.combo ||= cast.combo;
          row.castId ??= cast.castId;
          row.resolveAt ??= cast.resolveAt;
          row.energy ??= cast.energy;
        }
      }
      return rows;
    }
    return {fromState,fromReply,merge};
  }

  // Private userscript storage is shared by the site's pages and both domains.
  // No remote requests while sampling. Only normalized fields reach this queue.
  function astraQueue({endpoint,version,battle,identity,publicReport=true,now=()=>Date.now()}) {
    const fmt=astraEvents();
    const size=25, terminal=['finished','cancelled','settling','ended'], owner=crypto.randomUUID();
    const enabled=typeof GM_getValue==='function' && typeof GM_setValue==='function' &&
      typeof GM_deleteValue==='function' && typeof GM_listValues==='function' && typeof GM_xmlhttpRequest==='function';
    const get=(k,d=null)=>GM_getValue(k,d), put=(k,v)=>GM_setValue(k,v), del=k=>GM_deleteValue(k);
    // Resume an existing 1.2.0 upload only if it was already authorized.
    // Never reactivate a discarded log when starting a new battle.
    let legacy=!publicReport;
    if(publicReport && enabled){
      try{legacy=get('astra:share-reports:v1',false)===true;}catch{}
    }
    const prefix=legacy?'astra:q:1:':'astra:q:2:', header=prefix+'fight:', pause=prefix+'pause', lease=prefix+'lease';
    const page=(id,i)=>prefix+id+':p'+i;
    const nn=x=>Number.isSafeInteger(+x)&&x!=null&&+x>=0?+x:null;
    let snap=null, storage='', rows=[], active=null, armed=false, timer, busy=false, localFault=false, lastPause='';
    let auto=null, human=0, drift=0, disabled=false;
    const safe=fn=>(...args)=>{if(!enabled)return;try{return fn(...args);}catch{localFault=true;}};
    function later(ms){
      if(!enabled||disabled)return;
      clearTimeout(timer);
      timer=setTimeout(()=>{pump().catch(()=>later(60000));},Math.max(1200,ms));
    }
    function readRows(h){
      const a=[];
      for(let i=0;i<h.pages;i++){
        const chunk=get(page(h.session.id,i));
        if(!Array.isArray(chunk))throw Error('Missing local segment');
        a.push(...chunk);
      }
      if(a.length!==h.count)throw Error('Local log changed');
      return a;
    }
    function persist(incoming=[],dirty=false){
      if(!active || !storage || active.sealed)return;
      const prev=get(storage);
      if(prev && (prev.sealed || prev.session.id!==active.session.id))return;
      if(!prev && active.saved){active=null;return;}
      if(prev?.serial>active.serial){
        active=prev;
        rows=readRows(prev);
      }
      if(publicReport && active.since){
        incoming=incoming.filter(e=>e.ts>=active.since || e.kind==='start' || e.kind==='stop');
      }
      if(incoming.length){
        const combined=fmt.merge(rows,incoming);
        for(let i=0;i<combined.length;i+=size){
          const chunk=combined.slice(i,i+size);
          if(JSON.stringify(chunk)!==JSON.stringify(rows.slice(i,i+size))){
            put(page(active.session.id,i/size),chunk); dirty=true;
          }
        }
        rows=combined;
        active.pages=Math.ceil(rows.length/size);
        active.count=rows.length;
      }
      if(dirty || !active.saved){
        active.writer=owner; active.serial++; active.saved=true;
        put(storage,active);
      }
    }
    function chooseIdentity(){
      const info=identity()||{};
      const nick=String(info.nick||'').trim().replace(/[\u0000-\u001f\u007f<>@]/g,'').slice(0,80);
      const clubId=String(snap.clubId||info.clubId||'unknown');
      return {nick,clubId:/^\d{1,16}$/.test(clubId)?clubId:'unknown'};
    }
    function restore(){
      if(!snap || !snap.battleId || !snap.endAt)return false;
      const user=chooseIdentity();
      if(!user.nick)return false;
      const k=header+snap.battleId+':'+encodeURIComponent(user.nick.toLowerCase());
      if(k!==storage){
        storage=k;
        active=get(k); rows=active?readRows(active):[];
      }
      if(!active && armed && !snap.outcome){
        active={since:publicReport?snap.at:0,session:{id:crypto.randomUUID(),battleId:snap.battleId,...user,host:location.hostname,
          version,startedAt:snap.start,endAt:snap.endAt,finishedAt:0,outcome:'',
          damage:null,actionCount:null,spent:{c:null,d:null,e:null}},pages:0,count:0,
          cursor:0,failures:0,next:0,sealed:false,due:snap.deadline,serial:0};
      }
      if(!active||active.sealed)return false;
      return true;
    }
    function update(incoming=[]){
      if(!restore())return;
      const s=active.session;
      if(active.sealed)return;
      const before=JSON.stringify(s);
      const user=chooseIdentity();
      if(s.clubId==='unknown')s.clubId=user.clubId;
      s.damage=snap.damage??s.damage;
      s.actionCount=snap.actionCount??s.actionCount;
      for(const r of ['c','d','e'])s.spent[r]=snap.spent[r]??s.spent[r];
      if(snap.outcome && !s.outcome){
        s.outcome=snap.outcome; s.finishedAt=Math.max(s.startedAt,snap.at); active.due=now()+9000;
        later(9500);
      }else if(!s.outcome && s.endAt!==snap.endAt){
        s.endAt=snap.endAt;active.due=snap.deadline;
      }
      persist(incoming,before!==JSON.stringify(s));
    }
    function handleSnapshot(next,incoming){
      if(snap && snap.battleId===next.battleId){
        if(next.at<snap.at || (snap.outcome&&!next.outcome))return;
      }else if(snap){
        armed=false;storage='';active=null;rows=[];auto=null;
      }
      snap=next; drift=next.at-now();
      const tag=next.battleId+'|'+next.endAt+'|'+next.outcome;
      if(tag!==lastPause){
        lastPause=tag;
        if(!next.outcome)put(pause,{id:next.battleId,until:next.deadline});
        else if(get(pause)?.id===next.battleId)del(pause);
      }
      update(incoming);
    }
    function capture(data,meta){
      if(!battle||!data?.ok)return;
      const b=data.battle, v=data.viewer, at=nn(data.server_time_ms);
      if(!b || !v || !at){
        if(!publicReport && !active && meta?.mode==='manual' && snap && !snap.outcome && +data.battle_id===snap.battleId)
          mark('manual','start',{reason:'Ручное действие'});
        if(active && !active.sealed && +data.battle_id===active.session.battleId){
          const events=fmt.fromReply(data,meta);
          if(events.length)persist(events);
        }
        return;
      }
      if(b.mode!=='pve' || !nn(b.id) || v.spectator || v.side==='defend' || v.joined===false)return;
      const outcome=terminal.includes(b.status)?b.status:'';
      if(!outcome && b.status!=='battle')return;
      const endAt=nn(b.ends_at_ms)||snap?.endAt;
      if(!endAt)return;
      const next={battleId:+b.id,at,start:nn(b.starts_at_ms)||snap?.start||at,endAt,outcome,
        deadline:now()+Math.max(0,endAt-at)+15000,clubId:nn(v.club_id),damage:nn(v.damage),
        actionCount:nn(v.action_count),spent:{c:nn(v.spent_c),d:nn(v.spent_d),e:nn(v.spent_e)}};
      const incoming=fmt.fromState(data);
      handleSnapshot(next,incoming);
      if(!publicReport && !active && snap===next)next.recent=incoming;
    }
    function fromDOM(s){
      if(!battle || !s || !s.ident || s.current || s.safety&&!s.terminal)return;
      const at=now()+drift;
      if(snap?.battleId===s.ident && (snap.outcome || (!s.terminal && snap.endAt))){
        if(!snap.outcome && active && (s.mine!=null && s.mine!==snap.damage || s.ownCount!=null && s.ownCount!==snap.actionCount)){
          snap.damage=nn(s.mine);snap.actionCount=nn(s.ownCount);update();
        }
        return;
      }
      if(!(s.left>0) && !snap)return;
      const endAt=snap?.endAt||at+Math.ceil(s.left*1000);
      handleSnapshot({battleId:s.ident,at,start:snap?.start||at,endAt,
        deadline:now()+Math.max(0,endAt-at)+20000,outcome:s.terminal?'ended':'',
        damage:nn(s.mine),actionCount:nn(s.ownCount),spent:s.spent||{}},[]);
    }
    function mark(mode,kind,extra={}){
      if(!battle)return;
      if(kind==='start'){
        armed=true;
        update(snap?.recent||[]);
      }
      if(!active||active.sealed)return;
      if(kind==='stop' || kind==='start'){
        const ts=now()+drift;
        persist([{id:'m:'+ts+':'+kind,kind,ts,mode,method:'unknown',qty:0,
          reason:String(extra.reason||'').slice(0,100),combo:extra.combo||''}]);
      }
    }
    // Mark the intended action before the native handler runs. A busy game can
    // delay fetch until a poll has finished, so the tag follows the request.
    function intent(mode,move,s) {
      if(!active||active.sealed)return;
      auto={mode,kind:move.kind,rank:move.rank||'',qty:move.count||0,combo:move.combo||'',
        energy:Math.floor(s.charge||0),weak:s.weak||'',until:now()+4500,reason:move.reason||''};
      human=0;
      // If the game has changed transport, keep the click as an unverified
      // attempt. It carries no damage and cannot count as a confirmed hit.
      if(!s.current && move.kind!=='slots'){
        const ts=now()+drift;
        persist([{id:'m:'+ts+':attempt',kind:'attempt',mode,ts,method:move.kind==='beam'?'basic':move.kind==='card'?'supply':'ultimate',
          rank:auto.rank,qty:auto.qty,combo:auto.combo,weak:auto.weak,energy:auto.energy,reason:'Нет ответа API · '+String(auto.reason).slice(0,65)}]);
      }
    }
    function manual(){human=now()+4500;auto=null;}
    function request(body,context={}){
      if(!snap || !body || typeof body.get!=='function')return;
      const action=String(body.get('action')||'');
      if(!/^battle_(basic|supply(?:_card)?|ultimate|slots|signal|join|set_hero|move|repair(?:_card)?|shield)$/.test(action))return;
      if(body.get('battle_id') && +body.get('battle_id')!==snap.battleId)return;
      const kind=action==='battle_basic'?'beam':action.includes('supply')?'card':action.slice(7);
      const rank=String(body.get('rank')||'').toLowerCase(), qty=nn(body.get('quantity'))||0;
      const combo=kind==='ultimate'?context.slots:kind==='slots'?body.get('recipe'):'';
      const meta={action,rank,qty,combo,mode:human>=now()?'manual':'unknown',energy:context.energy,weak:context.weak};
      if(auto && auto.until>=now() && auto.kind===kind &&
          (!rank||!auto.rank||auto.rank===rank) && (!qty||!auto.qty||auto.qty===qty)){
        Object.assign(meta,{mode:auto.mode,reason:auto.reason,weak:auto.weak,energy:auto.energy,
          combo:auto.combo||combo,qty:auto.qty||qty,rank:auto.rank||rank});
        auto=null;
      }
      return meta;
    }
    function send(payload){
      return new Promise(resolve=>{
        let settled=false;
        const done=value=>{if(!settled){settled=true;clearTimeout(timeout);resolve(value);}};
        const timeout=setTimeout(()=>done(false),22000);
        try{
          GM_xmlhttpRequest({method:'POST',url:endpoint,anonymous:true,timeout:18000,redirect:'error',
            headers:{'Content-Type':'application/json'},
            data:JSON.stringify(payload),responseType:'json',
            onload:res=>{
              try{
                const ack=typeof res.response==='object'&&res.response ? res.response : JSON.parse(res.responseText);
                done(res.status===200 && ack.ok===true && ack.id===payload.session.id && ack.part===payload.part &&
                  (!publicReport || payload.part+1<payload.parts || ack.complete===true));
              }catch{done(false);}
            },onerror:()=>done(false),ontimeout:()=>done(false),onabort:()=>done(false)});
        }catch{done(false);}
      });
    }
    async function pump(){
      if(!enabled||busy||disabled)return;
      let delay=30000, held=false;
      busy=true;
      try{
        if(navigator.onLine===false)return;
        const t=now(), gate=get(pause);
        if(gate?.until>t){delay=Math.min(45000,gate.until-t+500);return;}
        if(snap && !snap.outcome && snap.deadline>t)return;
        if(battle && !snap && document.querySelector('[data-battle-status="battle"]'))return;
        const heads=GM_listValues().filter(n=>n.startsWith(header)).map(k=>[k,get(k)]).filter(([,h])=>h);
        if(heads.some(([,h])=>!h.session.outcome && h.due>t))return;
        const pair=heads.filter(([,h])=>Math.max(h.next,h.due)<=t).sort((a,b)=>a[1].next-b[1].next)[0];
        if(!pair)return;
        if(get(lease)?.until>t){delay=6000;return;}
        put(lease,{owner,until:t+28000});
        if(get(lease)?.owner!==owner)return;
        held=true;
        const k=pair[0], h=get(k);
        if(!h || h.due>t || h.next>t)return;
        if(!h.sealed){
          if(!h.session.outcome){
            h.session.outcome='timeout';
            h.session.finishedAt=Math.max(h.session.startedAt,h.session.endAt);
          }
          h.sealed=true;put(k,h);
        }
        if(active?.session.id===h.session.id)active=h;
        const part=h.cursor,parts=Math.max(1,h.pages);
        const events=get(page(h.session.id,part),h.count?null:[]);
        if(!Array.isArray(events))return;
        const ok=await send({v:1,session:h.session,part,parts,events});
        const fresh=get(k);
        if(!fresh || fresh.session.id!==h.session.id || fresh.cursor!==part)return;
        if(!ok){
          fresh.failures++;
          delay=Math.min(600000,15000*2**Math.min(fresh.failures-1,6));
          fresh.next=now()+delay;
          put(k,fresh);
          return;
        }
        if(part+1>=parts){
          del(k);
          for(let i=0;i<h.pages;i++)del(page(h.session.id,i));
          if(storage===k){active=null;armed=false;rows=[];}
        }else{
          fresh.cursor++;fresh.failures=0;fresh.next=now()+3000;put(k,fresh);
        }
        delay=3200;
      }catch{localFault=true;delay=60000;}
      finally{
        busy=false;
        if(held && get(lease)?.owner===owner)del(lease);
        later(delay);
      }
    }
    if(enabled){
      later(battle?20000:6000);
      window.addEventListener('online',()=>later(4000));
      window.addEventListener('pagehide',()=>{disabled=true;clearTimeout(timer);});
      window.addEventListener('pageshow',()=>{disabled=false;later(battle?20000:6000);});
    }
    return {capture:safe(capture),mark:safe(mark),pump,request:safe(request),manual:safe(manual),
      fromDOM:safe(fromDOM),intent:safe(intent),
      status:()=>!enabled?'Журналу нужен Tampermonkey':localFault?'Ошибка локального журнала':
        active?.sealed?'Отправка журнала после боя':active?'Записей в журнале · '+active.count:
        'Журнал · после боя в D1 и Discord'};
  }

  // Observe only the site's game model and acknowledgements. Never initiate or replay a request.
  function watchAstraLive(site) {
    const attached=new WeakSet();
    const fields=(src,names)=>Object.fromEntries(names.split(' ').filter(k=>src && Object.hasOwn(src,k)).map(k=>[k,src[k]]));
    function attach() {
      const original=site.AnimeSSSWarLive;
      if(typeof original!=='function' || attached.has(original))return;
      function wrapped(config) {
        const root=arena(), battle=activeID(root);
        if(!battle || root?.dataset.mode==='preview' || typeof config?.frame!=='function')
          return Reflect.apply(original,this,arguments);
        let shared=null, viewer={}, ownRev=0, delay=0, rankReady={}, check;
        // The new arena can omit spent_b. Start a local budget only from a confirmed
        // zero-action snapshot. An attempted cast reserves three even if its receipt is lost.
        let initialB=null, reservedB=0, confirmedB=0, budgetB=null;
        const bEvents=new Set();
        document.addEventListener('visibilitychange',()=>{
          if(document.hidden && shared?.battle?.status==='battle')initialB=budgetB=null;
        });
        function estimateB(s){
          if(int(viewer.spent_b)!=null)return;
          const stock=int(viewer.inventory?.counts?.b);
          if(s.resync && shared?.battle?.status==='battle')initialB=budgetB=null;
          if(initialB===null && s.viewer?.joined && s.viewer.action_count===0 && stock!=null)initialB=stock;
          if(initialB===null)return;
          for(const e of s.events){
            if(e?.user_id!==viewer.user_id || e.kind!=='ultimate' || e.data?.rank!=='b' ||
              !int(e.id) || bEvents.has(e.id))continue;
            confirmedB+=3;
            bEvents.add(e.id);
          }
          budgetB=Math.max(budgetB||0,confirmedB,reservedB,stock==null?0:initialB-stock);
        }
        function clocks(data) {
          if(int(data.rank_cooldown_ms)!=null)delay=int(data.rank_cooldown_ms);
          for(const r of stockRanks){
            const at=int(data.rank_ready_at_ms?.[r]);
            if(at!=null)rankReady[r]=Math.max(at,rankReady[r]||0);
          }
          if(delay && viewer.user_id)for(const e of Array.isArray(data.events)?data.events:[]){
            const d=e?.data, r=d?.rank;
            if(e.user_id===viewer.user_id && ['hit','ultimate'].includes(e.kind) && d?.spent && !d.guard &&
              stockRanks.includes(r) && int(e.at_ms) && (d.total_damage>0 || d.core>0 || d.gate>0 || d.shield>0))
              rankReady[r]=Math.max(rankReady[r]||0,e.at_ms+delay);
          }
        }
        function privateView(v,revision) {
          if(!v || revision<ownRev || viewer.user_id && v.user_id && v.user_id!==viewer.user_id)return;
          ownRev=revision;
          const next=fields(v,'user_id club_id joined no_hero spectator side ready_at_ms ultimate_ready_at_ms energy damage action_count spent_e spent_d spent_c spent_b');
          if ('hero' in v) next.hero=fields(v.hero,'attack_bonus_bps strike_power');
          if (v.tactics) next.tactics=fields(v.tactics,'awake_ms');
          if (v.inventory){
            const inv=v.inventory;
            next.inventory={...fields(inv,'closed compact counts_pending'),counts:fields(inv.counts,'e d c b')};
            if(Array.isArray(inv.slots))next.inventory.slots=inv.slots.slice(0,3).map(x=>lowerRank(x?.rank||x));
          }
          viewer={...viewer,...next};
        }
        function emit(at,events=[],casts=[]) {
          if(!shared || !at || !viewer.user_id || state?.id===battle && at<state.at)return;
          const data={...shared,ok:true,server_time_ms:at,viewer,events,casts,budgetB,
            rank_cooldown_ms:delay,rank_ready_at_ms:rankReady};
          observe(data,++seq);
          journal.capture(data);
        }
        function update(s,team) {
          const b=s?.battle, rev=int(b?.revision), at=int(s?.server_time_ms);
          if(+b?.id!==battle || !at || !Array.isArray(s.events) || rev<shared?.battle?.revision ||
             at<shared?.server_time_ms)return;
          shared={...shared,...fields(s,'server_time_ms battle rules features weakness poll_interval_ms')};
          if(s.viewer)privateView(s.viewer,rev);
          estimateB(s);
          if(team && rev>=ownRev)viewer.tactics={...viewer.tactics,...fields(team,'awake_ms')};
          clocks(s);
          emit(at,s.events,s.casts);
        }
        const opts=Object.create(config);
        Object.defineProperty(opts,'frame',{value:function(packet){
          try { if(!document.hidden)update(packet?.state,packet?.team); } catch {}
          return Reflect.apply(config.frame,config,arguments);
        }});
        const live=original.call(this,opts);
        if(typeof live?.request!=='function')return live;
        const out=Object.create(live);
        Object.defineProperty(out,'request',{value:function(action,args){
          const task=Reflect.apply(live.request,this===out?live:this,arguments);
          try{
            if(!/^battle_(state|receipt|basic|supply(?:_card)?|ultimate|slots|signal|join|set_hero|move|repair(?:_card)?|shield)$/.test(action))return task;
            let meta;
            if(action==='battle_receipt')meta=check;
            else if(action!=='battle_state'){
              const allowed={action,battle_id:battle,...fields(args,'rank quantity recipe')};
              if(action==='battle_ultimate' && allowed.rank==='b' && budgetB!==null){
                reservedB=budgetB+=3;
              }
              meta=journal.request({get:k=>allowed[k]},{slots:slotsFromDOM(root)||'',
                energy:state?.charge,weak:weakAt(root,state,state?.at)[0]});
              check=meta;
            }
            task.then(r=>{
              if(!r?.ok || r.battle_id && +r.battle_id!==battle)return;
              if(action==='battle_state')return update(r);
              clocks(r);
              journal.capture({ok:true,battle_id:battle,...fields(r,'result server_time_ms event_id cast_id')},meta);
              if(r.private?.viewer)privateView(r.private.viewer,int(r.private.revision)??ownRev);
              emit(int(r.server_time_ms));
              if(check===meta)check=null;
            },e=>{
              if(e?.rankCooldown){clocks(e.rankCooldown);emit(int(e.rankCooldown.server_time_ms));}
              if(e?.definitive && check===meta)check=null;
            }).catch(()=>{});
          }catch{}
          return task;
        }});
        return out;
      }
      attached.add(wrapped);
      if(typeof exportFunction==='function' && site!==window)exportFunction(wrapped,site,{defineAs:'AnimeSSSWarLive'});
      else site.AnimeSSSWarLive=wrapped;
    }
    document.addEventListener('load',e=>{
      if(e.target?.tagName==='SCRIPT' && /\/war-live\.js(?:[?#]|$)/i.test(e.target.src))attach();
    },true);
    attach();
  }

  // Tampermonkey owns preferences on both mirrors. The page's old settings are read once.
  function astraPreferences() {
    const ram=new Map();
    const valid=s=>{
      try { const p=JSON.parse(s); return !!p && typeof p==='object' && !Array.isArray(p); }
      catch { return false; }
    };
    function getItem(key) {
      if(ram.has(key))return ram.get(key);
      const gmKey='astra:prefs:'+key;
      try {
        const saved=GM_getValue(gmKey,null);
        if(saved!=null)return saved;
      } catch {}
      let prior;
      try { prior=localStorage.getItem(key); } catch {}
      if(!prior || !valid(prior))return null;
      try {
        GM_setValue(gmKey,prior);
        if(GM_getValue(gmKey,null)===prior && localStorage.getItem(key)===prior)localStorage.removeItem(key);
      } catch {}
      return prior;
    }
    function setItem(key,value) {
      try { GM_setValue('astra:prefs:'+key,value); ram.delete(key); }
      catch { ram.set(key,value); }
    }
    return {getItem,setItem};
  }

  // Runs in top-level AnimeSSS tabs, independently of the combat engine and post-battle queue.
  function astraServices({version,base,download,access,identity}) {
    const gm=(key,d=null)=>{try{return GM_getValue(key,d);}catch{return d;}};
    const save=(key,value)=>{try{GM_setValue(key,value);}catch{}};
    const readLocal=key=>{try{return localStorage.getItem(key);}catch{return null;}};
    const writeLocal=(key,v)=>{try{localStorage.setItem(key,v);}catch{}};
    const owner=crypto.randomUUID();
    const manifest='astra:updates:latest', lease='astra:updates:lease', failures='astra:updates:retry';
    const hour=3600000, day=24*hour, beforeBattle=(19*60+50-180)*60000; // 19:50 Moscow, UTC+3
    let stopped=false, checking=false, accessBusy=false, accessTimer, updateTimer;
    let accessKey='', nextTry=0, backoff=0, sentKey='', host, panel, dismissed='', status='';
    const installed=typeof GM_info!=='undefined' ? GM_info?.script : null;
    const semver=s=>typeof s==='string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(s);
    function newer(s) {
      if(!semver(s))return false;
      const a=s.split('.'), b=version.split('.');
      for(let i=0;i<3;i++)if(+a[i]!==+b[i])return +a[i]>+b[i];
      return false;
    }
    function checkManifest(url) {
      return new Promise(resolve=>{
        let done=false;
        const finish=v=>{if(!done){done=true;clearTimeout(timer);resolve(v);}};
        const timer=setTimeout(()=>finish(null),15000);
        try {
          GM_xmlhttpRequest({method:'GET',url,timeout:13000,anonymous:true,redirect:'error',nocache:true,
            onerror:()=>finish(null),ontimeout:()=>finish(null),onabort:()=>finish(null),
            onload:r=>{
              if(r.status!==200)return finish(null);
              try {finish(r.response && typeof r.response==='object'?r.response:JSON.parse(r.responseText));}
              catch{finish(null);}
            }});
        }catch{finish(null);}
      });
    }
    async function sendAccess(status,nick,clubId) {
      try{
        const response=await fetch(access,{
          method:'POST',headers:{'Content-Type':'application/json'},keepalive:true,credentials:'omit',redirect:'error',
          body:JSON.stringify({type:'access_check',payload:{status,nick,clubId,
            host:location.hostname,path:location.pathname,version}})
        });
        return response.ok;
      }catch{return false;}
    }
    // Match the helper's per-origin, per-account, per-version delivery marker.
    // A lease is temporary. Only an acknowledged Discord delivery gets a permanent marker.
    async function activate() {
      if(stopped || accessBusy)return;
      clearTimeout(accessTimer);
      try {
        const {nick,clubId}=identity()||{};
        if(!nick || nick==='Неизвестно' || !/^[1-9]\d{0,15}$/.test(clubId||''))return;
        const status='Разрешён', key=version+'_'+status+'_'+nick+'_'+clubId;
        const sent='astra_access_sent_v2_'+key, lock='astra_access_sending_v2_'+key;
        if(accessKey!==key){accessKey=key;backoff=nextTry=0;}
        if(sentKey===key || readLocal(sent)==='true') {sentKey=key;return;}
        const now=Date.now();
        if(now<nextTry || navigator.onLine===false)return;
        const existing=Number(readLocal(lock));
        if(existing && now>=existing && now-existing<15000)return;
        const claim=String(now);
        writeLocal(lock,claim);
        const actual=readLocal(lock);
        if(actual && actual!==claim)return;
        accessBusy=true;
        try {
          if(await sendAccess(status,nick,clubId)){
            writeLocal(sent,'true');
            sentKey=key;
            backoff=nextTry=0;
          }else{
            backoff=Math.min(300000,backoff?backoff*2:15000);
            nextTry=Date.now()+backoff;
          }
        }finally{
          if(readLocal(lock)===claim)try{localStorage.removeItem(lock);}catch{}
          accessBusy=false;
        }
      }catch{}finally{
        if(!stopped)accessTimer=setTimeout(activate,accessKey && sentKey===accessKey?30000:accessKey?5000:3500);
      }
    }
    function install(){
      const detail=JSON.stringify({name:installed?.name||'AnimeSSS — Астра · Автобой PvE',
        namespace:installed?.namespace??'https://animesss.tv/'});
      // The desktop client only accepts this synchronous, cancellable event inside a real click.
      const browser=document.dispatchEvent(new CustomEvent('animesss:userscript-update:v1',{detail,cancelable:true}));
      if(browser)window.open(download,'_blank','noopener,noreferrer');
    }
    let latest=gm(manifest);
    function paint(){
      const remote=newer(latest?.version)?latest.version:'';
      if(panel){
        const label=panel.querySelector('span'), button=panel.querySelector('button');
        label.textContent='v'+version+(remote?' → '+remote:status?' · '+status:'');
        button.textContent=remote?'Обновить':'Проверить';
        button.disabled=checking && !remote;
        button.title=remote?'Доступна версия '+remote:'Проверить обновление. Проверка перед боем в 19:50 МСК';
        button.onclick=remote?install:()=>check(true);
      }
      if(!remote || panel || !document.body || dismissed===remote){
        host?.remove();host=null;return;
      }
      if(!host){
        host=document.createElement('div');
        host.id='astra-update';
        const ui=host.attachShadow({mode:'open'});
        ui.innerHTML='<style>:host{position:fixed;right:14px;bottom:16px;z-index:2147483600;font:13px system-ui;color:#edf3fa}div{display:flex;align-items:center;gap:9px;padding:10px 12px;border:1px solid #36465d;border-radius:12px;background:#131c2a;box-shadow:0 5px 18px #0004}button{cursor:pointer;color:#102d29;background:#78e6c9;border:0;border-radius:7px;padding:6px 9px;font-weight:600}button+button{color:#ccd6e3;background:transparent;padding:4px;font-size:16px}</style><div><span></span><button type="button">Обновить</button><button type="button" aria-label="Закрыть">×</button></div>';
        ui.querySelector('button').onclick=install;
        ui.querySelector('button+button').onclick=()=>{dismissed=latest?.version;paint();};
        document.body.append(host);
      }
      host.shadowRoot.querySelector('span').textContent='Астра · доступна '+remote;
    }
    function attach(panelRoot){
      panel=document.createElement('div');
      panel.className='line';
      panel.dataset.update='';
      panel.innerHTML='<span></span><button type="button"></button>';
      panelRoot.querySelector('footer').append(panel);
      paint();
    }
    function schedule(ms){
      clearTimeout(updateTimer);
      if(!stopped)updateTimer=setTimeout(()=>check(false),Math.max(100,ms));
    }
    async function check(manual=false){
      if(stopped || checking)return;
      const now=Date.now(), start=Math.floor(now/day)*day, today=start+beforeBattle;
      const next=Math.min((Math.floor(now/hour)+1)*hour,today>now?today:today+day);
      const bucket=Math.max(Math.floor(now/hour)*hour,today<=now?today:today-day);
      const saved=gm(manifest);
      if(saved?.at>=(latest?.at||0))latest=saved;
      const retry=gm(failures,0);
      if(!manual && latest?.at>=bucket && latest.at<=now && semver(latest.version)){
        paint();schedule(next-now);return;
      }
      if(!manual && retry>now && retry<=now+60000){paint();schedule(Math.min(retry,next)-now);return;}
      const other=gm(lease);
      if(other?.until>now && other.until<=now+18000 && other.owner!==owner){
        paint();schedule(Math.min(other.until-now,2500));return;
      }
      checking=true;
      save(lease,{owner,until:now+17000});
      status='Проверяю…';paint();
      try {
        const result=await checkManifest(base+'/version.json?t='+now);
        if(semver(result?.version)){
          latest={version:result.version,at:now};
          if(!(gm(manifest)?.at>latest.at))save(manifest,latest);
          save(failures,0);
          status='актуально';
        }else{
          status='нет связи';
          save(failures,Math.min(next,Date.now()+60000));
        }
      }finally{
        if(gm(lease)?.owner===owner)try{GM_deleteValue(lease);}catch{save(lease,{until:0});}
        checking=false;
        try{paint();}finally{schedule(Math.min(next,gm(failures)||next)-Date.now());}
      }
    }
    function resume(){
      stopped=false;
      activate();
      check();
    }
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)resume();});
    window.addEventListener('online',resume);
    window.addEventListener('focus',resume);
    window.addEventListener('pageshow',resume);
    window.addEventListener('pagehide',()=>{stopped=true;clearTimeout(accessTimer);clearTimeout(updateTimer);});
    if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',resume,{once:true});
    else setTimeout(resume,0);
    return {attach};
  }

  // Arm exactly one PvE fight. The user still chooses a battle and joins via the site's UI.
  function astraAutoStart(){
    const storage='astra:scheduled:v1';
    let box, tip, planned=null, storageError=false;
    function info(root,s){
      const header=$(document,'[data-cw-header][data-battle-id="'+s.ident+'"]');
      const at=s.current?.start || int(header?.dataset.start);
      const end=s.current?.end || int(header?.dataset.end);
      const who=root.dataset.userId || player().nick;
      if(!s.ident || !who || !at || at%86400000!==17*3600000 || !end || end<=at ||
         root.dataset.mode==='preview' || (root.dataset.battleMode || s.current?.mode)!=='pve' ||
         root.dataset.spectator==='true' || s.current?.spectator || s.current?.side==='defend' ||
         routeId && routeId!==s.ident)return null;
      return {id:s.ident,at,end,who:String(who),mode};
    }
    const same=(a,b)=>a && b && a.id===b.id && a.at===b.at && a.who===b.who;
    function get(){
      try{return GM_getValue(storage,null);}catch{return null;}
    }
    function cancel(){
      if(planned && same(get(),planned))try{GM_deleteValue(storage);}catch{return false;}
      planned=null;
      if(box){box.checked=false;tip.textContent='';}
      return true;
    }
    function save(data){
      try{GM_setValue(storage,data);storageError=false;planned=data;}
      catch{storageError=true;planned=null;}
    }
    function attach(){
      const label=document.createElement('label');
      label.innerHTML='<input type="checkbox" data-autostart>Автостарт в 20:00 МСК';
      tip=document.createElement('small');
      tip.dataset.startHint='';
      $(ui,'nav').after(label,tip);
      box=label.firstElementChild;
      box.onchange=()=>{
        if(!box.checked){cancel();schedule(0);return;}
        const root=arena(), s=read(root), plan=info(root,s);
        if(!plan || s.phase!=='scheduled' || s.terminal || s.at>=plan.end || !saveOptions()){
          box.checked=false;return;
        }
        save(plan);
        schedule(0);
      };
    }
    function changedMode(){
      if(planned && same(planned,get()))save({...planned,mode});
    }
    function tick(root,s){
      if(!box || running || starting)return;
      const here=info(root,s), saved=get();
      if(saved && (s.at>=saved.end || (s.terminal && saved.id===s.ident))){
        try{GM_deleteValue(storage);}catch{}
      }
      const match=same(here,saved) && Object.hasOwn(modes,saved.mode) && s.at<saved.end &&
        s.at<here.end && !s.terminal;
      box.parentElement.hidden=s.phase!=='scheduled' && !match;
      box.disabled=!here || s.terminal || checking;
      box.checked=!!match;
      if(!match){
        planned=null;
        tip.textContent=storageError?'Не удалось запомнить автостарт.':!here && s.phase==='scheduled'?'Жду времени боя и данных игрока.':'';
        return;
      }
      if(!same(planned,saved) || planned.mode!==saved.mode){
        planned=saved;
        mode=saved.mode;cfg=loadOptions(mode);updateOptions();
      }
      const joined=s.current?.joined ?? (!visible($(root,'[data-enlist]')) || s.noHero);
      tip.textContent=(joined?'Оставьте вкладку боя открытой и видимой.':'Вступите в бой на сайте. ')+
        ' №'+s.ident+' · '+modes[mode]+' · Esc отменяет старт.';
      if(s.at<here.at || s.phase!=='battle' || s.safety || !joined || document.hidden ||
         anyModal() || checking || !s.ready || (root.dataset.screen && root.dataset.screen!=='battle'))return;
      if(!same(planned,get()) || !saveOptions() || !cancel())return;
      start();
    }
    return {attach,tick,changedMode,cancel,armed:()=>!!planned};
  }

  function player(){
    const link=document.querySelector('.header__group-menu a[href*="/user/"]');
    const match=link?.pathname?.match(/^\/user\/([^/]+)\/?$/);
    let nick='';
    try{nick=accountName() || (match && match[1]!=='cards'?decodeURIComponent(match[1].replace(/\+/g,' ')):'');}catch{}
    const club=Array.from(document.querySelectorAll('a[href*="/clubs/"]')).find(a=>a.textContent.trim()==='Мой клуб');
    return {nick:nick.trim(),clubId:club?.pathname?.match(/^\/clubs\/(\d+)/)?.[1]};
  }
  const journal=astraQueue({endpoint:'https://animesss-astra-logs.inaricyn69.workers.dev/report',publicReport:true,version:'1.4.0',battle:inBattle,identity:player});
  const preferences=astraPreferences(), autoStart=astraAutoStart();
  const services=astraServices({version:'1.4.0',base:'https://raw.githubusercontent.com/Grizordin/Astra/main',download:'https://raw.githubusercontent.com/Grizordin/Astra/main/AnimeSSS_astra_autobattle.user.js',access:'https://animesss-astra-logs.inaricyn69.workers.dev/report',identity:player});
  if(!inBattle)return;
  const site=typeof unsafeWindow!=='undefined'?unsafeWindow:window;
  const ranks = ['e', 'd', 'c'];
  const stockRanks = [...ranks,'b'];
  const quickOptions = ['off','eee','ddd','ccc','bbb'];
  const quickArena = root => root?.dataset.quickRank === 'true' ||
    (root?.dataset.quickRank !== 'false' && !!root?.querySelector('[data-war-ranks]:not([hidden]) [data-war-rank]'));
  function effective(s, options) {
    if (!s.quick) return options;
    const combo=options.quickCombo;
    const ult=quickOptions.includes(combo) && combo!=='off';
    return {...options, combo:ult?combo:'', ult, refill:true};
  }
  const cost = { e: 1, d: 1.8, c: 3.3 };
  const defaultPower = { e: 300, d: 600, c: 1200 };
  const modes = {free:'Экономия', pace:'По темпу', max:'Максимум'};
  const lowerRank = value => typeof value === 'string' && /^[cde]$/i.test(value) ? value.toLowerCase() : '';
  const number = x => (typeof x === 'number' || typeof x === 'string' && /^\d+$/.test(x)) &&
    Number.isFinite(+x) && +x >= 0 ? +x : null;
  const int = x => Number.isSafeInteger(number(x)) ? +x : null;
  const bounded = (v, min, max, fallback) => Math.min(max, Math.max(min, int(v) ?? fallback));
  const clock = () => Date.now();
  const fmt = x => x == null ? '—' : Math.round(x).toLocaleString('ru-RU');
  const cardsOf = s => Array.from(s || '').map(lowerRank).filter(Boolean).sort().join('');
  const routeId = int(route?.[1] || query.get('battle_id') || query.get('id'));
  const configKey = 'astra.autobattle.pve.1';
  function defaults(mode) {
    return {
      ult:true, combo:mode === 'max' ? 'ccc' : 'cde', refill:true, weakOnly:false,
      batch:true, weakFirst:false, margin:15,
      quickCombo:mode==='max'?'ccc':'off',
      limit:{e:null,d:null,c:null,b:null}, keep:{e:0,d:0,c:0,b:0}
    };
  }
  function loadOptions(mode) {
    const prefs = defaults(mode);
    try {
      const stored = JSON.parse(preferences.getItem(configKey + '.' + mode));
      if (!stored) return prefs;
      for (const k of ['ult','refill','weakOnly','batch','weakFirst']) {
        if (typeof stored[k] === 'boolean') prefs[k] = stored[k];
      }
      if (mode!=='free' && ['ccc','cde'].includes(stored.combo)) prefs.combo = stored.combo;
      // Existing opt-outs and support-only preferences never migrate to paid damage.
      if (quickOptions.includes(stored.quickCombo)) prefs.quickCombo=stored.quickCombo;
      else if (!prefs.ult || prefs.combo!=='ccc') prefs.quickCombo='off';
      prefs.margin = bounded(stored.margin,0,90,15);
      for (const r of stockRanks) {
        prefs.limit[r] = int(stored.limit?.[r]);
        prefs.keep[r] = int(stored.keep?.[r]) ?? 0;
      }
    } catch { /* The default settings also work without persistent storage. */ }
    return prefs;
  }

  // Pure decision logic. Rates are HP per second, not numbers of button presses.
  function paceFor(s, history, margin) {
    if (!(s.hp > 0 && s.maxHP >= s.hp && s.left > 0 && s.duration > 0)) return null;
    const time = Math.max(1, s.left - margin);
    const goal = s.hp / time;
    const average = s.maxHP / Math.max(1, s.duration - margin);
    const gap = (s.hp - average * time) / average;
    const first = history[0], last = history.at(-1);
    const interval = first && last ? (last.at - first.at) / 1000 : 0;
    const valid = interval >= 5 && last.hp <= first.hp;
    const team = valid ? (first.hp - last.hp) / interval : null;
    const own = valid && first.mine != null && last.mine >= first.mine && last.mine != null ?
      (last.mine-first.mine) / interval : 0;
    const others = Math.max(0,(team || 0) - own);
    if (s.left <= margin + 3) return { need:Infinity, team, goal, gap };
    if (!valid) return { need:gap > 15 || time <= 10 ? goal : 0, team, goal, gap };
    // A moving window rejects a transient spike. Subtract our own contribution,
    // otherwise an expensive hit can make the next decision oscillate to zero.
    const correction = Math.max(-0.45,Math.min(0.65,gap/45)) * average;
    const need = gap < -10 && time > 12 ? 0 : Math.max(0,goal - others + correction);
    return { need, team, goal, gap };
  }

  function available(s, cfg, r) {
    const spent = s.spent[r], limit = cfg.limit[r];
    const budget = limit == null ? Infinity : spent == null ? 0 : Math.max(0,limit-spent);
    return Math.min(budget,Math.max(0,(s.stock[r] ?? 0) - cfg.keep[r]));
  }
  function canAffordUlt(s, cfg) {
    if (s.quick) {
      const r=cfg.combo[0];
      return stockRanks.includes(r) && cfg.combo===r.repeat(3) && s.quickStock?.[r]>=3 &&
        available(s,cfg,r)>=3 && !s.cooling[r];
    }
    return ranks.every(r => {
      const quantity = cfg.combo.split(r).length-1;
      if (!quantity) return true;
      if (s.open?.[r]!=null && s.open[r]<quantity) return false;
      if (cfg.limit[r] != null && (s.spent[r] == null || s.spent[r]+quantity > cfg.limit[r])) return false;
      const reserved = s.slots.split(r).length-1;
      if (s.stock[r] == null) return reserved >= quantity && cfg.keep[r] === 0;
      // The UI's stock may include reserved cards. Do not count them twice.
      if (reserved >= quantity && !cfg.keep[r]) return true;
      return available(s,cfg,r) >= quantity;
    });
  }

  function decide(s, mode, cfg) {
    cfg=effective(s,cfg);
    const free = (reason) => ({kind:'beam',reason});
    const pace = mode === 'pace' ? s.pace : null;
    const beam = s.beam * (s.awake ? 1.5 : 1) * s.multiplier;
    const needed = pace ? pace.need * s.interval : 0;
    const useCards = mode === 'max' || (mode === 'pace' && needed > beam * 1.06) ||
      (mode === 'free' && cfg.weakOnly && !!s.weak && !s.awake);
    const ultimate = cfg.ult && s.canUlt && canAffordUlt(s,cfg) && (mode !== 'pace' || useCards);
    if (ultimate && s.slots === cfg.combo && s.ultReady && s.charge>=100) {
      return {kind:'ultimate', combo:cfg.combo, reason:'Ульта ' + cfg.combo.toUpperCase()};
    }
    if (ultimate && s.slots !== cfg.combo && cfg.refill && s.canRefill && s.charge >= 85) {
      return {kind:'load', combo:cfg.combo, reason:'Подбор ' + cfg.combo.toUpperCase()};
    }
    if (!useCards) return free(s.awake ? 'Усиленный луч' :
      mode === 'pace' ? !pace ? 'Нет данных о темпе' : pace.team == null ? 'Замер темпа' : 'Клуб успевает' : 'Экономия');
    const choices = [];
    for (const r of ranks) {
      if (s.cooling?.[r]) continue;
      if (mode === 'free' && s.weak !== r) continue;
      // Optional weakness attacks must leave one complete CDE for the team.
      const reserve = mode==='free' && cfg.ult ? cfg.combo.split(r).length-1 : 0;
      const max = Math.min(available(s,cfg,r)-reserve, s.maxBatch, mode === 'free' || !cfg.batch ? 1 : 3);
      const single = s.hand.includes(r);
      for (let count=1; count<=max; count++) {
        if (!s.batch && !(count === 1 && single)) continue;
        const power = s.power[r] * count * s.multiplier * (s.weak === r ? s.weakFactor : 1);
        if (power <= beam && mode !== 'free') continue;
        choices.push({kind:'card', rank:r, count, power, cost:cost[r]*count,
          reason:(count > 1 ? 'Серия ' : 'Карта ') + count + ' ' + r.toUpperCase() + (s.weak === r ? ' · слабость' : '')});
      }
    }
    if (!choices.length) return free('Нет подходящих карт или достигнут лимит');
    const strongest = (a,b) => b.power-a.power || a.cost-b.cost;
    choices.sort(strongest);
    if (mode === 'pace') {
      const enough = choices.filter(o => o.power >= needed);
      if (enough.length) return enough.sort((a,b) => a.cost-b.cost || a.count-b.count || strongest(a,b))[0];
    }
    if (mode === 'max' && cfg.weakFirst && s.weak) return choices.find(o=>o.rank===s.weak) || choices[0];
    return choices[0];
  }

  // Only small numerical fields from the game's normal state update are kept
  // in memory. No battle requests of our own, no request bodies, tokens or card IDs.
  let state = null, latestStart = 0, laneUntil = 0, buffUntil = 0, seq = 0;
  function observe(data, started) {
    const b = data?.battle, v = data?.viewer, stamp = number(data?.server_time_ms);
    if (!data?.ok || !int(b?.id) || !stamp || !v || (routeId && +b.id !== routeId)) return;
    if (state && state.id===+b.id && (stamp < state.at || started < latestStart)) return;
    const rules = data.rules || {}, u = rules.ultimate || {}, inv = v.inventory || {};
    if (!state || state.id !== +b.id) { laneUntil = buffUntil = 0; }
    if (state?.id === +b.id && number(state.revision) != null && number(b.revision) != null && +b.revision < state.revision) return;
    const lock = bounded(u.lane_lock_ms,0,60000,8000);
    for (const c of Array.isArray(data.casts) ? data.casts : []) {
      const at = number(c?.resolves_at_ms);
      if (at && at > stamp && at-stamp <= 15000) laneUntil=Math.max(laneUntil,at+lock);
    }
    for (const e of Array.isArray(data.events) ? data.events : []) {
      const at=number(e?.at_ms);
      if (!at || at+60000<stamp || at>stamp+15000) continue;
      if (e.kind==='cast' && number(e.data?.resolves_at_ms)) laneUntil=Math.max(laneUntil,+e.data.resolves_at_ms+lock);
      if (e.kind==='ultimate') {
        laneUntil=Math.max(laneUntil,at+lock);
        if(e.data?.combo==='support') buffUntil=Math.max(buffUntil,at+bounded(u.buff_ms,0,30000,6000));
      }
    }
    const w=data.weakness, target=w?.targets?.[v.side==='defend'?'attack':'defend'];
    const cycle=Array.isArray(target)?target.join(''):target;
    const weak = number(w?.first_ms) && number(w.period_ms)>0 && number(w.duration_ms)>0 &&
      typeof cycle==='string' && /^[cde]{1,12}$/i.test(cycle) ?
      {first:+w.first_ms, period:+w.period_ms, duration:+w.duration_ms, cycle:cycle.toLowerCase(), factor:1+(number(w.bonus_bps)??5000)/10000} : null;
    const pressure = (Array.isArray(rules.pressure)?rules.pressure:[]).filter(p=>number(p?.after_ms)!=null && number(p.bonus_bps)!=null)
      .map(p=>({after:+p.after_ms,factor:1+p.bonus_bps/10000})).sort((a,b)=>a.after-b.after);
    const byRank = fn=>Object.fromEntries(stockRanks.map(r=>[r,fn(r)]));
    const spent=byRank(r=>int(v['spent_'+r]));
    let counts=byRank(r=>int(inv.counts?.[r]));
    if (inv.counts_pending || inv.closed) counts=byRank(()=>null);
    else if (inv.compact && state?.id===+b.id) {
      for (const r of stockRanks) if (counts[r]==null && state.counts[r]!=null && state.spent[r]!=null &&
          spent[r]!=null && spent[r]>=state.spent[r]) counts[r]=Math.max(0,state.counts[r]-(spent[r]-state.spent[r]));
    }
    latestStart=started;
    state={
      id:+b.id, at:stamp, seen:clock(), revision:number(b.revision), phase:b.status, mode:b.mode,
      joined:v.joined, spectator:v.spectator, side:v.side, duration:number(b.ends_at_ms)-number(b.starts_at_ms),
      start:number(b.starts_at_ms), end:number(b.ends_at_ms), hp:number(b.hp), maxHP:number(b.max_hp),
      ready:number(v.ready_at_ms), ultReady:number(v.ultimate_ready_at_ms), charge:number(v.energy),
      spent, counts, damage:number(v.damage), actionCount:int(v.action_count), noHero:v.no_hero===true,
      budgetB:int(data.budgetB),
      rankDelay:bounded(data.rank_cooldown_ms,0,60000,0),
      rankReady:byRank(r=>int(data.rank_ready_at_ms?.[r])||0),
      slots:Array.isArray(inv.slots) ? inv.slots.slice(0,3).map(x=>lowerRank(x?.rank || x)).sort().join('') : null,
      awakeUntil:number(v.tactics?.awake_ms), weak, pressure, cost:number(u.cost)||100, lock,
      support:1+(number(u.support_attack_bonus_bps)??2000)/10000,
      cast:bounded(u.attack_cast_ms,0,15000,2400), cooldown:bounded(rules.cooldown_ms,1,30000,1000),
      stale:Math.max(5000,Math.min(30000,3*(number(data.poll_interval_ms)||2000))),
      maxBatch:bounded(rules.max_cards_per_action,1,3,3),
      beam:number(v.hero?.strike_power)||240, power:byRank(r=>(number(rules.rank_power?.[r])||defaultPower[r])*(1+(number(v.hero?.attack_bonus_bps)||0)/10000)),
      ultAllowed:data.features?.ultimate!==false, cardsAllowed:data.features?.supplies!==false
    };
  }
  function attachObserver() {
    const native = site.fetch;
    if (typeof native !== 'function') return;
    const wrapped = function(input) {
      const task = Reflect.apply(native,site,arguments);
      try {
        const url=new URL(input?.url || input,location.href);
        if (url.origin===location.origin && /^\/ajax\/clubs_war[\w-]*\/?$/.test(url.pathname)) {
          const order=++seq;
          let meta;
          try {
            const body=arguments[1]?.body;
            const fields=typeof body==='string'?new URLSearchParams(body):body;
            if(fields?.get?.('action')==='battle_ticket')return task;
            if(fields?.get?.('action')!=='battle_state'){
              const root=arena();
              meta=journal.request(fields,{slots:slotsFromDOM(root)||state?.slots||'',energy:state?.charge,weak:weakAt(root,state,state?.at)[0]});
            }
          } catch {}
          task.then(res=>{
            if (!res.ok || res.redirected || +res.headers.get('content-length')>4000000) return;
            return res.clone().json().then(body=>{
              observe(body,order);
              if(!routeId || +(body?.battle?.id??body?.battle_id)===routeId)journal.capture(body,meta);
            });
          }).catch(()=>{});
        }
      } catch { /* DOM fallback */ }
      return task;
    };
    if(typeof exportFunction==='function' && site!==window)exportFunction(wrapped,site,{defineAs:'fetch'});
    else site.fetch=wrapped;
  }
  try { attachObserver(); } catch { /* Works from the controls alone. */ }
  try { watchAstraLive(site); } catch { /* DOM fallback */ }
  // Controls are rediscovered after every render. Labels are only a fallback
  // within the arena, never a global text search across the page.
  const $ = (root, selector) => root?.querySelector(selector);
  const $$ = (root, selector) => Array.from(root?.querySelectorAll(selector) || []);
  const text = el => (el?.textContent || '').replace(/\s+/g,' ').trim();
  const visible = el => !!el && el.isConnected && !el.closest('[hidden],[inert]') &&
    el.getClientRects().length > 0 && !['hidden','collapse'].includes(getComputedStyle(el).visibility);
  const enabled = el => visible(el) && !el.matches(':disabled,[disabled],[aria-disabled="true"]');
  const arena = () => document.getElementById('asCastleSiege') ||
    document.querySelector('[data-battle-id][data-battle-status],[data-battle-id][data-action-ready]');
  const readCount = str => int((str || '').replace(/[^\d]/g,''));
  const rankList = el => lowerRank(el?.dataset?.rankPick || el?.dataset?.rank || text($(el,'.aw-rank,[data-rank-label]')));
  const hands = root => $$(root,'button[data-hand-slot],button[data-rank-pick],.aw-deck button.aw-card')
    .filter(b => enabled(b) && b.dataset.stocked !== 'false' && rankList(b));
  const buttonSelectors = {
    beam:'button[data-basic],.sg-sun button.sg-action,button[aria-keyshortcuts~="Q"]',
    ultimate:'button[data-ultimate],.sg-moon button.sg-action,button[aria-keyshortcuts~="W"]',
    supply:'button[data-supply],.aw-strike button.aw-primary',
    open:'button[data-screen-button="loadout"],button.sg-gems[data-open-inventory],button.sg-gems',
    close:'button[data-close-loadout],button[aria-label="Вернуться в бой"]',
    restore:'button[data-sk-restore]', batch:'button[data-use-batch]'
  };
  const labelMatches = {
    beam:/^(?:луч\b|луч\s|бесплатный луч|удар SSS|герой SSS · луч|пробуждение SSS · бесплатный луч)/i,
    ultimate:/^ульт[аы](?:\.|\s|$)/i, supply:/^ударить\s*[·×:—-]?\s*\d+\s*[cde](?:\s|$)/i,
    open:/^колода$/i, close:/^вернуться в бой$/i, restore:/^повторить\s+[edc]{3}$/i, batch:/^подготовить серию$/i
  };
  function button(root,kind) {
    const match = el => !/щит|защитить|поставить|ремонт|заплатить/i.test([text(el),el.title,el.getAttribute('aria-label')].join(' '));
    const main=$$(root,buttonSelectors[kind]).find(el=>visible(el)&&match(el));
    if(main) return main;
    return $$(root,'button').find(el=>visible(el) && match(el) &&
      [text(el),el.title,el.getAttribute('aria-label')||''].some(name=>labelMatches[kind].test(name)));
  }
  function stockFromDOM(root) {
    const str=text($(root,'[data-stock],.aw-stock'));
    const obj={};
    for (const m of str.matchAll(/(?:^|[^a-z])([edc])\s*[:×]?\s*([\d ]+)/gi)) obj[m[1].toLowerCase()]=readCount(m[2]);
    return obj;
  }
  function slotsFromDOM(root) {
    const gems=$$(root,'[data-gem]');
    if (quickArena(root)) {
      const selected=$$(root,'[data-war-rank][aria-pressed=true]');
      const r=selected[0]?.dataset.warRank;
      if (!selected.length && gems.every(g=>!g.dataset.rank)) return '';
      return selected.length===1 && stockRanks.includes(r) && gems.length===3 &&
        gems.every(g=>g.dataset.rank===r) ? r.repeat(3) : null;
    }
    if (gems.length===3) return gems.map(el=>lowerRank(el.dataset.rank || text(el))).sort().join('');
    const chips=$$(root,'[data-picker-slots] [data-remove-slot],[data-slots] [data-remove-slot]');
    if (chips.length) return chips.slice(0,3).map(el=>lowerRank(text($(el,'b,.aw-rank')))).sort().join('');
    return null;
  }
  function parseTime(root) {
    const m=text($(root,'[data-clock],.aw-timer strong')).match(/^(\d+):([0-5]\d)$/);
    return m ? +m[1]*60 + +m[2] : null;
  }
  function labelsOf(root) {
    const d=root.dataset, status=text($(root,'[data-status],.aw-state'));
    if (/заверш|окончен|отмен[её]н|расч[её]т итог/i.test(status) || visible($(root,'[data-result]'))) return 'finished';
    return d.battleStatus || (/бой ид[её]т/i.test(status)?'battle':/назначен/i.test(status)?'scheduled':'');
  }
  function weakAt(root,live,at) {
    const w=live?.weak;
    if (w) {
      const elapsed=at-w.first;
      if (elapsed>=0 && elapsed%w.period < w.duration)
        return [w.cycle[Math.floor(elapsed/w.period)%w.cycle.length],w.factor];
      return ['',1];
    }
    const field=$(root,'.cw-elements[data-active=true]:not([hidden]) [data-weak-side=defend]');
    const value=lowerRank(field?.dataset.element);
    if (value && !field.closest('[hidden]')) {
      const percent=text($(root,'[data-weak-clock]')).match(/\+(\d+)%/);
      return [value, 1+(percent ? +percent[1] : 50)/100];
    }
    const mark=hands(root).find(b=>b.classList.contains('cw-boosted'));
    return mark ? [rankList(mark),1.5] : ['',1];
  }
  for(const name of Object.keys(modes))preferences.getItem(configKey+'.'+name);
  let running=false, mode='free', cfg=loadOptions('free'), ui, fight=null;
  let history=[], job=null, pending=null, releaseLock=null, epoch=0, lastClock=null, tickAt=0;
  let nextAction=0, laneDOM=0, lastUlt=0, cadence=1.25, lastShot=0, issued=0;
  let note='', lastMove='Ещё нет действий', fallback='', blockedUntil={}, committed={};
  const waitFor=(key,ms)=>{ blockedUntil[key]=clock()+ms; };
  const blocked=key=>clock()<(blockedUntil[key]||0);
  const activeID=root=>int(root?.dataset.battleId)||routeId||state?.id;

  // Optional inventory cross-check. The user's own account menu supplies
  // the name. Never derive it from a participant, chat message or roster.
  let inventoryCheck=null, checking=false;
  function accountName() {
    const link=document.querySelector('#apAccountModal a[href*="/user/cards/?name="],a.ap-profile-action[href*="/user/cards/?name="]');
    if (link) {
      const url=new URL(link.href,location.href);
      if (url.origin===location.origin && url.pathname==='/user/cards/') return url.searchParams.get('name')?.trim()||'';
    }
    const profile=document.querySelector('#alertsDropdown')?.closest('a[href]');
    const name=profile && new URL(profile.href,location.href).pathname.match(/^\/user\/([^/]+)\/?$/);
    if (name) return decodeURIComponent(name[1]).trim();
    return typeof window.visitor_name==='string'?window.visitor_name.trim():'';
  }
  function cardsURL(name,rank) {
    const url=new URL('/user/cards/',location.origin);
    url.search=new URLSearchParams({name,rank,locked:'0'});
    return url;
  }
  function parseCards(html,name,rank) {
    // Template contents are inert and are never inserted in the live page.
    const template=document.createElement('template');
    template.innerHTML=html;
    const page=template.content;
    const heading=$(page,'h1.ncard__main-title') ||
      $$(page,'h1').find(el=>/^Карточки пользователя/i.test(text(el)));
    const owner=text($(heading,'a'));
    if (!heading || !owner || owner.toLowerCase()!==name.toLowerCase()) return null;
    const rankTab=$(page,'.tabs__item--active[data-rank],[aria-pressed=true][data-rank]');
    const lockTab=$(page,'.tabs__item--active[data-locked],[aria-pressed=true][data-locked]');
    if (lowerRank(rankTab?.dataset.rank)!==rank || lockTab?.dataset.locked!=='0') return null;
    const total=text(heading).match(/\(\s*([0-9][0-9 ]*)\s*шт\.?\s*\)\s*$/i);
    return total?readCount(total[1]):null;
  }
  async function getOpenCount(name,r) {
    const controller=new AbortController(), timeout=setTimeout(()=>controller.abort(),8000);
    try {
      const reply=await fetch(cardsURL(name,r).href,{method:'GET',mode:'same-origin',
        credentials:'same-origin',redirect:'error',cache:'no-store',signal:controller.signal});
      if (!reply.ok || reply.redirected || !reply.headers.get('content-type')?.includes('text/html')) return null;
      return parseCards(await reply.text(),name,r);
    } finally { clearTimeout(timeout); }
  }
  async function verifyStock() {
    if (checking || running || starting) return;
    const name=accountName(), id=activeID(arena());
    if (!id || !name) return setText('[data-verified]','Не вижу «Мои карты». Использую инвентарь боя.');
    const counts={}, base={}, used={e:0,d:0,c:0};
    checking=true;
    const previous=inventoryCheck?.id===id && inventoryCheck.name===name?inventoryCheck:null;
    $(ui,'[data-check-stock]').disabled=$(ui,'[data-toggle]').disabled=true;
    try {
      for (const r of ['c','d','e']) {
        if (id!==activeID(arena()) || name!==accountName()) {
          setText('[data-verified]','Игрок или бой изменился. Повторите сверку.');
          return;
        }
        setText('[data-verified]','Проверяю открытые карты '+r.toUpperCase()+'…');
        base[r]=state?.id===id?state.spent[r]:null;
        try { counts[r]=await getOpenCount(name,r); } catch { counts[r]=null; }
        if (counts[r]==null && r==='c') break;
      }
      if (id!==activeID(arena()) || name!==accountName()) return;
      const labels=['c','d','e'].map(r=>r.toUpperCase()+' '+fmt(counts[r]));
      if (!ranks.some(r=>counts[r]!=null)) {
        setText('[data-verified]','Не удалось проверить открытые карты. Сохранены прежние ограничения.');
        return;
      }
      for (const r of ranks) if (counts[r]==null && previous?.counts[r]!=null) {
        counts[r]=previous.counts[r]; base[r]=previous.base[r]; used[r]=previous.used[r];
      }
      inventoryCheck={id,name,counts,base,used};
      setText('[data-verified]','Открыто при сверке · '+labels.join('  ·  '));
    } finally {
      checking=false;
      $(ui,'[data-check-stock]').disabled=$(ui,'[data-toggle]').disabled=false;
      schedule(0);
    }
  }
  function read(root) {
    const time=clock(), d=root.dataset, ident=activeID(root);
    const live=state && state.id===ident && time-state.seen<=state.stale ? state : null;
    const at=live ? live.at+Math.max(0,time-live.seen) : time;
    const phase=labelsOf(root)||live?.phase;
    const seconds=parseTime(root);
    if (seconds!==lastClock) { lastClock=seconds; tickAt=time; }
    const hpbar=$(root,'[data-core-progress], [data-common-health] [role=progressbar]');
    const hp=live?.hp ?? int(hpbar?.getAttribute('aria-valuenow')) ?? readCount(text($(root,'[data-core-hp]')));
    const maxHP=live?.maxHP ?? int(hpbar?.getAttribute('aria-valuemax')) ?? readCount(text($(root,'[data-core-max]')));
    const left=live?.end ? (live.end-at)/1000 : seconds;
    const duration=live?.duration>0 ? live.duration/1000 : 600;
    const mine=live?.damage ?? readCount(text($(root,'[data-contribution]')));
    const ownCount=live?.actionCount ?? readCount(text($(root,'[data-actions]')));
    const terminal=['cancelled','finished','settling','ended'].includes(phase) ||
      ['finished','cancelled','settling'].includes(live?.phase) || (phase==='battle' && (hp===0 || (live?.end && left<=0)));
    const readyText=text($(root,'[data-ready]')) || text($(root,'[data-quick-status]'));
    const badConnection=$(root,'[data-connection][data-error="true"]') || /проверить действие/i.test(text($(root,'[data-retry]'))) ||
      /нет связи|нужно подтверждение|проверить действие/i.test(readyText);
    const noHeartbeat=seconds!=null && time-tickAt>7000;
    const quick=quickArena(root), enlist=$(root,'[data-enlist]');
    const noHero=live?.noHero || (quick && visible(enlist) && /выбрать SSS/i.test(text(enlist)));
    const verifiedPhase=d.battleMode||live?.mode||(/зачистка/i.test(text($(root,'[data-location-kind]')))?'pve':'');
    const safety = d.mode==='preview' || !ident || (routeId && ident!==routeId) || (state&&state.id!==ident) ? 'Другая или учебная арена' :
      terminal ? 'Бой завершён' :
      verifiedPhase && verifiedPhase!=='pve' || live?.mode && live.mode!=='pve' || d.guarding==='true' || live?.side==='defend' ? 'Только атака PvE' :
      d.spectator==='true' || live?.spectator || /наблюдение/i.test(readyText) ? 'Режим наблюдения' :
      !verifiedPhase ? 'Проверяю режим PvE' :
      phase!=='battle' || live?.phase && live.phase!=='battle' ? 'Ожидание начала боя' :
      live?.joined===false || (visible(enlist) && !noHero) || /выберите .*героя|вступите в бой/i.test(readyText) ? 'Вступите в бой и выберите героя' :
      badConnection ? 'Пауза · проверьте связь и подтверждение на сайте' :
      !live && (noHeartbeat || (seconds==null && d.actionReady==null)) ? 'Ожидание свежих данных' :
      d.arenaVisible==='false' && d.screen!=='loadout' ? 'Вернитесь на арену' : '';
    const current=live;
    const energy=button(root,'ultimate');
    const bar=number($(root,'[data-energy-bar]')?.getAttribute('aria-valuenow'));
    const shown=text($(root,'[data-energy]')).match(/(\d+)\s*%/);
    const charge=bar ?? (energy?.dataset.charged==='true'?100:shown?+shown[1]:
      current?.charge!=null ? 100*current.charge/current.cost : enabled(energy)?100:0);
    const domStock=stockFromDOM(root), stock={}, spent={}, reported={}, open={};
    const inv=inventoryCheck && inventoryCheck.id===ident && inventoryCheck.name===accountName()?inventoryCheck:null;
    const quickStock={}, cooling={};
    const rankDelay=current?.rankDelay || (quick?2000:0);
    for (const r of stockRanks) {
      if (quick) {
        const label=text($(root,'[data-war-rank="'+r+'"] small'));
        const qty=label.match(/^Свободно\s+([\d ]+)$/i);
        if (qty) quickStock[r]=readCount(qty[1]);
      }
      cooling[r]=blocked('rank-'+r) || current?.rankReady[r]>at ||
        !!$(root,'[data-rank-wait][data-rank-pick="'+r+'"]') ||
        new RegExp('^'+r+'\\s*·\\s*[\\d,.]+\\s*с','i').test(text($(root,'[data-supply]')));
      const counts=[domStock[r],current?.counts[r]].filter(Number.isFinite);
      if (quickStock[r]!=null) counts.push(quickStock[r]);
      stock[r]=counts.length ? Math.min(...counts) : null;
      reported[r]=spent[r]=current?.spent[r] ?? null;
      if (quick && r==='b' && spent.b==null && current?.budgetB!=null) spent.b=current.budgetB;
      // A cooldown may be visible before the game's inventory refresh. Never
      // reuse the same allowance even after a quick manual stop and restart.
      const hold=fight===ident && committed[r];
      if (hold) {
        if (spent[r]!=null && hold.floor!=null) spent[r]=Math.max(spent[r],hold.floor);
        if (stock[r]!=null && hold.cap!=null) stock[r]=Math.min(stock[r],hold.cap);
      }
      if (inv?.counts[r]!=null) {
        const delta=inv.base[r]!=null && spent[r]!=null ? spent[r]-inv.base[r] : 0;
        open[r]=Math.max(0,inv.counts[r]-Math.max(delta,inv.used[r]));
        stock[r]=Math.min(stock[r]??Infinity,open[r]);
      }
    }
    const slotsDOM=slotsFromDOM(root);
    const slotsAgree=quick ? slotsDOM!==null : slotsDOM==null || current?.slots==null || slotsDOM===current.slots;
    const slots=slotsDOM ?? (quick ? '' : current?.slots) ?? '';
    const [weak,weakFactor]=weakAt(root,current,at);
    let pressure=1;
    if (current?.start) {
      for (const step of current.pressure) if (at>=current.start+step.after) pressure=step.factor;
    } else {
      const match=text($(root,'[data-arena-note]')).match(/натиск.*?\+(\d+)%/i);
      if (match) pressure=1+Number(match[1])/100;
    }
    const lane=$$(root,'[data-cast-banner] .cw-ult').filter(visible);
    if (lane.some(el=>!el.classList.contains('cw-resolved'))) laneDOM=time+(live?.lock??8000);
    const casting=lane.some(el=>!el.classList.contains('cw-resolved'));
    const laneFree=(!current || at>=laneUntil) && time>=laneDOM && !casting;
    const canUlt=!!energy && slotsAgree && !blocked('ult') && current?.ultAllowed!==false &&
      (left==null || left>(current?.cast??2400)/1000+.45) &&
      (!current?.ultReady || at>=current.ultReady) && (!lastUlt || time-lastUlt>=3000);
    const basic=button(root,'beam');
    const ready=(d.actionReady==='true' || (d.actionReady==null && (/готов к бою/i.test(readyText) || enabled(basic)))) &&
      !/подготовка ульты|откат|запрос|ожидание старта/i.test(readyText) && (!current?.ready || at>=current.ready);
    const batch=!blocked('batch') && !!$(root,'[data-batch-rank],.pw-reserve details select') &&
      !!$(root,'[data-use-batch],.pw-reserve details button') && !!$(root,'[data-batch-quantity],.pw-reserve details input');
    const hand=hands(root).map(rankList);
    const s={time,at,ident,phase,safety,terminal,ready,charge,slots,stock,spent,reported,open,mine,ownCount,
      quick,quickStock,rankDelay,cooling,noHero,
      hp,maxHP,left,duration,weak,weakFactor,canUlt,ultReady:laneFree && enabled(energy) && charge>=100,
      canRefill:!blocked('load') && !!button(root,'open'),laneFree, current, hand,batch,
      awake:basic?.dataset.awake==='true' || at<current?.awakeUntil, beam:noHero?0:current?.beam||240,
      multiplier:pressure*(current && at<buffUntil?current.support:1),power:current?.power||defaultPower,
      maxBatch:current?.maxBatch??bounded($(root,'[data-batch-quantity]')?.max,1,3,3),interval:Math.max((current?.cooldown??1000)/1000,cadence)};
    if (current?.cardsAllowed===false || blocked('cards')) { s.batch=false;s.hand=[]; }
    if (running && !safety && hp!=null && (!history.length || time-history.at(-1).at>=800)) {
      history.push({at:time,hp,mine});
      history=history.filter(item=>time-item.at<=20000);
    }
    s.pace=paceFor(s,history,cfg.margin);
    return s;
  }
  const loadout = root => $(root,'dialog[data-loadout-dialog][open],dialog.sw-loadout-dialog[open],[data-loadout-dialog][open]');
  const anyModal = () => $$(document,'dialog[open],.ui-dialog,[aria-modal="true"]:not([aria-hidden="true"])').find(visible);
  function closeOurDeck() {
    const dialog=job?.dialog;
    job=null;
    if (dialog?.isConnected && dialog.open && enabled(button(dialog,'close'))) button(dialog,'close').click();
  }
  function cancelJob(reason,delay=25000) {
    if (job) waitFor(job.kind==='load'?'load':'batch',delay);
    fallback=reason;
    closeOurDeck();
  }
  function startJob(root,s,move) {
    const opener=button(root,'open');
    if (!enabled(opener) || anyModal()) {
      waitFor(move.kind==='load'?'load':'batch',15000);
      fallback='Колода недоступна';
      return;
    }
    job={...move, start:clock(), dialog:null, changes:0, pages:0, wait:0, triedRecipe:false};
    opener.click();
    if (job) {
      job.dialog=loadout(root);
      if (job.kind==='card' && job.dialog) advanceJob(root,s);
    }
  }
  function advanceJob(root,s) {
    const j=job, dialog=loadout(root);
    if (!j) return;
    if (!dialog || !visible(dialog) || j.dialog && j.dialog!==dialog) {
      if(j.dialog || s.time-j.start>1400) cancelJob('Не удалось открыть колоду');
      return;
    }
    j.dialog=dialog;
    if (s.time-j.start>10000 || j.changes>6) return cancelJob('Не удалось собрать набор вовремя');
    if (j.kind==='card') {
      const select=$(dialog,'[data-batch-rank],.pw-reserve details select');
      const qty=$(dialog,'[data-batch-quantity],.pw-reserve details input[type=number]');
      const details=select?.closest('details');
      if (details) details.open=true;
      const use=button(dialog,'batch');
      if (!enabled(select)||!enabled(qty)||!enabled(use) || !select.options ||
          !Array.from(select.options).some(item=>item.value===j.rank && !item.disabled) ||
          (int(qty.max)!=null && +qty.max<j.count)) return cancelJob('Серии недоступны · перехожу к руке');
      select.value=j.rank;
      qty.value=String(j.count);
      if (select.value!==j.rank || +qty.value!==j.count || qty.validity?.valid===false)
        return cancelJob('Сайт не принял состав серии');
      use.click();
      if (!job) return;
      if (loadout(root)) return cancelJob('Серия не подготовлена');
      job=null;
      if (!selectionOK(root,j)) {
        waitFor('batch',20000);
        fallback='Не подтверждён ранг или размер серии';
      }
      return;
    }

    if (s.quick) {
      const active=effective(s,cfg), r=j.combo[0];
      if (!active.ult || active.combo!==j.combo || !canAffordUlt(s,active)) return cancelJob('Проверьте лимит и ранг ульты');
      const pick=$(dialog,'[data-war-rank="'+r+'"]');
      if (!enabled(pick)) return cancelJob('Выбор ранга недоступен');
      pick.click();
      if (slotsFromDOM(root)!==j.combo) return cancelJob('Ранг ульты не подтверждён');
      closeOurDeck();
      return;
    }
    // Never edit a loadout opened by the user, overwrite a memorized recipe,
    // or accept a different combination. Re-read the slots after each change.
    const title=text($(dialog,'[data-picker-title]'));
    if (title && !/ульт/i.test(title)) return cancelJob('Не распознано окно ульты');
    const slots=slotsFromDOM(root) ?? s.current?.slots;
    if (slots==null) return cancelJob('Не видны ранги ульты');
    if (slots===j.combo) { closeOurDeck(); return; }
    if (s.time<j.wait) return;
    if (j.awaitSlots!=null) {
      if (j.awaitSlots===slots) {
        if (s.time-j.changedAt>3600) cancelJob('Нет подтверждения изменения слотов');
        return;
      }
      j.awaitSlots=null;
    }
    if (!canAffordUlt(s,cfg)) return cancelJob('Не хватает карт для ульты');
    function change(el) {
      if (!enabled(el)) return;
      j.changes++;
      j.awaitSlots=slots;
      j.changedAt=clock();
      j.wait=clock()+250;
      journal.intent(mode,{kind:'slots',combo:j.combo,reason:j.reason},s);
      el.click();
    }
    const restore=button(dialog,'restore');
    const recipe=text(restore).match(/^повторить\s+([cde]{3})$/i)?.[1];
    if (!j.triedRecipe && recipe && cardsOf(recipe)===j.combo && enabled(restore)) {
      j.triedRecipe=true;
      return change(restore);
    }
    // Reserve only what the configured recipe needs, using the site's own
    // picker. No direct requests or guesses about IDs, prices or ownership.
    const required=r=>j.combo.split(r).length-1;
    const have=r=>slots.split(r).length-1;
    const excess=ranks.find(r=>have(r)>required(r));
    const missing=ranks.filter(r=>required(r)>have(r));
    if (!missing.length) return cancelJob('Не распознан резерв');
    const options=$$(dialog,'[data-inventory] button[data-inventory-card],button.sw-inventory-card');
    const pick=options.find(el=>enabled(el) && missing.includes(lowerRank(text($(el,'span > b,b')))));
    if (!pick && slots.length<3) {
      const more=$(dialog,'button[data-more-inventory]');
      if (j.pages>=6 || (s.time-j.start>2200 && !visible(more))) return cancelJob('Сохраните '+j.combo.toUpperCase()+' в «Колоде» через «Запомнить»',60000);
      if (enabled(more) && options.length && j.pageSize!==options.length) {
        j.pageSize=options.length;
        j.pages++;
        j.wait=clock()+550;
        more.click();
      }
      return;
    }
    if (pick && slots.length<3) return change(pick);
    if (excess) {
      const gems=$$(root,'[data-gem]');
      const idx=gems.findIndex(el=>(lowerRank(el.dataset.rank) || lowerRank(text(el)))===excess);
      const remove=$(dialog,'[data-picker-slots] [data-remove-slot="'+idx+'"]');
      if (idx<0 || !remove) return cancelJob('Не удалось проверить слот ульты');
      return change(remove);
    }
    return cancelJob('Нужный состав слотов не подтверждён');
  }

  function selectionOK(root,move) {
    const el=button(root,'supply');
    if (move.count===1 && visible($(root,'[data-clear-copy]')) && !/^серия/i.test(text($(root,'[data-supply-power]')))) return false;
    const shown=text(el).match(/^ударить\s*[·×:—-]?\s*(\d+)\s*([cde])(?:\s|$)/i);
    const sel=$(root,'[data-supply-rank]'), qty=$(root,'[data-quantity]');
    if (sel && lowerRank(sel.value)!==move.rank || qty && +qty.value!==move.count) return false;
    if (shown) return +shown[1]===move.count && lowerRank(shown[2])===move.rank;
    if (!sel || !qty || !el?.hasAttribute('data-supply') || !/^ударить/i.test(text(el))) return false;
    return /^серия/i.test(text($(root,'[data-supply-power]'))) ||
      (move.count===1 && hands(root).some(b=>b.getAttribute('aria-pressed')==='true' && rankList(b)===move.rank));
  }
  function fire(root,s,move,control) {
    if (!running || pending || !enabled(control) || document.hidden || !root.isConnected ||
        s.ident!==fight || anyModal() || clock()<nextAction || root.dataset.actionReady==='false') return;
    const now=clock();
    for (const r of stockRanks) {
      const n=move.kind==='ultimate'?move.combo.split(r).length-1:move.rank===r?move.count:0;
      if (!n) continue;
      if (s.rankDelay) waitFor('rank-'+r,s.rankDelay+(move.kind==='ultimate'?(s.current?.cast??2400):0));
      if (s.open[r]!=null && inventoryCheck) inventoryCheck.used[r]=inventoryCheck.counts[r]-s.open[r]+n;
      committed[r]={floor:s.spent[r]==null ? committed[r]?.floor : s.spent[r]+n,
        cap:s.stock[r]==null ? committed[r]?.cap : Math.max(0,s.stock[r]-n)};
    }
    pending={...move, time:now, countBefore:s.ownCount, readyBefore:s.current?.ready,
      chargeBefore:s.charge, slotsBefore:s.slots, sawCooldown:false};
    nextAction=now+Math.max(300,s.current?.cooldown??1000);
    issued++;
    lastMove=move.reason;
    journal.intent(mode,move,s);
    control.click();
    if (pending && root.dataset.actionReady==='false') pending.sawCooldown=true;
  }
  function beam(root,s,reason) {
    const el=button(root,'beam');
    if (!enabled(el)) { note='Луч SSS пока недоступен'; return; }
    fire(root,s,{kind:'beam',reason:(s.awake?'SSS ×1,5':'SSS')+(reason?' · '+reason:'')},el);
  }
  function play(root,s,move) {
    if (move.kind==='beam') return beam(root,s,move.reason);
    if (move.kind==='load') return startJob(root,s,move);
    if (move.kind==='ultimate') {
      const active=effective(s,cfg);
      if (!active.ult || !s.ultReady || s.slots!==active.combo || !canAffordUlt(s,active) ||
          s.quick && slotsFromDOM(root)!==active.combo) return;
      return fire(root,s,move,button(root,'ultimate'));
    }
    if (available(s,cfg,move.rank)<move.count) return beam(root,s,'Лимит карт');
    if (!selectionOK(root,move)) {
      const card=move.count===1 && hands(root).find(b=>rankList(b)===move.rank);
      if (card) card.click(); // One click selects a hand slot; only the attack button spends it.
      else if (s.batch) return startJob(root,s,move);
    }
    const hit=button(root,'supply');
    if (!selectionOK(root,move) || !enabled(hit)) {
      waitFor(move.count>1?'batch':'cards',6500);
      fallback='Не подтверждена карта · временно SSS';
      return beam(root,s,'Проверка карты');
    }
    fire(root,s,move,hit);
  }
  function waitForGame(root,s) {
    const p=pending;
    if (!p) return false;
    const age=s.time-p.time;
    const readyMoved=s.current?.ready!=null && p.readyBefore!=null && s.current.ready>p.readyBefore;
    const countMoved=p.countBefore!=null && s.ownCount>p.countBefore;
    const cooldown=/откат|подготовка ульты/i.test(text($(root,'[data-ready]')));
    const casting=p.kind==='ultimate' && (s.charge<p.chargeBefore || s.slots!==p.slotsBefore ||
      s.current?.ultReady>s.at || /подготовка ульты/i.test(text($(root,'[data-ready]'))));
    if (!s.ready && !s.safety) p.sawCooldown=true;
    if (casting || readyMoved || countMoved || cooldown || (p.sawCooldown && s.ready && !s.current && age>=800)) {
      if (p.kind==='ultimate') {
        lastUlt=s.time;
        laneDOM=Math.max(laneDOM,p.time+(s.current?.cast??2400)+(s.current?.lock??8000));
      } else {
        if (lastShot && p.time-lastShot>=700 && p.time-lastShot<4000)
          cadence=0.75*cadence+0.25*(p.time-lastShot)/1000;
        lastShot=p.time;
      }
      pending=null;
      return false;
    }
    if (age>4000 && s.ready && !s.safety) {
      if (p.kind==='ultimate') {
        waitFor('ult',8500);
        fallback='Ульта не подтверждена · жду освобождения линии';
      } else if (p.kind==='card') {
        waitFor('cards',15000);
        fallback='Расход не подтверждён · временно SSS';
      } else {
        stop('Нет подтверждения луча · проверьте бой');
        return true;
      }
      pending=null;
      return false;
    }
    note='Жду подтверждения · '+p.reason;
    return true;
  }
  let starting=false, timer=0;
  function stop(reason='Остановлено вручную') {
    if(running)journal.mark(mode,'stop',{reason});
    running=starting=false;
    ++epoch;
    const release=releaseLock;
    releaseLock=null;
    release?.();
    pending=null;
    note=reason;
    closeOurDeck();
    if (ui) render(null);
  }
  function start() {
    const root=arena(), id=activeID(root);
    if (!root || !id || !saveOptions()) return;
    if (running || starting || checking) return;
    const s=read(root);
    if (s.safety || document.hidden || anyModal()) {
      note=s.safety || 'Вернитесь на арену и закройте окна';
      return render(s);
    }
    const token=++epoch;
    starting=true;
    function begin() {
      if (token!==epoch) return;
      if (fight!==id) {
        committed={};
        blockedUntil={};
        nextAction=0;
        lastUlt=0;
      }
      fight=id;
      starting=false;
      autoStart.cancel();
      running=true;
      journal.fromDOM(s);
      const selected=effective(s,cfg);
      journal.mark(mode,'start',{combo:selected.ult?selected.combo:'',reason:selected.ult?'Ульта '+selected.combo.toUpperCase():'Без ульты'});
      history=[];
      cadence=1.25;
      lastShot=issued=0;
      fallback='';
      lastMove='Ещё нет действий';
      note='Проверяю арену';
      render(s);
      schedule(0);
    }
    if (navigator.locks?.request) {
      navigator.locks.request(configKey+'.battle.'+id,{ifAvailable:true},lock=>{
        if (token!==epoch) return;
        if (!lock) return stop('Автобой уже запущен в другой вкладке');
        return new Promise(resolve=>{ releaseLock=resolve; begin(); });
      }).catch(()=>{ if (token===epoch) stop('Не удалось проверить другие вкладки'); });
    } else begin();
  }
  function step(root,s) {
    if (fight!==s.ident || s.terminal) return stop(s.terminal?'Бой завершён':'Арена сменилась');
    if (s.safety) {
      if (job && s.time-job.start>10000) cancelJob('Подготовка прервана');
      note=s.safety;
      return;
    }
    if (job) {
      note='Колода · '+job.reason;
      return advanceJob(root,s);
    }
    if ((root.dataset.screen && root.dataset.screen!=='battle') || anyModal()) {
      note='Пауза · вернитесь на арену';
      return;
    }
    if (waitForGame(root,s)) return;
    if (!s.ready || s.time<nextAction) {
      note='Жду готовности · '+(text($(root,'[data-ready]')) || 'откат').slice(0,48);
      return;
    }
    const move=decide(s,mode,cfg);
    note=move.reason;
    play(root,s,move);
  }
  function schedule(ms) {
    clearTimeout(timer);
    timer=setTimeout(loop,ms);
  }
  function loop() {
    try {
      if (document.hidden) return;
      const root=arena();
      if (!root) {
        if (running || starting) stop('Арена закрыта');
        return;
      }
      if (!ui) mount();
      const s=read(root);
      journal.fromDOM(s);
      autoStart.tick(root,s);
      if (running) step(root,s);
      render(s);
    } catch (err) {
      if (running || starting) stop('Разметка изменилась · проверьте арену');
      else if (ui) $(ui,'[data-status]').textContent='Не удалось прочитать арену';
    } finally {
      const untilReady=nextAction-clock();
      schedule(document.hidden?1500:running?(untilReady>0?Math.min(125,untilReady+2):125):950);
    }
  }
  window.addEventListener('pagehide',()=>{ stop('Страница закрыта'); clearTimeout(timer); });
  window.addEventListener('pageshow',()=>schedule(0));
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden) {
      if (running) {
        note='Пауза · вкладка скрыта';
        history=[];
        if (job) cancelJob('Колода закрыта при смене вкладки',3500);
      }
    } else {
      tickAt=clock();
      if (running) nextAction=Math.max(nextAction,clock()+700);
      schedule(30);
    }
  });
  document.addEventListener('pointerdown',event=>{
    if(event.isTrusted && arena()?.contains(event.target))journal.manual();
  },true);
  document.addEventListener('keydown',event=>{
    if(event.isTrusted && /^(Key[QWASD]|Digit[123])$/.test(event.code))journal.manual();
    if(event.key==='Escape' && autoStart.armed())autoStart.cancel();
    if (!(running || starting)) return;
    if (event.key==='Escape') return stop();
    if (event.isTrusted && !event.ctrlKey && !event.altKey && !event.metaKey &&
        /^(Key[QWASD]|Digit[123])$/.test(event.code) && !event.target.closest?.('input,textarea,[contenteditable]'))
      stop('Передано ручное управление');
  },true);
  document.addEventListener('pointerdown',event=>{
    if (!event.isTrusted || !running || !arena()?.contains(event.target)) return;
    if (event.target.closest('button,input,select,[role=button]')) {
      // Do not close a dialog the player is now using.
      job=null;
      stop('Передано ручное управление');
    }
  },true);

  function setText(selector,value) {
    const el=$(ui,selector);
    if (el.textContent!==value) el.textContent=value;
  }
  function updateOptions() {
    for (const el of $$(ui,'[data-mode]')) el.setAttribute('aria-pressed',String(el.dataset.mode===mode));
    for (const row of $$(ui,'[data-for]')) row.hidden=!row.dataset.for.split(' ').includes(mode);
    for (const el of $$(ui,'[data-opt]')) {
      const val=cfg[el.dataset.opt];
      if (el.type==='checkbox') el.checked=val;
      else el.value=String(val);
    }
    for (const el of $$(ui,'[data-rank]')) el.value=cfg[el.dataset.field][el.dataset.rank]??'';
    updateWarning();
  }
  let displayedQuick=null;
  function updateWarning(quick=quickArena(arena())) {
    displayedQuick=quick;
    for (const el of $$(ui,'[data-legacy]')) el.hidden=quick;
    for (const el of $$(ui,'[data-modern]')) el.hidden=!quick;
    for (const el of $$(ui,'[data-b-only]')) el.hidden=!quick;
    $(ui,'[data-opt=refill]').disabled=!cfg.ult;
    $(ui,'[data-opt=combo]').disabled=!cfg.ult;
    const paid=mode!=='free' || cfg.weakOnly;
    const info=mode==='free' ? (cfg.weakOnly?'SSS и одиночные карты по слабости.':'Бесплатный луч SSS.') :
      mode==='pace' ? 'При отставании повышает ранг и расход. При опережении бьёт SSS.' :
      cfg.batch?'Сильнейший удар, до 3 карт за раз.':'До 1 карты за удар.';
    const ult=quick ? (cfg.quickCombo==='off'?' Ульта выключена. CDE в этом бою нет.':
      ' Ульта спишет 3 случайные свободные карты '+cfg.quickCombo[0].toUpperCase()+'. Подмены ранга нет.') :
      cfg.ult ? (cfg.combo==='cde'?' Ульта тратит по 1 C, D и E.':' Ульта тратит 3 C.') :
      paid?' Ульта выключена.':' Расход карт отключён.';
    setText('[data-hint]',info+ult);
  }
  function saveOptions() {
    for (const el of $$(ui,'input[type=number]')) {
      if (!el.checkValidity() || (el.value!=='' && int(el.value)==null)) {
        const details=el.closest('details');
        if (details) details.open=true;
        el.reportValidity();
        return false;
      }
    }
    for (const el of $$(ui,'[data-opt]')) {
      const key=el.dataset.opt;
      cfg[key]=el.type==='checkbox'?el.checked:key==='margin'?bounded(el.value,0,90,15):el.value;
    }
    if (mode==='free' || cfg.combo!=='ccc') cfg.combo='cde';
    for (const el of $$(ui,'[data-rank]')) {
      cfg[el.dataset.field][el.dataset.rank]=int(el.value)??(el.dataset.field==='limit'?null:0);
    }
    // B has to be selected again in a new battle.
    const stored=cfg.quickCombo==='bbb'?{...cfg,quickCombo:'off'}:cfg;
    try { preferences.setItem(configKey+'.'+mode,JSON.stringify(stored)); } catch { /* session only */ }
    updateWarning();
    return true;
  }
  function render(s) {
    const busy=running||starting;
    $(ui,'fieldset').disabled=busy;
    $(ui,'section').dataset.running=String(busy);
    setText('[data-toggle]',busy?'Стоп':'Старт');
    setText('[data-title]',busy?modes[mode]+' · '+issued:'Астра · Автобой');
    setText('[data-status]',running?(note||'Идёт бой'):starting?'Проверяю вкладки':s?.safety||note||'Ручной запуск · Esc для остановки');
    setText('[data-last]',lastMove);
    if (!s) return;
    if (displayedQuick!==s.quick) updateWarning(s.quick);
    const active=effective(s,cfg);
    const weak=s.weak?'  ·  +'+fmt((s.weakFactor-1)*100)+'% '+s.weak.toUpperCase():'';
    setText('[data-energy-info]',fmt(s.charge)+'%  ·  '+s.slots.toUpperCase().padEnd(3,'–')+weak);
    const pace=s.pace;
    setText('[data-rate]',pace?'Клуб '+fmt(pace.team)+' / нужно '+fmt(pace.goal)+' ед/с':'Жду здоровья и таймера');
    for (const r of stockRanks) setText('[data-count='+r+']',fmt(s.stock[r])+' / '+fmt(s.reported[r]));
    if (s.quick && s.reported.b==null && s.spent.b!=null) setText('[data-count=b]',fmt(s.stock.b)+' / ≈'+fmt(s.spent.b));
    const missing=(s.quick?stockRanks:ranks).some(r=>cfg.limit[r]!=null && s.spent[r]==null);
    if (!Object.keys(blockedUntil).some(blocked)) fallback='';
    const why=missing?'Без счётчика расхода ранги с лимитом закрыты.':
      s.noHero && mode==='free' && !active.ult && !cfg.weakOnly?'Для бесплатного луча выберите SSS.':
      active.ult && !active.refill && active.combo!==s.slots?'Подготовьте '+active.combo.toUpperCase()+' в «Колоде».':
      active.ult && s.quick && s.cooling[active.combo[0]]?'Жду отката ранга '+active.combo[0].toUpperCase()+'.':
      active.ult && s.charge>=85 && !canAffordUlt(s,active)?'На '+active.combo.toUpperCase()+' не хватает доступных карт.':
      active.ult && !s.laneFree?'Линия ульты занята. Обычные удары продолжаются.':'';
    setText('[data-fallback]',fallback||why);
  }
  function mount() {
    const host=document.createElement('div');
    host.id='astra-autobattle';
    ui=host.attachShadow({mode:'open'});
    ui.innerHTML='<style>'+
      ':host{all:initial;position:fixed;right:12px;top:76px;width:min(320px,calc(100vw - 24px));z-index:2147483600;color-scheme:dark;'+
      'font:13px/1.45 system-ui,Segoe UI,sans-serif;color:#edf3fa;text-align:left}*{box-sizing:border-box}'+
      '[hidden],:empty[data-fallback]{display:none!important}section{border-radius:16px;background:#131c2a;border:1px solid #36465d;'+
      'box-shadow:0 12px 36px #0006;overflow:auto;max-height:calc(100dvh - 88px);overscroll-behavior:contain}'+
      'header,.line{display:flex;align-items:center;justify-content:space-between;gap:7px}header{position:sticky;top:0;padding:10px 12px;'+
      'background:#1a2739;z-index:1}header strong{font-size:14px;flex:1}header strong:before{content:"";display:inline-block;width:8px;'+
      'height:8px;border-radius:50%;background:#8596ae;margin-right:8px}section[data-running=true] strong:before{background:#65e4c7}'+
      'button,input,select{font:inherit;color:inherit;accent-color:#64e4c7}button,select,input[type=number]{border-radius:8px;border:1px solid #394a62;'+
      'background:#1c2a3e;padding:5px 7px}button,summary,label,select{cursor:pointer}button{font-weight:600}button:enabled:hover{filter:brightness(1.18)}'+
      'button[data-toggle]{min-width:70px;background:#78e6c9;color:#102d29;border-color:transparent}section[data-running=true] [data-toggle]{background:#ffad9e;color:#481e20}'+
      '[data-fold]{width:30px}main{padding:0 12px 11px}fieldset{padding:0;border:0;margin:0;min-width:0}fieldset:disabled{opacity:.7}'+
      'nav{display:grid;grid-template-columns:1fr 1fr 1fr;gap:4px;margin:10px 0}nav button{font-size:12px;padding:7px 2px}'+
      '[aria-pressed=true]{color:#9af1d9;background:#16433e;border-color:#3b8876}label{display:flex;gap:7px;align-items:center;margin:7px 0}'+
      'input[type=checkbox]{width:15px;height:15px;margin:0;flex:none}input[type=number]{min-width:0;width:65px;padding:4px}'+
      'p,small{display:block;color:#b5c4d9;font-size:12px;margin:6px 0}p[data-hint]{border-left:2px solid #64ccb3;padding-left:8px;margin:10px 0}'+
      'summary{color:#9af1d9;margin:9px 0}.grid{display:grid;grid-template-columns:20px 1fr 66px 66px;gap:6px;align-items:center;font-size:12px}'+
      'footer{border-top:1px solid #35445a;padding-top:8px}b{font-variant-numeric:tabular-nums}[data-energy-info]{color:#95d9ff}'+
      '[data-status]{padding:8px 12px;background:#101824;overflow-wrap:anywhere;color:#abefdd;font-size:12px}'+
      '[data-fallback]{color:#ffce8b} @media(max-width:480px){:host{top:auto;bottom:10px}section{max-height:80dvh}}'+
      '</style><section><header><strong data-title>Астра · Автобой</strong>'+
      '<button data-toggle>Старт</button><button data-fold aria-expanded="true" aria-label="Свернуть">−</button></header>'+
      '<div data-status role="status"></div><main><fieldset><nav>'+
      Object.entries(modes).map(([id,name])=>'<button data-mode="'+id+'">'+name+'</button>').join('')+'</nav>'+
      '<p data-hint></p><label data-modern hidden>Ульта <select data-opt="quickCombo" aria-label="Ранг ульты">'+
      '<option value="off">Выключена</option><option value="eee">E × 3</option><option value="ddd">D × 3</option>'+
      '<option value="ccc">C × 3</option><option value="bbb">B × 3 · до перезагрузки</option></select></label>'+
      '<div class="line" data-legacy><label><input type="checkbox" data-opt="ult">Ульта <span data-for="free">CDE</span></label>'+
      '<select data-opt="combo" data-for="max pace" aria-label="Состав ульты"><option value="cde">CDE · поддержка</option><option value="ccc">CCC · урон</option></select></div>'+
      '<label data-legacy><input type="checkbox" data-opt="refill">Подбирать и заменять слоты ульты</label>'+
      '<label data-for="free"><input type="checkbox" data-opt="weakOnly">Одна карта по активной слабости</label>'+
      '<label data-for="pace max"><input type="checkbox" data-opt="batch">Серии до трёх карт</label>'+
      '<label data-for="max"><input type="checkbox" data-opt="weakFirst">Сначала ранг со слабостью</label>'+
      '<label class="line" data-for="pace">Запас времени, сек.<input type="number" data-opt="margin" min="0" max="90" required></label>'+
      '<details><summary>Лимиты и остатки карт</summary><div class="grid"><span></span><span>Есть / ушло</span><span>Лимит</span><span>Оставить</span>'+
      stockRanks.slice().reverse().map(r=>'<b'+(r==='b'?' data-b-only':'')+'>'+r.toUpperCase()+'</b><span '+(r==='b'?'data-b-only ':'')+'data-count="'+r+'"></span>'+
        ['limit','keep'].map(f=>'<input '+(r==='b'?'data-b-only ':'')+'type="number" aria-label="'+(f==='limit'?'Лимит ':'Оставить ')+r.toUpperCase()+
          '" data-rank="'+r+'" data-field="'+f+'" min="0" placeholder="'+(f==='limit'?'∞':'0')+'">').join('')).join('')+
      '</div><small>Лимит на весь бой, включая ульты и ручные удары. Пусто — без лимита, 0 запрещает ранг. «Оставить» задаёт неприкосновенный остаток.</small>'+
      '<button data-check-stock>Сверить открытые C, D, E</button>'+
      '<small data-verified>По желанию до старта. Проверяет «Мои карты» и берёт меньший остаток.</small></details></fieldset>'+
      '<footer><div class="line"><span>Заряд и слоты</span><b data-energy-info></b></div><p data-rate data-for="pace"></p>'+
      '<p data-last></p><small data-fallback></small><small>Чтобы изменить настройки, остановите автобой.</small></footer></main></section>';
    document.body.append(host);
    services.attach(ui);
    autoStart.attach();
    updateOptions();
    $(ui,'fieldset').addEventListener('change',saveOptions);
    $(ui,'[data-check-stock]').onclick=verifyStock;
    $(ui,'[data-toggle]').onclick=()=>running||starting?stop():start();
    $(ui,'[data-fold]').onclick=event=>{
      const main=$(ui,'main');
      main.hidden=!main.hidden;
      event.currentTarget.textContent=main.hidden?'+':'−';
      event.currentTarget.setAttribute('aria-expanded',String(!main.hidden));
      event.currentTarget.setAttribute('aria-label',main.hidden?'Развернуть':'Свернуть');
    };
    for (const b of $$(ui,'[data-mode]')) b.onclick=()=>{
      if (running || starting || !saveOptions()) return;
      mode=b.dataset.mode;
      autoStart.changedMode();
      cfg=loadOptions(mode);
      note='';
      updateOptions();
      render(read(arena()));
    };
    render(null);
  }
  if (document.readyState==='loading') document.addEventListener('DOMContentLoaded',()=>schedule(0),{once:true});
  else schedule(0);
})();
