// ==UserScript==
// @name         AnimeSSS — Астра · Автобой PvE
// @namespace    https://animesss.tv/
// @version      1.13.0
// @description  Автобой PvE и PvP. В командном бою передаёт роль и темп через Cloudflare. При первом входе на каждой версии отправляет в Discord ник, клуб, сайт, версию, IP, страну и User-Agent. Журнал и счёт PvP уходят в Cloudflare после боя.
// @homepageURL  https://github.com/Grizordin/Astra
// @supportURL   https://github.com/Grizordin/Astra/issues
// @updateURL    https://raw.githubusercontent.com/Grizordin/Astra/main/AnimeSSS_astra_autobattle.meta.js
// @downloadURL  https://raw.githubusercontent.com/Grizordin/Astra/main/AnimeSSS_astra_autobattle.user.js
// @match        https://animesss.tv/*
// @match        https://animesss.com/*
// @run-at       document-start
// @connect      animesss-astra-logs.inaricyn69.workers.dev
// @connect      raw.githubusercontent.com
// @connect      animesss-astra-team.inaricyn69.workers.dev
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
  const practice=query.get('cw_dummy')==='1';
  const onRange=root=>practice && root?.dataset.battleId==='0' && root.hasAttribute('data-range-on') &&
    !!root.querySelector('[data-range-total]');
  if (self!==top || !['animesss.tv','animesss.com'].includes(location.hostname) || (query.has('cw_lab') || !practice && query.get('cw_preview')==='1')) return;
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
      return parts.length ? num(parts.reduce((a,b) => a+b,0)) : num(d.crystal_loss);
    }
    // The report endpoint accepts a short explanation. Only include numerical
    // effects from the player's own receipt, never names or free-form game text.
    function effect(d,meta) {
      if (d.guard || meta.guard) return 'Щит'+(num(d.amount)!=null?' +'+num(d.amount):'');
      if (num(d.crystal_loss)!=null || num(d.crystal_blocked)!=null)
        return 'Кристалл −'+(num(d.crystal_loss)??'?')+' · блок '+(num(d.crystal_blocked)??'?')+
          (num(d.shield_pierced)?' · пробивание '+num(d.shield_pierced):'')+
          (num(d.perfect_block)?' · парирование '+num(d.perfect_block):'')+
          (num(d.rush_pct)?' · натиск +'+num(d.rush_pct)+'%':'');
      return d.contest?'За преимущество':'';
    }
    function details(...labels) {
      const pieces=labels.filter(Boolean).flatMap(x=>x.split(' | '));
      const fact=x=>/^(Щит(?: \+\d+)?$|Кристалл −|За преимущество$)/.test(x);
      const result=pieces.find(x=>fact(x) && x!=='Щит') || pieces.find(fact);
      const note=pieces.find(x=>!fact(x));
      return [result,note].filter(Boolean).join(' | ').slice(0,100);
    }
    const key = (battle, ts, kind) => 'b'+battle+':'+ts+':'+kind;
    function make(battle, ts, kind, d, meta, method, eventId, castId) {
      if(kind==='shield' || kind==='ultimate' && num(d.amount)!=null && !d.target)d={...d,guard:true};
      const r = rank(d.rank) || rank(meta.rank);
      const spent = num(d.spent) ?? num(meta.qty) ?? 0;
      const combo = recipe(meta.combo) || recipe(d.combo) ||
        (d.combo === 'support' ? 'cde' : d.combo === 'focus' && r ? r.repeat(3) : '');
      return {
        id:key(battle,ts,kind), ts, kind, mode:modes.includes(meta.mode) ? meta.mode : 'unknown',
        method, rank:r, qty:kind === 'cast' || spent > 3 ? 0 : spent, combo,
        damage:!d.guard && !meta.guard && (kind === 'hit' || kind === 'ultimate') ? damage(d) : null,
        power:(d.guard||meta.guard?num(d.amount):null)??num(d.power), energy:num(meta.energy) ?? num(d.energy),
        weak:num(d.weakness_bps) && r ? r : rank(meta.weak),
        bonus:num(d.weakness_bps) ?? num(d.bonus_bps), reason:details(effect(d,meta),reason(meta.reason)),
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
        const kind = event.kind === 'set_hero' ? 'hero' : event.kind==='hit' && event.data?.guard?'shield':event.kind;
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
        ['basic','supply','supply_card'].includes(method) ? (d.guard || meta.guard ? 'shield' : 'hit') : method;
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
      for (const k of ['weak','combo']) result[k] = meta[k] || other[k];
      result.reason=details(meta.reason,other.reason);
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
          row.reason = details(row.reason,cast.reason);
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
    let auto=null, latest=null, human=0, drift=0, disabled=false, lastDiag='', diagAt=0, diagSerial=0;
    const greatest=(a,b)=>nn(b)==null?a:nn(a)==null?nn(b):Math.max(a,b);
    const traceKey=(id,nick)=>header+id+':'+encodeURIComponent(nick.toLowerCase());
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
        const oldPages=active.pages;
        rows=combined;
        active.pages=Math.ceil(rows.length/size);
        active.count=rows.length;
        for(let i=active.pages;i<oldPages;i++)del(page(active.session.id,i));
      }
      if(dirty || !active.saved){
        active.writer=owner; active.serial++; active.saved=true;
        put(storage,active);
      }
    }
    function chooseIdentity(){
      const info=identity()||{};
      const nick=String(info.nick||'').trim().replace(/[\u0000-\u001f\u007f<>@]/g,'').slice(0,80);
      const clubId=String(snap?.clubId||info.clubId||'unknown');
      return {nick,clubId:/^\d{1,16}$/.test(clubId)?clubId:'unknown'};
    }
    function restore(){
      if(!snap || !snap.battleId || !snap.endAt)return false;
      const user=chooseIdentity();
      if(!user.nick)return false;
      const k=traceKey(snap.battleId,user.nick);
      if(k!==storage){
        if(storage){armed=false;latest=auto=null;human=0;}
        storage=k;
        active=get(k); rows=active&&!active.sealed?readRows(active):[];
      }
      if(!active && armed && !snap.outcome){
        active={since:publicReport?snap.at:0,baseline:{count:nn(snap.actionCount),damage:nn(snap.damage)},
          session:{id:crypto.randomUUID(),battleId:snap.battleId,...user,host:location.hostname,
          version,startedAt:snap.start,endAt:snap.endAt,finishedAt:0,outcome:'',
          damage:null,actionCount:null,spent:{c:null,d:null,e:null}},pages:0,count:0,
          cursor:0,failures:0,next:0,sealed:false,due:snap.deadline,serial:0};
      }
      if(!active||active.sealed)return false;
      return true;
    }
    function update(incoming=[]){
      if(!restore())return;
      // A second tab can have saved a fresher version while this one was hidden.
      const disk=get(storage);
      if(disk?.session.id===active.session.id && disk.serial>active.serial){
        if(disk.sealed)return;
        active=disk;rows=readRows(disk);
      }
      const s=active.session;
      if(active.sealed)return;
      const before=JSON.stringify([s,active.spentAt]);
      const user=chooseIdentity();
      if(s.clubId==='unknown')s.clubId=user.clubId;
      s.damage=greatest(s.damage,snap.damage);
      s.actionCount=greatest(s.actionCount,snap.actionCount);
      for(const r of ['c','d','e'])s.spent[r]=greatest(s.spent[r],snap.spent?.[r]);
      if(!snap.dom && nn(snap.actionCount)!=null){
        active.spentAt??={};
        for(const r of ['c','d','e'])if(nn(snap.spent?.[r])!=null)
          active.spentAt[r]=greatest(active.spentAt[r],snap.actionCount);
      }
      if(snap.outcome && !snap.dom && s.outcome==='ended')s.outcome=snap.outcome;
      if(snap.outcome && !s.outcome){
        s.outcome=snap.outcome; s.finishedAt=Math.max(s.startedAt,snap.at);
        // DOM can show the result before the last private state (including spent cards).
        active.due=now()+(snap.dom?25000:9000);
        later(active.due-now()+500);
      }else if(!s.outcome && s.endAt!==snap.endAt){
        s.endAt=snap.endAt;active.due=snap.deadline;
      }
      const changed=before!==JSON.stringify([s,active.spentAt]);
      if(changed || incoming.length || !active.saved)persist(incoming,changed);
    }
    function handleSnapshot(next,incoming){
      if(snap && snap.battleId===next.battleId){
        if((next.at<snap.at && !(snap.dom && !next.dom && next.outcome)) || (snap.outcome&&!next.outcome))return;
      }else if(snap){
        armed=false;storage='';active=null;rows=[];auto=latest=null;human=0;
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
    let lastBoard=null;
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
      const pvp=b.mode==='pvp';
      if(!nn(b.id) || v.spectator || v.joined===false ||
         (pvp ? v.joined!==true || !['attack','defend'].includes(v.side) : b.mode!=='pve'||v.side==='defend'))return;
      const outcome=terminal.includes(b.status)?b.status:'';
      if(!outcome && b.status!=='battle')return;
      const endAt=nn(b.ends_at_ms)||snap?.endAt;
      if(!endAt)return;
      const next={battleId:+b.id,at,start:nn(b.starts_at_ms)||snap?.start||at,endAt,outcome,
        deadline:now()+Math.max(0,endAt-at)+15000,clubId:nn(v.club_id),damage:nn(v.damage),
        actionCount:nn(v.action_count),spent:{c:nn(v.spent_c),d:nn(v.spent_d),e:nn(v.spent_e)}};
      const incoming=fmt.fromState(data);
      if(pvp && (!snap || snap.battleId!==+b.id || at>=snap.at) &&
         (!lastBoard || lastBoard.id!==+b.id || at-lastBoard.at>=15000 || (outcome && !lastBoard.outcome))){
        const values=[b.attack_hp,b.hp,...[0,1].map(i=>Array.isArray(data.lanes)?data.lanes.find(x=>x?.id===i)?.shield:null),
          data.teams?.attack?.total_damage,data.teams?.defend?.total_damage].map(n=>nn(n)??'-');
        const label=(b.invasion?'Вторжение':'PvP '+v.side)+' · HP '+values.slice(0,2).join('/')+' · щит '+values.slice(2,4).join('/')+
          ' · урон '+values.slice(4).join('/')+(outcome?' · итог':'');
        next.board={id:'m:'+at+':board',ts:at,kind:'attempt',mode:'unknown',
          method:'unknown',qty:0,reason:label.slice(0,100)};
        // Cumulative viewer counter. Never sum these snapshots or treat the enemy's
        // crystal_blocked as this player's protection.
        const blocked=nn(v.shield_blocked);
        if(blocked!=null){
          next.ward={id:'m:'+at+':ward',ts:at,kind:'attempt',mode:'unknown',method:'unknown',qty:0,
            reason:('Поглощено мной всего '+blocked+' · урон '+(nn(v.damage)??'-')+' · натиск '+(nn(b.rush_pct)??0)+'%').slice(0,100)};
        }
        if(active && !active.sealed && active.session.battleId===+b.id){
          if(next.ward && (lastBoard?.blocked!==blocked || outcome))incoming.push(next.ward);
          if(lastBoard?.label!==label)incoming.push(next.board);
          lastBoard={id:+b.id,at,outcome,label,blocked};
        }
      }
      if(snap?.battleId===+b.id && (at<snap.at || snap.outcome && !outcome)){
        // Delayed batches may fill a gap even when their aggregate state is obsolete.
        if(active && !active.sealed && incoming.length && chooseIdentity().nick===active.session.nick)
          persist(incoming);
      }
      handleSnapshot(next,incoming);
      if(!publicReport && !active && snap===next)next.recent=incoming;
    }
    function backfill(battleId,viewerId,events){
      if(!active || active.sealed || active.session.battleId!==battleId ||
         !viewerId || !Array.isArray(events) || !events.length || chooseIdentity().nick!==active.session.nick)return;
      const own=fmt.fromState({battle:{id:battleId},viewer:{user_id:viewerId},events});
      if(own.length)persist(own);
    }
    function receiptAmount(){
      const receipt=document.querySelector('#asCastleSiege [data-receipt-text]')?.textContent||'';
      const match=receipt.match(/^Сервер подтвердил:\s*(?:(?:Удар|Дракон клуба|Луч пробуждения)\s*·\s*)?([\d\s]+)\s+урона(?:\s|$)/i)
        || receipt.match(/^Сервер подтвердил:\s*За преимущество\s*\+([\d\s]+)·/i)
        || (!/щит поглотил|пробивание/i.test(receipt) && receipt.match(/^Сервер подтвердил:\s*Кристалл\s*[−-]\s*([\d\s]+)\s*HP\b/i));
      return match?nn(match[1].replace(/\s/g,'')):null;
    }
    // Track personal counters separately from server events. Never derive card
    // spend or invent hits by dividing an aggregate change across several actions.
    let lastConfirmed=null;
    function screenDelta(s,at){
      if(!active || active.sealed || active.session.battleId!==s.ident || chooseIdentity().nick!==active.session.nick)return [];
      const prev=active.session, n=nn(s.ownCount), dmg=nn(s.mine);
      if(n==null || dmg==null || prev.actionCount==null || prev.damage==null ||
         n<prev.actionCount || dmg<prev.damage || n===prev.actionCount && dmg===prev.damage)return [];
      const step=n-prev.actionCount, amount=dmg-prev.damage;
      const m=latest, related=step===1 && m && !m.logged && m.before===prev.actionCount &&
        m.damageBefore===prev.damage && m.until>=now() && !human && ['beam','card'].includes(m.kind);
      // Parse only the number in the site's own confirmation. No free text is stored.
      // The game leaves an identical receipt untouched. Require an unbroken
      // sequence of confirmed totals and a fresh ready -> cooldown transition.
      const repeated=m?.wasReady && s.personalCooldown && lastConfirmed?.id===prev.id &&
        lastConfirmed.n===prev.actionCount && lastConfirmed.dmg===prev.damage && lastConfirmed.amount===amount;
      const confirmed=!!related && !s.guarding && amount>0 && receiptAmount()===amount &&
        (m.priorReceipt!==amount || !!repeated);
      lastConfirmed=confirmed?{id:prev.id,n,dmg,amount}:null;
      const label='Экран · №'+n+' · +'+step+' действ. · +'+amount+' урона';
      if(related)m.traced=true;
      return [{id:'m:'+n+':'+dmg+':screen',ts:at,kind:'attempt',mode:related?m.mode:'unknown',
        method:related?(m.kind==='beam'?'basic':'supply'):'unknown',
        rank:related?m.rank:'',qty:related?m.qty:0,energy:related?m.energy:null,
        reason:(label+(related?' · '+m.reason:'')).slice(0,100),screen:{n,dmg,amount,confirmed}}];
    }
    function fromDOM(s){
      if(!battle || !s || !s.ident || s.current || s.safety&&!s.terminal)return;
      const at=now()+drift;
      if(!snap && s.terminal){
        // F5 can land directly on the result page. Only finish a prior session.
        const nick=chooseIdentity().nick;
        const h=nick && get(traceKey(s.ident,nick));
        if(!h || h.sealed || h.session.outcome)return;
        handleSnapshot({battleId:s.ident,at,start:h.session.startedAt,endAt:h.session.endAt,
          deadline:now()+20000,outcome:'ended',dom:true,damage:nn(s.mine),actionCount:nn(s.ownCount)},[]);
        return;
      }
      if(snap?.battleId===s.ident && (snap.outcome || (!s.terminal && snap.endAt))){
        if(!snap.outcome && active && (s.mine!=null && s.mine>(snap.damage??-1) || s.ownCount!=null && s.ownCount>(snap.actionCount??-1))){
          const trace=screenDelta(s,at);
          snap.damage=greatest(snap.damage,s.mine);snap.actionCount=greatest(snap.actionCount,s.ownCount);
          snap.dom=true;update(trace);
        }
        return;
      }
      if(!(s.left>0) && !snap)return;
      const endAt=snap?.endAt||at+Math.ceil(s.left*1000);
      handleSnapshot({battleId:s.ident,at,start:snap?.start||at,endAt,
        deadline:now()+Math.max(0,endAt-at)+20000,outcome:s.terminal?'ended':'',dom:true,
        damage:nn(s.mine),actionCount:nn(s.ownCount),spent:s.reported||{}},screenDelta(s,at));
    }
    const preStart=[];
    function preflight(id,mode,reason){
      if(!battle || !id || !reason)return;
      if(preStart.length>=12)preStart.shift();
      preStart.push({battle:id,mode,reason:reason.slice(0,95),at:now()});
    }
    function mark(mode,kind,extra={}){
      if(!battle)return;
      if(kind==='start'){
        armed=true;
        const initial=snap?.board;
        const waits=preStart.splice(0).filter(x=>x.battle===snap?.battleId).map((x,i)=>{
          const ts=Math.max(snap.start,x.at+drift);
          return {id:'m:'+ts+':wait:'+i,kind:'attempt',mode:x.mode,ts,method:'unknown',qty:0,reason:x.reason};
        });
        update([...waits,...(snap?.recent||[]),...(initial?[initial]:[]),...(snap?.ward?[snap.ward]:[])]);
        if(initial)lastBoard={id:snap.battleId,at:snap.at,label:initial.reason};
      }
      if(!active||active.sealed)return;
      if(kind==='start' && active.session.version!==version){
        const old=active.session.version;
        active.session.version=version;
        diagnostic(mode,'Смена версии '+old+' → '+version);
      }
      if(kind==='stop' && latest && !latest.logged)outcome(latest.issuedAt,'uncertain');
      if(kind==='stop' || kind==='start'){
        const ts=now()+drift;
        persist([{id:'m:'+ts+':'+kind,kind,ts,mode,method:'unknown',qty:0,
          reason:String(extra.reason||'').slice(0,100),combo:extra.combo||''}]);
      }
    }
    // Mark the intended action before the native handler runs. A busy game can
    // delay fetch until a poll has finished, so the tag follows the request.
    function explain(mode,move,s,cfg,locks,at){
      const original=move.reason||'';
      if(move.kind!=='beam' || !cfg || !original.includes('Нет подходящих карт'))return original;
      const prefix=original.split(' · ')[0]+' · ';
      if(s.current?.cardsAllowed===false)return prefix+'карты недоступны на арене';
      if(locks?.cards>at)return prefix+'проверка расхода карт, осталось '+Math.ceil((locks.cards-at)/1000)+' с';
      const labels=[];
      for(const r of ['c','d','e']){
        let why;
        if(locks?.['verify-'+r]>at)why='проверка расхода';
        else if(s.cooling?.[r])why='откат';
        else if(cfg.limit[r]!=null && s.spent?.[r]==null)why='нет счётчика';
        else if(cfg.limit[r]!=null && s.spent[r]>=cfg.limit[r])why='лимит';
        else if(s.stock?.[r]!=null && s.stock[r]<=cfg.keep[r])why=s.stock[r]?'резерв':'нет карт';
        else if(!s.hand?.includes(r) && !s.batch)why='нет в руке';
        else if(s.stock?.[r]==null)why='запас неизвестен';
        else if(s.hand?.includes(r) && !s.exactHand?.includes(r))why='карта недоступна';
        else why=mode==='max' && !s.guarding?'нет доступного выбора':'слабее луча';
        labels.push(r.toUpperCase()+' '+why);
      }
      const series=s.series?.rank?' · ×3 '+s.series.rank.toUpperCase()+(s.inReach===false?' вне зоны':''):'';
      return (prefix+labels.join(', ')+series).slice(0,92);
    }
    function intent(mode,move,s,issuedAt=now(),cfg,locks) {
      if(!active || active.sealed)return;
      auto={mode,kind:move.kind,rank:move.rank||'',qty:move.count||0,combo:move.combo||'',
        energy:Math.floor(s.charge||0),weak:s.weak||'',until:now()+4500,reason:explain(mode,move,s,cfg,locks,issuedAt),
        before:s.ownCount,damageBefore:s.mine,priorReceipt:receiptAmount(),wasReady:s.ready===true,
        issuedAt,ts:issuedAt+drift};
      if(move.kind!=='slots')latest=auto;
      human=0;
    }
    // Keep unverified attempts separate from actual damage. Never persist a server error string.
    function refusal(error) {
      // Map game responses to fixed labels only. Never upload server messages.
      const msg=String(error?.code||'')+' '+String(error?.message||error?.error||'').slice(0,350);
      if(/подойдите ближе|слишком далеко|out_of_range/i.test(msg))return 'вне зоны удара';
      if (/rank_cooldown|откат ранга|ранг.{0,24}откат/i.test(msg)) return 'откат ранга';
      if (/lane_(lock|busy|cooldown)|союзник|на (этом )?пути|команд.{0,18}откат|лини.{0,16}занят/i.test(msg)) return 'занят путь команды';
      if (/недостаточно.{0,26}карт|не хват.{0,26}карт|нет.{0,15}свободн.{0,10}карт|insufficient_cards|invalid_card|экземпляр/i.test(msg)) return 'карты недоступны';
      if (/энерги|заряд|energy/i.test(msg)) return 'не хватает заряда';
      if (/rate_limit|too many|слишком част|лимит запросов/i.test(msg) || error?.status===429) return 'лимит запросов';
      if (/battle_end|battle_finished|бой.{0,18}(заверш|окончен)/i.test(msg)) return 'бой завершён';
      if (/cooldown|откат|перезаряд/i.test(msg)) return 'откат действия';
      if (/Подтверждённого действия нет/i.test(msg)) return 'действие не подтверждено';
      return 'причина не определена';
    }
    function outcome(issuedAt,status,error){
      const m=latest;
      if(!m || m.issuedAt!==issuedAt || !active || active.sealed)return;
      if(status==='accepted' || (m.traced && status==='counters')){latest=null;return;}
      const label={screenRefusal:'Отказ на экране',refused:'Отказ сервера',missing:'Проверка не нашла действие',cooldown:'Откат ранга',uncertain:'Нет подтверждения',
        counters:'Изменились счётчики',disconnected:'Связь прервана'}[status];
      if(!label || m.logged===status)return;
      m.logged=status;
      persist([{id:'m:'+m.ts+':attempt',kind:'attempt',mode:m.mode,ts:m.ts,
        method:m.kind==='beam'?'basic':m.kind==='card'?'supply':'ultimate',
        rank:m.rank,qty:m.qty,combo:m.combo,weak:m.weak,energy:m.energy,
        reason:(label+(status==='counters' && error?.ownCount!=null && m.before!=null && error.ownCount>m.before?
          ' · №'+error.ownCount+(error.guarding?' · щит':m.damageBefore!=null && error.mine>=m.damageBefore?
            ' · прирост урона '+(error.mine-m.damageBefore):''):'')+' · '+m.reason+(status==='refused'?' · '+refusal(error):'')).slice(0,100)}]);
      if(status==='screenRefusal'||status==='refused'||status==='cooldown'||status==='missing')latest=null;
    }
    // Sum repeated waits in half-minute windows. Keep disconnects, settings,
    // battle actions and refusals as individual records with their own times.
    const waitLabels=['Сверка данных арены','Проверка действия на сайте','Восстановление связи с ареной',
      'Ручное действие · скоро продолжу','Вернитесь на арену','Открыто окно игры','Другой экран арены','Ошибка связи или действия на сайте',
      'вкладка скрыта','Нет сети','Ожидание свежих данных','Жду обновления разметки арены',
      'Отказ','Ранг','Личный','Союзник','Команда','Проверка'];
    function diagnostic(mode,reason){
      if(!active || active.sealed || !reason)return;
      if(reason.startsWith('Пауза · ') && waitLabels.includes(reason.slice(8)))return;
      const duration=/^(Конец паузы|Ожидание ульты) · (\d+) мс · (?:Пауза · )?(.+)$/.exec(reason);
      const index=duration?waitLabels.indexOf(duration[3]):-1;
      if(index>=0){
        const ts=now()+drift, pause=duration[1]==='Конец паузы';
        const id=['m',Math.floor(ts/30000),mode,pause?'p':'u',index].join(':');
        const prior=rows.find(r=>r.id===id);
        const ms=Number(duration[2]),count=(prior?.rollup?.count||0)+1;
        const total=(prior?.rollup?.total||0)+ms,max=Math.max(prior?.rollup?.max||0,ms);
        const label=(pause?'Пауза · ':'')+duration[3];
        const desc=count===1?duration[1]+' · '+ms+' мс · '+label:
          (pause?'':'Ульта · ')+label+' · ×'+count+' · '+total+' мс · макс '+max+' мс';
        persist([{id,kind:'attempt',mode,ts:prior?.ts||ts,method:'unknown',qty:0,
          reason:('Статус · '+desc).slice(0,100),rollup:{count,total,max}}]);
        return;
      }
      if(lastDiag===reason && now()-diagAt<5000 && reason!=='Разрыв связи с ареной')return;
      lastDiag=reason;diagAt=now();
      const ts=diagAt+drift;
      persist([{id:'m:'+ts+':info:'+(++diagSerial),kind:'attempt',mode,ts,method:'unknown',qty:0,
        reason:('Статус · '+reason).slice(0,100)}]);
    }
    // Called once, after the existing grace period and before the first upload.
    // A screen observation is not a second server event. Promote only a matching
    // confirmation that closes an exact gap in BOTH personal totals.
    function reconcile(h){
      const s=h.session, history=readRows(h);
      const seen=history.filter(r=>r.screen);
      if(!seen.length && !history.some(r=>r.rollup))return;
      const action=r=>['hit','ultimate','shield'].includes(r.kind);
      const real=history.filter(action);
      const count=real.length, damage=real.reduce((n,r)=>n+(r.damage||0),0);
      const filled=new Set();
      const baseCount=h.baseline?.count??0,baseDamage=h.baseline?.damage??0;
      if(s.actionCount>count+baseCount && s.damage>damage+baseDamage && real.every(r=>r.kind==='shield'||r.damage!=null)){
        let n=baseCount,dmg=baseDamage;
        for(const r of history){
          if(action(r)){n++;dmg+=r.damage||0;continue;}
          const a=r.screen;
          if(!a || a.n<=n || a.dmg<dmg)continue;
          if(a.confirmed && a.n===n+1 && a.dmg===dmg+a.amount)filled.add(r.id);
          // Without server events, unclassified jumps can serve as the baseline
          // for a later exact match. They themselves stay unclassified.
          if(!real.length || filled.has(r.id)){n=a.n;dmg=a.dmg;}
        }
        if(n!==s.actionCount || dmg!==s.damage)filled.clear();
      }
      const dirty=new Set();
      history.forEach((r,i)=>{
        if(!r.screen && !r.rollup)return;
        dirty.add(Math.floor(i/size));
        if(filled.has(r.id)){
          r.kind='hit';r.damage=r.screen.amount;
          r.reason=('По подтверждению на экране · '+r.reason.split(' урона · ').at(-1)).slice(0,100);
        }else if(r.screen && count===s.actionCount && damage===s.damage){
          r.reason=('Уже учтено · '+r.reason).slice(0,100);
        }
        delete r.screen;delete r.rollup;
      });
      for(const i of dirty)put(page(s.id,i),history.slice(i*size,(i+1)*size));
    }
    function manual(){human=now()+4500;auto=null;lastConfirmed=null;}
    function request(body,context={}){
      if(!snap || !body || typeof body.get!=='function')return;
      const action=String(body.get('action')||'');
      if(!/^battle_(basic|supply(?:_card)?|ultimate|slots|signal|join|set_hero|move|repair(?:_card)?|shield)$/.test(action))return;
      if(body.get('battle_id') && +body.get('battle_id')!==snap.battleId)return;
      const kind=action==='battle_basic'?'beam':action.includes('supply')?'card':action.slice(7);
      const rank=String(body.get('rank')||'').toLowerCase(), qty=nn(body.get('quantity'))||0;
      const combo=kind==='ultimate'?context.slots:kind==='slots'?body.get('recipe'):'';
      const meta={action,rank,qty,combo,guard:+body.get('protect')===1,mode:human>=now()?'manual':'unknown',energy:context.energy,weak:context.weak};
      if(auto && auto.until>=now() && auto.kind===kind &&
          (!rank||!auto.rank||auto.rank===rank) && (!qty||!auto.qty||auto.qty===qty)){
        Object.assign(meta,{issuedAt:auto.issuedAt,mode:auto.mode,reason:auto.reason,weak:auto.weak,energy:auto.energy,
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
          // Counters from before a DOM-only tail must never be presented as final spend.
          const s=h.session;
          if(h.spentAt && nn(s.actionCount)!=null){
            for(const r of ['c','d','e'])if(h.spentAt[r]<s.actionCount)s.spent[r]=null;
          }
          if(!h.session.outcome){
            h.session.outcome='timeout';
            h.session.finishedAt=Math.max(h.session.startedAt,h.session.endAt);
          }
          reconcile(h);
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
    return {preflight:safe(preflight),capture:safe(capture),backfill:safe(backfill),mark:safe(mark),pump,request:safe(request),manual:safe(manual),
      fromDOM:safe(fromDOM),intent:safe(intent),diagnostic:safe(diagnostic),outcome:safe(outcome),
      uncertain:safe(t=>outcome(t,'uncertain')),
      status:()=>!enabled?'Журналу нужен Tampermonkey':localFault?'Ошибка локального журнала':
        active?.sealed?'Отправка журнала после боя':active?'Записей в журнале · '+active.count:
        'Журнал · после боя в D1 и Discord'};
  }

  // Observe only the site's game model and acknowledgements. Never initiate or replay a request.
  function watchAstraLive(site) {
    const attached=new WeakSet();
    let hooked=false;
    const fields=(src,names)=>Object.fromEntries(names.split(' ').filter(k=>src && Object.hasOwn(src,k)).map(k=>[k,src[k]]));
    function attach() {
      if(hooked)return;
      const original=site.AnimeSSSWarLive;
      if(typeof original!=='function' || attached.has(original))return;
      function wrapped(config) {
        const root=arena(), battle=activeID(root);
        if(!battle || root?.dataset.mode==='preview' || typeof config?.frame!=='function')
          return Reflect.apply(original,this,arguments);
        if(typeof config.scene?.inReach==='function')fieldRange=()=>{
          try{
            if(!root.isConnected || battle!==activeID(arena()))return null;
            const value=config.scene.inReach();
            return typeof value==='boolean'?value:null;
          }catch{return null;}
        };
        let offlineAt=null,slowAt=-Infinity;
        let shared=null, viewer={}, ownRev=0, delay=0, rankReady={}, check;
        // The new arena can omit spent_b. Start a local budget only from a confirmed
        // zero-action snapshot. An attempted cast reserves three even if its receipt is lost.
      let initialB=null, reservedB=0, confirmedB=0, budgetB=null, witnessedStart=false;
        const bEvents=new Set();
        document.addEventListener('visibilitychange',()=>{
        if(document.hidden && shared?.battle?.status==='battle'){initialB=budgetB=null;witnessedStart=false;}
        });
        function estimateB(s){
          if(int(viewer.spent_b)!=null)return;
          const stock=int(viewer.inventory?.counts?.b);
        if(s.resync && shared?.battle?.status==='battle'){initialB=budgetB=null;witnessedStart=false;}
        if(s.viewer?.joined && !s.viewer.spectator && s.viewer.action_count===0){
          witnessedStart=true;
          if(initialB===null && stock!=null)initialB=stock;
        }
        if(!witnessedStart)return;
          for(const e of s.events){
            if(!viewer.user_id || e?.user_id!==viewer.user_id || e.kind!=='ultimate' || e.data?.rank!=='b' ||
              !int(e.id) || bEvents.has(e.id))continue;
            confirmedB+=3;
            bEvents.add(e.id);
          }
        budgetB=Math.max(budgetB||0,confirmedB,reservedB,stock==null||initialB==null?0:initialB-stock);
        }
        function clocks(data) {
          const period=int(data.viewer?.rank_cooldown_ms??data.rank_cooldown_ms);
          if(period!=null)delay=period;
          for(const r of stockRanks){
            const at=int(data.rank_ready_at_ms?.[r]??data.viewer?.rank_ready_at_ms?.[r]);
            if(at!=null)rankReady[r]=Math.max(at,rankReady[r]||0);
          }
          if(delay && viewer.user_id)for(const e of Array.isArray(data.events)?data.events:[]){
            const d=e?.data, r=d?.rank;
            if(e.user_id===viewer.user_id && ['hit','ultimate'].includes(e.kind) && d?.spent && !d.guard &&
              stockRanks.includes(r) && int(e.at_ms) && (d.total_damage>0 || d.core>0 || d.gate>0 || d.shield>0))
              rankReady[r]=Math.max(rankReady[r]||0,e.at_ms+(int(d.rank_cooldown_ms)??(r==='b'?2000:delay)));
          }
        }
        function privateView(v,revision,at) {
          if(!v || revision<ownRev || viewer.user_id && v.user_id && v.user_id!==viewer.user_id)return;
          if(pending?.award && pending.countBefore!=null && int(v.action_count)===pending.countBefore)
            pending.verifiedAt=clock();
          ownRev=revision;
        const next=fields(v,'user_id club_id joined after_shield shield_cooldown_ms switch_defence switch_from other_battle_id no_hero spectator side lane_no ready_at_ms ultimate_ready_at_ms energy damage shield_blocked action_count spent_e spent_d spent_c spent_b');
        if ('hero' in v) next.hero=fields(v.hero,'attack_bonus_bps strike_power defense_bonus_bps shield_power');
      if ('series_first' in v) next.series_first=lowerRank(v.series_first);
      if ('series_second' in v) next.series_second=lowerRank(v.series_second);
      if ('series_rank' in v) next.series_rank=lowerRank(v.series_rank);
          if (v.tactics) next.tactics=fields(v.tactics,'awake_ms');
          if (v.inventory){
            const inv=v.inventory;
            next.inventory={...fields(inv,'closed compact counts_pending'),counts:fields(inv.counts,'e d c b'),measuredAt:at};
            if(Array.isArray(inv.ready))next.inventory.ready=inv.ready.slice(0,3).map(x=>x===true);
            if(Array.isArray(inv.slots))next.inventory.slots=inv.slots.slice(0,3).map(x=>lowerRank(x?.rank||x));
          }
          viewer={...viewer,...next};
        }
        let seenPulse=0;
        function emit(at,events=[],casts) {
          if(!shared || !at || (!viewer.user_id && !(viewer.joined && viewer.club_id && shared.battle?.invasion)))return;
          if(state?.id===battle && at<state.at){
            journal.backfill(battle,viewer.user_id,events);
            return;
          }
          const data={...shared,ok:true,server_time_ms:at,viewer,events,casts,budgetB,
            rank_cooldown_ms:delay,rank_ready_at_ms:rankReady};
          observe(data,++seq);
          journal.capture(data);
          const nextPulse=data.battle?.invasion?.next_ms;
          if(running && nextPulse>at && nextPulse!==seenPulse && !document.hidden){
            seenPulse=nextPulse;
            schedule(0);
          }
        }
        function update(s,team) {
          const b=s?.battle, rev=int(b?.revision), at=int(s?.server_time_ms);
          if(+b?.id!==battle || !at || (s.events!=null && !Array.isArray(s.events)))return;
          if(!s.events)s={...s,events:[]};
          if(shared?.battle?.invasion && !Object.hasOwn(b,'invasion'))
            s={...s,battle:{...b,invasion:shared.battle.invasion}};
          if(rev<shared?.battle?.revision || at<shared?.server_time_ms){
            historyOnly(s);
            return;
          }
          shared={...shared,...fields(s,'server_time_ms battle rules features weakness poll_interval_ms')};
        if(b.mode==='pvp'){
          if(s.teams)shared.teams={attack:fields(s.teams.attack,'total_damage'),defend:fields(s.teams.defend,'total_damage')};
          if(Array.isArray(s.lanes)){
            shared.lanes=s.lanes.slice(0,3).map(l=>fields(l,'id shield shield_max'));
            // Private action receipts do not refresh the public crystal values.
            shared.lanesAt=at;
          }
        }
          if(s.viewer)privateView(s.viewer,rev,at);
          const scores=s.scores?.[viewer.side];
          const mine=viewer.user_id && Array.isArray(scores) && scores.find(x=>x?.uid===viewer.user_id);
          if(mine && rev>=ownRev && int(mine.blocked)!=null)viewer.shield_blocked=int(mine.blocked);
          if(offlineAt!=null && s.viewer && !document.hidden && running){
            journal.diagnostic(mode,'Связь с ареной восстановлена · '+Math.round(clock()-offlineAt)+' мс');
            offlineAt=null;
          }
          estimateB(s);
          if(team && rev>=ownRev)viewer.tactics={...viewer.tactics,...fields(team,'awake_ms')};
          clocks(s);
          emit(at,s.events,s.casts);
        }
        // Recover only this viewer's historical events. Never rewind the engine
        // or alter its clocks, card budget, readiness or outstanding request.
        function historyOnly(s){
          if(+s?.battle?.id===battle && viewer.user_id && (!s.viewer || +s.viewer.user_id===+viewer.user_id))
            journal.backfill(battle,viewer.user_id,s.events);
        }
        const opts=Object.create(config);
        if(typeof config.disconnect==='function')Object.defineProperty(opts,'disconnect',{value:function(){
          try {
            if(running && !document.hidden && offlineAt==null){
              offlineAt=clock();
              journal.diagnostic(mode,navigator.onLine===false?'Нет сети · разрыв связи с ареной':'Разрыв связи с ареной');
            }
            if(state?.id===battle){state.stale=-1;lostAt=clock();}
          }catch{}
          return Reflect.apply(config.disconnect,config,arguments);
        }});
        Object.defineProperty(opts,'frame',{value:function(packet){
          try { if(!document.hidden)update(packet?.state,packet?.team);else historyOnly(packet?.state); } catch {}
          return Reflect.apply(config.frame,config,arguments);
        }});
        const live=original.call(this,opts);
        if(typeof live?.request!=='function')return live;
        const out=Object.create(live);
        transportRoot=root;
        Object.defineProperty(out,'request',{value:function(action,args){
          const began=clock();
          const write=/^battle_(basic|supply|supply_card|ultimate|shield)$/.test(action);
          if(write && pending)pending.sent=true;
          const task=Reflect.apply(live.request,this===out?live:this,arguments);
          try{
            if(!/^battle_(state|receipt|basic|supply(?:_card)?|ultimate|slots|signal|join|set_hero|move|repair(?:_card)?|shield)$/.test(action))return task;
            let meta,reservation=null;
            if(action==='battle_supply' && +args?.quantity===3)observeSiteSeries(root,args);
            if(write && pending)pending.sent=true;
            const stamp=pending?.time;
            if(action==='battle_receipt'){
              meta=check?.meta;
              reservation=check?.reservation;
            }
            else if(action!=='battle_state'){
              const allowed={action,battle_id:battle,...fields(args,'rank quantity recipe protect')};
              if(action==='battle_ultimate' && allowed.rank==='b' && budgetB!==null){
                reservation={before:budgetB,held:reservedB};
                reservedB=budgetB+=3;
              }
              meta=journal.request({get:k=>allowed[k]},{slots:slotsFromDOM(root)||'',
                energy:state?.charge,weak:weakAt(root,state,state?.at)[0]});
              if(!meta && pending && (action==='battle_basic' && pending.kind==='beam' ||
                  action==='battle_ultimate' && pending.kind==='ultimate' || action.startsWith('battle_supply') && pending.kind==='card'))
                meta={issuedAt:stamp,action};
              check={meta,reservation};
            }
            task.then(r=>{
              if(write && running && clock()-began>=800 && clock()-slowAt>=5000){
                slowAt=clock();
                journal.diagnostic(mode,'Медленный ответ арены · '+Math.round(slowAt-began)+' мс');
              }
              if(!r?.ok || r.battle_id && +r.battle_id!==battle)return;
              if(action==='battle_state')return update(r);
              if(shared?.battle && int(r.rush_pct)!=null && int(r.server_time_ms)>=shared.server_time_ms)
                shared.battle={...shared.battle,rush_pct:int(r.rush_pct)};
              clocks(r);
              if(meta?.issuedAt) {
                statusOfRequest(meta,'accepted');
                journal.outcome(meta.issuedAt,'accepted');
              }
              journal.capture({ok:true,battle_id:battle,...fields(r,'result server_time_ms event_id cast_id')},meta);
              if(r.private?.viewer && (int(r.private.revision)??ownRev)>=ownRev){
                privateView(r.private.viewer,int(r.private.revision)??ownRev,int(r.server_time_ms));
                clocks({viewer:r.private.viewer});
              }
              emit(int(r.server_time_ms));
              if(check?.meta===meta)check=null;
            },e=>{
              // A failed receipt lookup does not itself reject the earlier write.
              const refused=action==='battle_receipt'?
                e?.definitive===true && e.message==='Подтверждённого действия нет. Состояние обновлено.':
                e?.definitive===true || !!e?.rankCooldown;
              if(refused && reservation && budgetB===reservation.before+3){
                reservedB=reservation.held;
                budgetB=Math.max(reservation.before,confirmedB);
              }
              if(meta?.issuedAt){
                statusOfRequest(meta,refused?'refused':'unknown',e,action==='battle_receipt' && refused);
            journal.outcome(meta.issuedAt,refused?(action==='battle_receipt'?'missing':e?.rankCooldown?'cooldown':'refused'):'disconnected',e);
              }
              if(e?.rankCooldown){clocks(e.rankCooldown);emit(int(e.rankCooldown.server_time_ms));}
              if(refused && check?.meta===meta)check=null;
            }).catch(()=>{});
          }catch{}
          return task;
        }});
        return out;
      }
      attached.add(wrapped);
      if(typeof exportFunction==='function' && site!==window)exportFunction(wrapped,site,{defineAs:'AnimeSSSWarLive'});
      else site.AnimeSSSWarLive=wrapped;
      hooked=true;
    }
    document.addEventListener('load',e=>{
      if(e.target?.tagName==='SCRIPT' && /\/war-live\.js(?:[?#]|$)/i.test(e.target.src))attach();
    },true);
    // Some app builds inject an inline loader instead of a named script.
    const retryAttach=()=>{if(!hooked)attach();};
    document.addEventListener('DOMContentLoaded',retryAttach,{once:true});
    window.addEventListener('pageshow',retryAttach);
    attach();
    if(!hooked){
      const page=site;
      // Inline loaders can assign and call the factory in the same turn.
      // Both userscripts subscribe to this one-shot signal, in either order.
      const signal='astra:war-factory-ready';
      document.addEventListener(signal,attach,{once:true});
      if(!Object.getOwnPropertyDescriptor(page,'AnimeSSSWarLive') && Object.isExtensible(page)){
        Object.defineProperty(page,'AnimeSSSWarLive',{configurable:true,enumerable:true,set(value){
          Object.defineProperty(page,'AnimeSSSWarLive',{value,configurable:true,enumerable:true,writable:true});
          document.dispatchEvent(new Event(signal));
        }});
      }
    }
  }

  // The practice engine bypasses War Live and fetch. Count native triples locally.
  function watchAstraPractice(site){
    let hooked=false;
    function attach(){
      const factory=site.AnimeSSSBattlePreview;
      if(hooked || typeof factory?.create!=='function')return;
      const create=factory.create;
      factory.create=function(...args){
        const game=Reflect.apply(create,this,args),root=args[0];
        if(!game?.dummy || args[5] || typeof game.request!=='function')return game;
        const request=game.request;
        return {...game,request(action,body){
          let own=null;
          if(action==='battle_supply' && +body?.quantity===3 && onRange(root) && running && !pending){
            try{observeSiteSeries(root,body);own=pending;}catch{}
          }
          const result=Reflect.apply(request,game,arguments);
          if(own)Promise.resolve(result).then(r=>{
            if(pending===own && r?.ok)own.outcome='accepted';
          },()=>{if(pending===own)own.outcome='refused'});
          return result;
        }};
      };
      hooked=true;
    }
    document.addEventListener('load',e=>{
      if(e.target?.tagName==='SCRIPT' && e.target.src.includes('moon-training.js'))attach();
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
      if(!remote || panel || inBattle || !document.body || dismissed===remote){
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

  // Drive only the arena's own join dialog. A receipt lookup is never a new join.
  function astraEnlist({get,put,owner,same}){
    let form=null,manual=null,checkAt=0,reloadAt=0;
    function release(){
      const dialog=form;
      form=null;
      if(dialog?.open && enabled(button(dialog,'close')))button(dialog,'close').click();
    }
    function tick(root,s,plan,tip,selection){
      const now=s.time, live=s.current, who=plan.who, key='astra:join:v1:'+who;
      const say=message=>{tip.textContent=message;return true};
      const previous=get(key);
      const sameDay=previous?.at===plan.at;
      const enlist=$(root,'button[data-enlist]');
      const joined=live?.joined ?? (s.noHero || text(enlist)==='Выбрать SSS');
      if(joined){release();return false}
      if(s.at<plan.at-300000)return say(plan.at%86400000===62100000?'Автовступление с 20:10 МСК':'Автовступление с 19:55 МСК');
      if(s.terminal || s.at>=plan.end || !['scheduled','battle'].includes(s.phase) ||
         root.dataset.spectator==='true' || live?.spectator || root.dataset.mode==='preview' ||
         (state?.id && state.id!==plan.id) || live?.owner && root.dataset.userId && String(live.owner)!==root.dataset.userId)
        return say('Жду подтверждения арены');
      if(document.hidden || checking || navigator.onLine===false)return say('Жду активную вкладку и связь');
      const label=text(enlist);
      const transfer=!!(selection?.explicit && selection.id===String(plan.id) && s.phase==='scheduled' &&
        s.at<plan.at && (!live?.switchUntil || s.at<live.switchUntil));
      const switchLabel=selection?.duty==='attack'?label==='Перейти в атаку':
        ['Защищать другой город','Перейти в защиту'].includes(label);
      const raid=!!s.view?.invasion && label==='Защитить город';
      const allowed=(label==='Вступить в бой' || raid) && !live?.otherBattle || transfer && (switchLabel || raid);
      if(selection?.explicit && plan.role!=='pve' && plan.role!==selection.duty && !(raid && selection.duty==='defend' && selection.id===String(plan.id))){
        release();return say('Жду подтверждения стороны выбранного боя');
      }
      if(!allowed){release();return say('Смена боя недоступна или нет команды координатора')}
      if(sameDay && !same(previous,plan) && !transfer && (previous.sent || previous.until>now))
        return say('Уже выбран другой бой или сторона');
      if(same(manual,plan))return say('Вступление передано игроку');
      if(form && loadout(root)!==form){
        form=null;
        if(!previous?.sent){manual=plan;return say('Окно вступления закрыто')}
      }
      if(!form && (anyModal() || root.dataset.screen && root.dataset.screen!=='battle'))return say('Вернитесь на арену');
      if(sameDay && previous.owner!==owner && previous.until>now && same(previous,plan))return say('Вступление в другой вкладке');
      if(!same(previous,plan) || previous.owner!==owner){
        if(!put(key,{...plan,owner,until:now+5000,sent:same(previous,plan) && previous.sent || 0,after:now+350}))
          return say('Нет доступа к хранилищу автовступления');
        return say('Проверяю участие');
      }
      if(now<previous.after)return true;
      if(previous.until<now+2000 && !put(key,{...previous,until:now+5000}))return true;
      if(!form){
        if(previous.sent && !/подтвержден/i.test(text($(root,'[data-ready]'))))
          return say('Заявка отправлена · жду подтверждения сайта');
        if(s.badConnection && !previous.sent || !enabled(enlist))
          return say('Жду доступности вступления');
        enlist.click();
        form=loadout(root);
        if(form){
          const own=form;
          const handover=e=>{
            if(!e.isTrusted || form!==own)return;
            manual=plan;form=null;
          };
          for(const type of ['pointerdown','keydown','change'])own.addEventListener(type,handover,{capture:true,once:true});
        }
        return say('Загружаю доступных героев SSS');
      }
      const verify=$(form,'button[data-verify-join]');
      if(enabled(verify) && /^(Проверить вступление|Восстановить связь)$/i.test(text(verify))){
        if(now>=checkAt){checkAt=now+5000;verify.click()}
        return say('Проверяю подтверждение вступления');
      }
      const feedback=$(form,'[data-join-feedback]');
      if(previous.sent){
        if(feedback && !feedback.hidden && text(feedback) && !/ждём|не подтверждено/i.test(text(feedback)))
          return say('Сайт не подтвердил вступление · проверьте сообщение арены');
        return say('Жду подтверждения вступления');
      }
      if(s.badConnection || !live && state?.id===plan.id)return say('Жду восстановления связи с ареной');
      const heroes=$(form,'select[data-hero]'),more=$(form,'[data-more-heroes]'),join=$(form,'button[data-join]');
      if(more && !more.hidden && (more.disabled || /загруз/i.test(text(more)))){
        if(enabled(more) && /^Загрузить SSS$/i.test(text(more)) && now>=reloadAt){reloadAt=now+5000;more.click()}
        return say('Загружаю список SSS');
      }
      if(!heroes || heroes.disabled || !enabled(join) || text(join)!==label || (live && live.joined!==false))
        return say('Жду готовности формы вступления');
      const choices=Array.from(heroes.options).filter(o=>!o.disabled && /^[1-9]\d*$/.test(o.value));
      if(choices.length && !choices.some(o=>o.value===heroes.value)){
        heroes.value=choices[0].value;
        heroes.dispatchEvent(new Event('change',{bubbles:true}));
        return say('Проверяю выбор SSS');
      }
      if(!choices.length && !(heroes.value==='0' && /^Без SSS/i.test(heroes.selectedOptions[0]?.text.trim()) &&
         /^Обновить список SSS$/i.test(text(more))))return say('Жду подтверждения списка SSS');
      if(!same(get(key),plan) || get(key)?.owner!==owner || !readPrefs().auto || plan.at%86400000===62100000 && readPrefs().arenaAuto===false ||
         !put(key,{...previous,sent:now,until:now+5000}) || get(key)?.sent!==now)return true;
      join.click();
      return say(choices.length?'Вступаю с выбранным SSS':'Доступных SSS нет · вступаю без героя');
    }
    return {tick,release,owns:()=>!!form};
  }

  // A persistent preference arms separate 20:00 and 20:15 Moscow battles. The tab lease,
  // the cancellation marker and pending actions always belong to one battle.
  function astraAutoStart(){
    const scheduled='astra:scheduled:v1', active='astra:running:v2', owner=crypto.randomUUID();
    let box, arenaBox, tip, planned=null, owned=null, retryAt=0, heartbeat=0, problem='';
    const get=k=>{try{return GM_getValue(k,null);}catch{return null;}};
    function put(k,v){
      try{if(v)GM_setValue(k,v);else GM_deleteValue(k);problem='';return true;}
      catch{problem='Не удалось сохранить состояние в Tampermonkey.';return false;}
    }
    function info(root,s){
      const header=$(document,'[data-cw-header][data-battle-id="'+s.ident+'"],[data-cw-server-clock][data-battle-id="'+s.ident+'"]');
      const known=state?.id===s.ident?state:null;
      let at=known?.start || int(header?.dataset.start);
      let end=known?.end || int(header?.dataset.end);
      // In the app the header can be absent or point to a different battle.
      // Trust a Moscow rule only when the arena's own timer agrees with it.
      const rules=text($(root,'[data-rule-times]'));
      const slot=/20:15\s*[–—-]\s*20:25\s*(?:\(Europe\/Moscow\)|МСК)/.test(rules)?62100000:
        /20:00\s*[–—-]\s*20:10\s*(?:\(Europe\/Moscow\)|МСК)/.test(rules)?61200000:0;
      if((!at || !end) && slot){
        const left=parseTime(root);
        if(left!=null && ['scheduled','battle'].includes(s.phase)){
          const estimate=s.at+left*1000-(s.phase==='battle'?600000:0);
          const target=Math.round((estimate-slot)/86400000)*86400000+slot;
          if(Math.abs(estimate-target)<90000 && (!at || at===target) && (!end || end===target+600000)){
            at=target;end=target+600000;
          }
        }
      }
      const who=root.dataset.userId || player().nick;
      const type=root.dataset.battleMode||known?.mode;
      const role=s.side||known?.side||header?.dataset.duty;
      const arenaJoin=role==='arena' && at%86400000===62100000 && end===at+600000 &&
        header?.dataset.battleId===String(s.ident) && header.pathname==='/clubs_war_battle/'+s.ident+'/' &&
        (s.phase==='scheduled'||known?.joined===false) && !known?.otherBattle;
      if(!s.ident || !who || !at || !end || end<=at || root.dataset.mode==='preview' ||
         root.dataset.spectator==='true' || known?.spectator || routeId && routeId!==s.ident ||
         (known?.mode && known.mode!==type) ||
         (type==='pvp' ? !s.pvp || !arenaJoin && !['attack','defend'].includes(role) ||
           (s.phase!=='scheduled' && !!s.view.fault && !(known?.joined===false &&
             s.view.fault.startsWith('Вступите в PvP') && (arenaJoin||s.view.invasion||!positionSide(root)||positionSide(root)===role))) : type!=='pve' || known?.side==='defend'))return null;
      return {id:s.ident,at,end,who:String(who),mode,role:s.pvp?role:'pve'};
    }
    const same=(a,b)=>!!(a && b && a.id===b.id && a.at===b.at && a.who===b.who &&
      (a.role||'pve')===(b.role||'pve'));
    const intent=()=>({schema:settingsRevision,shield:arena()?.dataset.guarding==='true',guardSpend:prefs.spend===true});
    const isArena=p=>p?.at%86400000===62100000;
    const onTime=p=>!!p && (p.at%86400000===61200000 || isArena(p) && p.end===p.at+600000 && ['attack','defend','arena'].includes(p.role));
    const skipped=(p,skip)=>!!p && skip?.id===p.id && skip.at===p.at;
    const held=p=>p?.owner && p.owner!==owner && p.until>clock();
    const enlist=astraEnlist({get,put,owner,same});
    function cancel(){
      enlist.release();
      const p=planned;
      if(p)remember({skip:{id:p.id,at:p.at}});
      if(p)for(const k of [scheduled,active]){
        const saved=get(k);
        if(same(saved,p) && !held(saved))put(k,null);
      }
      planned=owned=null;
      if(box){box.checked=!!prefs.auto;tip.textContent=problem;}
    }
    function savePlan(data){
      if(put(scheduled,data))planned=data;
    }
    function migrate(k,p){
      // The last selection may still be recoverable even from a finished 1.8 battle.
      prefs=readPrefs();
      if(!prefs.explicit){
        remember({explicit:true,...(k===scheduled && prefs.auto==null?{auto:true}:{})});
      }
      const migrated={...p,mode:prefs.mode,schema:settingsRevision,guardSpend:!!prefs.spend,
        bbb:loadOptions(prefs.mode).quickCombo==='bbb'};
      return put(k,migrated)?migrated:null;
    }
    function attach(){
      if(settingsRevision===1 && !prefs.explicit){
        const root=arena(), who=root?.dataset.userId||player().nick;
        const prev=[scheduled,active].map(k=>[k,get(k)]).filter(([,p])=>
          p && who && p.who===String(who) && !p.schema && !held(p) && (p.mode==='free'||Object.hasOwn(modes,p.mode)))
          .sort((a,b)=>Number(b[1].id===activeID(root))-Number(a[1].id===activeID(root)) || b[1].at-a[1].at)[0];
        if(prev && migrate(...prev)){
          mode=prefs.mode;cfg=loadOptions(mode);
        }
      }
      const label=document.createElement('label');
      label.innerHTML='<input type="checkbox" data-autostart>Автовступление с 19:55 и автостарт в 20:00 МСК';
      tip=document.createElement('small');
      tip.dataset.startHint='';
      const second=document.createElement('label');
      second.innerHTML='<input type="checkbox" data-arena-auto>Также арена клубов · вход с 20:10, старт в 20:15 МСК';
      $(ui,'[data-plan]').append(label,second,tip);
      arenaBox=second.firstElementChild;
      arenaBox.checked=prefs.arenaAuto!==false;
      arenaBox.disabled=!prefs.auto;
      arenaBox.onchange=()=>{
        remember({arenaAuto:arenaBox.checked});
        if(!arenaBox.checked && isArena(planned) && !running && !starting){
          enlist.release();planned=null;
        }
        retryAt=0;schedule(0);
      };
      box=label.firstElementChild;
      box.checked=!!prefs.auto;
      box.onchange=()=>{
        arenaBox.disabled=!box.checked;
        if(!box.checked){
          remember({auto:false});
          if(!running && !starting)cancel();
          retryAt=0;schedule(0);return;
        }
        const root=arena(), s=root && read(root), plan=s && info(root,s);
        if(!saveOptions()){box.checked=false;return;}
        remember({auto:true,skip:null});
        if(!running && !starting && onTime(plan) && (!isArena(plan)||arenaBox.checked) && !s.terminal && s.at<plan.end)
          savePlan({...plan,...intent(),bbb:cfg.quickCombo==='bbb'});
        retryAt=0;
        schedule(0);
      };
    }
    function refresh(extra={}){
      if(!owned)return true;
      const saved=get(active);
      if(!same(saved,owned) || saved.owner!==owner)return false;
      owned={...owned,...extra,...intent(),mode,bbb:cfg.quickCombo==='bbb',until:clock()+8000};
      heartbeat=clock()+2000;
      return put(active,owned);
    }
    function changed(){
      if(owned)refresh();
      else if(planned && same(planned,get(scheduled)))savePlan({...planned,...intent(),mode,bbb:cfg.quickCombo==='bbb'});
    }
    function claim(root,s,resume,requireLease=false){
      const here=info(root,s), previous=get(active);
      if(resume && here && (travel.gate(here) || isArena(here) && readPrefs().arenaAuto===false && !same(here,get(active))))return false;
      if(resume && (!same(planned,here) || !(same(planned,previous)||same(planned,get(scheduled)))))return false;
      if(!here)return !resume && !requireLease;
      if(held(previous) && same(previous,here))return false;
      const continuing=same(previous,here);
      const next={...here,...intent(),owner,until:clock()+8000,bbb:cfg.quickCombo==='bbb',
        guard:continuing?previous.guard:null};
      if(!put(active,next))return !resume && !requireLease;
      if(get(active)?.owner!==owner)return false;
      owned=planned=next;
      heartbeat=clock()+2000;
      if(same(here,get(scheduled)))put(scheduled,null);
      if(next.guard?.until>clock())restoreGuard(next.guard);
      if(box){box.checked=!!prefs.auto;box.disabled=false;tip.textContent='';}
      return true;
    }
    function valid(root,s){
      if(!owned)return true;
      const who=root.dataset.userId || player().nick;
      if(who && String(who)!==owned.who)return false;
      if(s.time>=heartbeat && !refresh())return false;
      return true;
    }
    function leave(){
      if(owned && get(active)?.owner===owner)put(active,{...owned,owner:'',until:0});
      owned=planned=null;
    }
    let lastWait='',waitAt=0;
    function tick(root,s){
      if(box && !running && !starting && prefs.auto && s.phase==='battle' &&
         +prefs.skip?.id!==s.ident && root.dataset.spectator!=='true' && !s.current?.spectator){
        const why=s.safety || (!info(root,s)?'нет времени или стороны':document.hidden?'вкладка скрыта':
          anyModal()?'открыто окно игры':checking?'сверка карт':!s.ready?'жду готовность':
          /другой вкладке/.test(tip?.textContent)?'другая вкладка':
          /координатора/.test(tip?.textContent)?'выбор координатора':'');
        if(why && why!==lastWait && s.time-waitAt>=1000){
          waitAt=s.time;lastWait=why;
          records?.preflight?.(s.ident,mode,'Автостарт · '+why);
        }
      }
      if(!box || running || starting)return;
      if(s.time<retryAt && !s.terminal)return;
      const here=info(root,s);
      // A different saved side must not silently turn a failed resume into a new start.
      const priorRun=get(active);
      if(here && priorRun?.id===here.id && priorRun.at===here.at && priorRun.who===here.who &&
          priorRun.role && priorRun.role!==here.role && (!s.view?.invasion || held(priorRun))){
        tip.textContent='Проверяю смену стороны боя';return;
      }
      let saved=null, resume=false;
      for(const k of [active,scheduled]){
        const p=get(k);
        if(!p || (p.schema??1)!==settingsRevision)continue;
        if(s.at>=p.end || (s.terminal && same(p,here))){if(!held(p))put(k,null);continue;}
        if(!same(p,here) || !(p.mode==='free'||Object.hasOwn(modes,p.mode)) || s.at>=here.end)continue;
        if(!p.schema && !held(p)){
          saved=migrate(k,p);
          if(!saved){tip.textContent=problem;return;}
        }else saved=p;
        resume=k===active;break;
      }
      const settings=readPrefs();
      const skip=skipped(here,settings.skip);
      box.disabled=checking;
      box.checked=!!settings.auto;
      arenaBox.checked=settings.arenaAuto!==false;
      arenaBox.disabled=!box.checked || checking;
      if(!resume && isArena(here) && !arenaBox.checked){
        enlist.release();planned=null;tip.textContent='Автостарт арены отключён';return;
      }
      if(here && (resume || settings.auto && !skip) && onTime(here) && !s.terminal){
        const blocked=travel.gate(here);
        if(blocked){enlist.release();planned=null;tip.textContent=blocked;return;}
      }
      const joined=s.current?.joined ?? (s.noHero || (!enlist.owns() && !gameControl($(root,'[data-enlist]'))));
      const selection=here && settings.auto && !skip && onTime(here) && s.at>=here.at-300000?travel.choice(here):undefined;
      if(enlist.owns() && s.at>=here?.at && /Перейти|Защищать другой город|Сторона закреплена/.test(text($(root,'[data-enlist]')))){
        enlist.release();
      }
      if(!resume && (selection===null || selection && selection.id!==String(here.id) &&
         (!joined || selection.explicit && s.at<here.at))){
        enlist.release();planned=null;
        tip.textContent=selection?'Выбран бой №'+selection.id:'Проверяю выбор координатора';
        return;
      }
      if(!resume && (!settings.auto || skip || !onTime(here)))saved=null;
      if(!saved && settings.auto && !skip && onTime(here) && !s.terminal && s.at<here.end &&
          (s.phase==='scheduled'||s.phase==='battle')){
        const selected=Object.hasOwn(modes,settings.mode)?settings.mode:mode;
        const options=loadOptions(selected);
        const plan={...here,...intent(),guardSpend:!!settings.spend,mode:selected,bbb:options.quickCombo==='bbb'};
        if(put(scheduled,plan))saved=plan;
      }
      if(!saved){
        enlist.release();
        planned=null;
        tip.textContent=problem || (!box.checked?'':
          skip?'Этот бой пропущен. Автостарт следующих боёв включён.':
          root.dataset.spectator==='true'?'Наблюдение · автостарт недоступен':
          !here?'Жду время и сторону этого боя':'Для следующего боя');
        return;
      }
      if(held(saved)){
        planned=null;tip.textContent='Автобой работает в другой вкладке.';retryAt=s.time+1500;return;
      }
      // The plan identifies a battle to start or resume. Settings can change after it was saved.
      if(!same(planned,saved) || planned.mode!==saved.mode || planned.bbb!==saved.bbb ||
          (!forcedBattle && mode!==settings.mode) || prefs.spend!==settings.spend || prefs.defense!==settings.defense){
        planned=saved;
        prefs=settings;
        if(!forcedBattle){
          mode=Object.hasOwn(modes,settings.mode)?settings.mode:'pace';
          cfg=loadOptions(mode);
        }
        smartDefense=true;
        updateOptions();
      }
      if(joined)enlist.release();
      else if(settings.auto && !skip && onTime(here) && enlist.tick(root,s,here,tip,selection))return;
      tip.textContent=(resume?'Возобновлю после восстановления связи. ':joined?'Оставьте вкладку боя открытой. ':'Вступите в бой на сайте. ')+
        '№'+s.ident+' · '+modes[mode]+' · Esc пропустит этот бой.';
      if(here.role==='arena' || s.at<here.at || s.phase!=='battle' || s.safety || !joined || document.hidden ||
         anyModal() || checking || !s.ready || (root.dataset.screen && root.dataset.screen!=='battle' && !s.browsing))return;
      retryAt=s.time+1200;
      if(s.pvp && resume && saved.shield && s.view.home && !s.guarding && guardTarget(s.view,true)){
        const guard=$(root,'[data-intent="guard"]');
        tip.textContent='Возобновление · жду режим «Щит»';
        if(enabled(guard))guard.click();
        return;
      }
      start(true);
    }
    return {time:(root,s)=>info(root,s)?.at,attach,tick,changed,cancel,claim,valid,leave,armed:()=>!!planned,
      checkpoint:guard=>refresh({guard}),canFire:()=>!owned || get(active)?.owner===owner};
  }

  // Header time is server time at the navigation response (not script execution).
  function astraTravel(identity,inArena){
    const day=86400000, normal=61200000, arenaAt=62100000, uid=crypto.randomUUID();
    const nav=performance.getEntriesByType('navigation')[0];
    let skew=0;
    function parse(doc,received,start){
      const entries=new Map();
      for(const el of doc.querySelectorAll('[data-cw-header],[data-cw-server-clock]')){
        const a=el.closest('a[href]')||el.querySelector('a[href]');
        if(!a || el.dataset.phase==='result' || ['watch','spectator'].includes(el.dataset.duty))continue;
        if((start===arenaAt)!==(el.dataset.duty==='arena') || el.hidden)continue;
        const link=new URL(a.getAttribute('href'),location.origin);
        const match=link.pathname.match(/^\/clubs_war_battle\/([1-9]\d*)\/?$/);
        const id=match?.[1] || (link.pathname==='/index.php' && link.searchParams.get('do')==='clubs_war_battle' &&
          (link.searchParams.get('battle_id')||link.searchParams.get('id')));
        const at=+el.dataset.start,end=+el.dataset.end,server=+el.dataset.serverNow;
        if(start===arenaAt && (!match || !el.dataset.battleId || end!==at+600000))continue;
        if(!id || !/^[1-9]\d*$/.test(id) || el.dataset.battleId && el.dataset.battleId!==id ||
          !['animesss.tv','animesss.com'].includes(link.hostname) || link.protocol!=='https:' ||
          !Number.isSafeInteger(at) || at%day!==start || !Number.isSafeInteger(end) || end<=at ||
          end-at>3600000 || link.searchParams.has('cw_dummy') || link.searchParams.has('cw_preview'))continue;
        if(Number.isFinite(server) && Math.abs(server-received)<3600000)skew=server-received;
        const now=Date.now()+skew;
        if(now>=at-420000 && now<end)entries.set(id,{id,at,end,duty:el.dataset.duty,url:location.origin+'/clubs_war_battle/'+id+'/'});
      }
      return [...entries.values()];
    }
    function request(club,at){
      return new Promise(resolve=>{
        const fail=()=>resolve(null);
        setTimeout(fail,3500);
        try{
          GM_xmlhttpRequest({method:'GET',anonymous:true,timeout:3000,redirect:'error',
            url:'https://animesss-astra-team.inaricyn69.workers.dev/front/'+club+'/'+at,
            onload:r=>{
              try{
                const v=JSON.parse(r.responseText);
                resolve(r.status===200 && v.at===at && v.club===club ? v:null);
              }catch{fail()}
            },onerror:fail,ontimeout:fail,onabort:fail});
        }catch{fail()}
      });
    }
    const managed=c=>['2','440'].includes(c);
    const cacheKey=(c,t)=>'astra:orders:v1:'+c+':'+t;
    let checkingOrder=null,notice;
    function showOrder(v){
      const orders=Object.entries(v?.orders||{}).filter(([id,x])=>/^[1-9]\d{0,9}$/.test(id) && ['skip','hold'].includes(x));
      if(!orders.length){notice?.remove();notice=null;return;}
      if(!document.body)return;
      if(!notice){
        notice=document.createElement('aside');
        notice.id='astra-club-order';
        notice.setAttribute('role','status');
        notice.style.cssText='position:fixed;bottom:16px;left:16px;z-index:2147483600;max-width:min(360px,88vw);padding:12px 16px;border:1px solid #af7386;border-radius:12px;background:#302134;color:#ffedcd;font:14px/1.5 system-ui;box-shadow:0 4px 22px #130f2080;pointer-events:none';
        document.body.append(notice);
      }
      const title='Астра · Координатор клуба '+v.club+' · '+orders.map(([id,x])=>'№'+id+(x==='skip'?' пропускаем':' ждём команды')).join(' · ')+'. Автовход и автостарт приостановлены.';
      if(notice.textContent!==title)notice.textContent=title;
    }
    async function consult(club,at){
      const k=cacheKey(club,at),now=Date.now()+skew,prev=GM_getValue(k);
      if(prev?.until>now && !(prev.checked<at && now>=at))return prev.value;
      if(checkingOrder?.k===k)return checkingOrder.task;
      const task=request(club,at).then(v=>{
        const last=GM_getValue(k);
        if(last?.checked>now)return last.value;
        const value=v||last?.value||null;
        GM_setValue(k,{checked:now,until:v&&now>=at&&!Object.values(v.orders||{}).includes('hold')?at+600000:now+(!v||at-now<=30000?5000:15000),value});
        GM_deleteValue(cacheKey(club,at-day));
        if(identify().clubId===club){
          showOrder(value);
          if(inArena && typeof schedule==='function' && !document.hidden)schedule(0);
        }
        return value;
      }).finally(()=>{if(checkingOrder?.task===task)checkingOrder=null});
      checkingOrder={k,task};
      return task;
    }
    function gate(plan){
      const c=identify().clubId,t=plan.at,now=Date.now()+skew;
      if(!managed(c)||now<t-300000||now>=t+600000)return '';
      const saved=GM_getValue(cacheKey(c,t));
      if(!saved || saved.until<=now || saved.checked<t && now>=t){
        consult(c,t).catch(()=>{});
        return 'Проверяю команду координатора';
      }
      const order=saved.value?.orders?.[plan.id];
      return order==='skip'?'По команде координатора пропускаем бой №'+plan.id:
        order==='hold'?'Бой №'+plan.id+' · ждём команды координатора':'';
    }
    function identify(){
      const user=identity();
      if(inArena && !user.clubId && state?.club && !state.spectator)user.clubId=String(state.club);
      return user;
    }
    function choice(plan){
      const {nick,clubId}=identify();
      const selected=GM_getValue(key(nick,plan.at)+':choice');
      if(selected?.early)return null;
      if(selected?.at===plan.at && (!clubId||clubId===selected.club)){
        if(selected.explicit || selected.multiple)return selected;
      }
      const fronts=document.querySelectorAll('[data-cw-server-clock][data-start="'+plan.at+'"],a[data-cw-header][data-start="'+plan.at+'"]');
      if(new Set(Array.from(fronts).filter(e=>e.dataset.phase!=='result').map(e=>e.dataset.battleId)).size>1)return null;
      return {id:String(plan.id)};
    }
    const key=(name,at)=>'astra:visit:'+name+':'+Math.floor(at/day)+(at%day===arenaAt?':arena':'');
    function mark(name,id,at){
      if(!name||!id||!at)return;
      const k=key(name,at)+':joined';
      if(GM_getValue(k)!==String(id))GM_setValue(k,String(id));
    }
    let busy=false;
    async function poll(){
      if(busy || document.hidden)return;
      busy=true;
      try{
        const now=Date.now()+skew;
        const name=identity().nick;
        if(!name)return;
        if(!inArena)enableAutoOnce('astra:panel:1:'+name);
        const arenaSlot=now%day>=normal+600000;
        const start=arenaSlot?arenaAt:normal, travelAt=start-300000;
        const preflight=arenaSlot?travelAt:start-420000;
        const slotAt=Math.floor(now/day)*day+start;
        if(now%day<preflight || now%day>=start+600000){showOrder(null);return;}
        const currentClub=identify().clubId;
        showOrder(managed(currentClub)?GM_getValue(cacheKey(currentClub,Math.floor(now/day)*day+start))?.value:null);
        const allowed=()=>{
          const prefs=GM_getValue('astra:panel:1:'+name);
          return !document.hidden && name && identity().nick===name && prefs?.auto && (!arenaSlot || prefs.arenaAuto!==false);
        };
        if(!allowed())return;
        if(arenaSlot && ![2,4,6].includes(new Date(slotAt).getUTCDay()) &&
           !document.querySelector('[data-duty="arena"][data-start="'+slotAt+'"]'))return;
        const k=key(name,slotAt), old=GM_getValue(k+':lock');
        if(old?.until>now)return;
        const claim=async()=>{
          const prior=GM_getValue(k+':lock');
          if(prior?.until>now)return;
          GM_setValue(k+':lock',{uid,until:now+15000});
          await new Promise(r=>setTimeout(r,180+Math.random()*250));
          if(GM_getValue(k+':lock')?.uid!==uid)return;
          const stale=Date.now()-performance.timeOrigin>=3600000;
          let entries=GM_getValue(k+':links') || ((!stale || arenaSlot) && parse(document,nav?.responseStart?performance.timeOrigin+nav.responseStart:Date.now(),start));
          if(!entries?.length && (arenaSlot || !inArena || stale && document.querySelector('a[data-cw-server-clock],a[data-cw-header]')) && now%day>=preflight && now%day<start+600000 &&
             !(GM_getValue(k+':checked',0)>now)){
            GM_setValue(k+':checked',now+(arenaSlot?(now<slotAt-30000?Math.min(30000,slotAt-30000-now):now<slotAt+30000?10000:60000):Math.min(90000,now%day<travelAt?travelAt-now%day:90000)));
            const response=await fetch('/',{credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
            if(response.ok){
              const received=Date.now(), html=await response.text();
              const template=document.createElement('template');
              template.innerHTML=html;
              entries=parse(template.content,received,start);
            }
          }
          if(!entries?.length || !allowed() || GM_getValue(k+':lock')?.uid!==uid)return;
          const {at}=entries[0],club=identify().clubId, multiple=entries.length>1;
          if(at!==slotAt || arenaSlot && multiple || entries.some(e=>e.at!==at) || multiple && entries.some(e=>!['attack','defend'].includes(e.duty)))return;
          const early=now%day<travelAt;
          if(!arenaSlot && (!early || multiple))GM_setValue(k+':links',entries);
          const priorChoice=GM_getValue(k+':choice');
          if(multiple && !club)return;
          const previous=priorChoice?.club===club && priorChoice?.at===at?priorChoice:null;
          const coordinated=managed(club);
          const decision=coordinated
            ?await consult(club,at):GM_getValue(cacheKey(club,at))?.value;
          if(!allowed() || GM_getValue(k+':lock')?.uid!==uid || identify().clubId!==club)return;
          const command=multiple?(decision?.id?decision:previous?.explicit?previous:null):null;
          const joined=GM_getValue(k+':joined');
          const match=command?entries.find(e=>e.id===String(command.id)&&e.duty===command.duty):
            entries.find(e=>e.id===joined)||entries.find(e=>e.duty==='attack')||(!multiple?entries[0]:null);
          if(!match || Date.now()+skew>=match.end)return;
          if(['hold','skip'].includes(decision?.orders?.[match.id])){
            GM_setValue(k+':lock',{until:now>=at && decision.orders[match.id]==='skip'?match.end:Math.min(match.end,now+(at-now<=30000?5000:15000))});
            return;
          }
          const opts=GM_getValue('astra:panel:1:'+name);
          if(String(opts?.skip?.id)===match.id && opts.skip.at===match.at)return;
          if(!allowed())return;
          const result={id:match.id,at,club,multiple,duty:match.duty,explicit:!!command,checked:now};
          if(early){
            if(coordinated)GM_setValue(k+':choice',{...result,early:true});
            GM_setValue(k+':lock',{until:at-300000});
            return;
          }
          GM_setValue(k+':choice',result);
          GM_setValue(k+':lock',{until:coordinated && now<at?Math.min(now+(at-now<=30000?5000:15000),at):match.end});
          const opened=GM_getValue(k)?.id;

          if(!opened)for(const delta of [1,2,3,7]){
            const old=key(name,slotAt-day*delta);
            for(const suffix of ['',':checked',':choice',':joined',':links',':lock'])GM_deleteValue(old+suffix);
          }
          if(opened===match.id || inArena && String(routeId)===match.id ||
             inArena && !arenaSlot && (!multiple || joined && (!command || Date.now()+skew>=at)))return;
          const active=GM_getValue('astra:running:v2');
          if(String(active?.id)===match.id && active.until>Date.now())return;
          if(arenaSlot && inArena && (running || starting || state?.phase==='battle' && state.end>Date.now()+skew)){
            GM_setValue(k+':lock',{until:now+5000});
            return;
          }
          if(!allowed() || identify().clubId!==club || Date.now()+skew>=match.end)return;
          // Navigate only the visible tab which won the shared visit lock.
          GM_setValue(k,{id:match.id,opened:true});
          try{location.assign(match.url)}
          catch{GM_deleteValue(k);GM_deleteValue(k+':lock')}
        };
        let acquired=false;
        if(navigator.locks?.request){
          try{await navigator.locks.request(k,{ifAvailable:true},lock=>{
            acquired=true;
            if(lock)return claim();
          })}catch{if(!acquired)await claim()}
        }else await claim();
      }catch{}finally{busy=false}
    }
    const tick=()=>{poll();const t=(Date.now()+skew)%day;setTimeout(tick,t>=normal-420000 && t<arenaAt+600000?5000:Math.min(60000,(normal-420000-t+day)%day+100))};
    if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',tick,{once:true});else Promise.resolve().then(tick);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)poll()});
    return {mark,choice,gate};
  }

  // Use only this room's samples. Boss powers may differ across pulses.
  function rememberPulse(history,i){
    if(!(i?.power>0))return;
    if(i.boss || i.pulse>0 && i.pulse%6===0){
      history.boss=Math.max(history.boss||0,i.power);
      if(i.monster)history.bosses[i.monster]=i.power;
    }else history.normal=i.power;
    // Server timestamps are independent of browser throttling and network latency.
    if(i.next>0 && i.pulse>0 && (!history.last || i.pulse>history.last.pulse)){
      const prev=history.last;
      if(prev && i.pulse===prev.pulse+1){
        const gap=i.next-prev.next;
        if(gap>=500 && gap<=30000){
          history.observed=gap;
          history.interval=gap===history.prevGap?gap:i.interval;
          history.prevGap=gap;
        }
      }
      history.last={next:i.next,pulse:i.pulse};
    }
  }
  // Compare time to victory, then the remaining HP at the deadline.
  // The light and reinforced rates are provisional until measured on the range.
  const raidSingle=706; // Battle 106: 45,900 from 65 individual cards before the interruption.
  // Club arena ends on the first destroyed crystal or the 20:25 deadline.
  // A shield is useful only to the extent that it absorbs incoming damage.
  function arenaPlan({hp,enemy,left,incoming,out,shield=0,total=1,oldLoss=0,oldWard=0}){
    if(!(hp>0 && enemy>0 && left>0))return null;
    const full=Math.max(0,out+oldLoss),hit=Math.max(0,incoming+oldWard);
    const credit=Math.min(shield,hit*Math.min(2,left));
    const reserve=Math.ceil(hit*Math.min(2,left));
    let best;
    function consider(count,level,cost,protection){
      const loss=Math.min(full,cost*count),ward=Math.min(hit,protection*count);
      const attack=full-loss,pressure=hit-ward;
      const eta=attack>0?enemy/attack:Infinity;
      const death=pressure>0?(hp+credit)/pressure:Infinity;
      const time=Math.min(left,eta,death);
      const ownHP=Math.max(0,Math.round(hp-Math.max(0,pressure*time-credit)));
      const enemyHP=Math.max(0,Math.round(enemy-attack*time));
      const margin=ownHP-enemyHP,win=margin>0;
      // Protect a small advantage against one more burst. Within safe wins
      // preserve the most HP. When behind, close the deficit first.
      const tier=win?(margin>=reserve || eta<=left?3:2):margin===0?1:0;
      const priority=[tier,tier===3?ownHP:margin,margin,ownHP,-loss,-count];
      const better=best&&priority.findIndex((v,i)=>v!==best.priority[i]);
      if(!best || better>=0 && priority[better]>best.priority[better])
        best={count,level,loss,ward,eta,death,ownHP,enemyHP,margin,win,priority};
    }
    consider(0,0,0,0);
    if(hit>0 && best.eta>1 && best.ownHP<hp){
      for(let k=1;k<=Math.min(100,total);k++){
        consider(k,1,90,85);
        consider(k,2,344,375);
        consider(k,3,550,515);
        consider(k,4,1021,674);
      }
    }
    return best;
  }
  function racePlan({hp,enemy,left,incoming,out,shield=0,total=1,oldLoss=0,oldWard=0,urgent=0,defender=false}){
    if(!(hp>0 && enemy>0 && left>0))return null;
    const n=Math.min(100,total),full=Math.max(0,out+oldLoss),hit=incoming+oldWard;
    const credit=Math.min(shield,hit*2);
    const baseTime=full?enemy/full:Infinity;
    const lossAt=t=>Math.max(0,t*hit-credit);
    const horizon=Math.min(left,baseTime);
    const gap=lossAt(horizon)-hp+Math.max(0,enemy-full*horizon)+1;
    const danger=urgent>0 || hit>0 && hp+credit<=hit*5 && baseTime>1;
    let best;
    function offer(count,level,loss,ward){
      const dps=Math.max(0,full-loss),eta=dps?enemy/dps:Infinity;
      const time=Math.min(left,eta);
      const residual=hp-Math.max(0,lossAt(time)-ward*time);
      const margin=residual-Math.max(0,enemy-dps*time);
      const alive=residual>0 && (!urgent || count>=urgent || eta<1);
      const win=alive && (eta<=left || margin>0 || defender && margin===0);
      const score=win?(eta<=left?1e9-time*1000:1e8)-loss*.001-count*.0001:
        (alive?0:-1e7)+Math.max(-9999999,Math.min(9999999,margin));
      if(!best || score>best.score)best={score,count,level,loss,ward,eta,win,margin};
    }
    offer(0,0,0,0);
    if(best.win || !hit)return best;
    for(let k=1;k<=n;k++){
      // Light defence uses only a gap in attack rank availability.
      offer(k,1,k*90,k*85);
      offer(k,2,k*344,k*375);
      if(danger || gap>375*n*horizon)offer(k,3,k*550,k*515);
      if(danger)offer(k,4,k*1021,k*674);
    }
    return best;
  }
  // Card hits contributed ~60% of attack damage in battle 106. Remove the
  // portion of pressure already in the measured window before forecasting.
  function raidETA(enemy,out,at,prior,loss){
    const {start,pressure=[],sampleStart=at}=prior;
    const factor=t=>{
      let f=1;
      for(const p of pressure)if(t>=start+p.after)f=p.factor;
      return 1+.6*(f-1);
    };
    const cuts=pressure.map(p=>start+p.after).filter(Number.isFinite);
    let from=sampleStart,area=0;
    for(const end of [...cuts.filter(t=>t>from && t<at),at]){
      area+=(end-from)*factor(from);from=end;
    }
    const baseline=out/(area>0?area/(at-sampleStart):factor(at));
    let t=at;
    for(const end of [...cuts.filter(x=>x>at),Infinity]){
      const dps=Math.max(0,baseline*factor(t)-loss);
      if(dps && enemy<=dps*(end-t)/1000)return (t-at)/1000+enemy/dps;
      if(!Number.isFinite(end))return Infinity;
      enemy-=dps*(end-t)/1000;t=end;
    }
  }
  function invasionPlan(v,at,left,out,total,previous,history={},prior={}){
    const i={...v.invasion},hp=v.attackHP,enemy=v.defendHP;
    if(history.interval>0 && history.observed===history.interval && history.last?.next===i.next)
      i.interval=history.interval;
    if(!(hp>0 && enemy>0 && left>0 && i.interval>0 && i.power>0))return null;
    const next=i.next>0?i.next:at+i.interval;
    const skip=Math.max(0,Math.ceil((at-next)/i.interval));
    const pulse=Math.max(1,i.pulse||1)+skip;
    const normal=history.normal||i.power,boss=history.boss||(i.boss?i.power:normal);
    const power=skip?(pulse%6===0?boss:normal):i.power;
    const seconds=Math.max(.1,(next+skip*i.interval-at)/1000);
    const rate=(5*normal+boss)*1000/i.interval/6;
    const cap=Math.min((prior.pool??total)*(i.interval<=2500?1200:raidSingle),v.estimated?Infinity:v.shieldMax||Infinity);
    let loss=0,eta,regular=0,heavy=0,goal=0,shortfall=0;
    // Only charge for additional protection. The observed DPS already includes
    // time lost to shields in the last sample. Keep a 20k reserve where possible.
    for(let pass=0;pass<5;pass++){
      eta=raidETA(enemy,out,at,prior,loss);
      const horizon=Math.min(left,eta);
      const n=Math.max(0,1+Math.floor((1000*horizon+at-next)/i.interval)-skip);
      const bosses=n?Math.floor((pulse+n-1)/6)-Math.floor(pulse/6)+Number(skip?pulse%6===0:!!i.boss):0;
      const plain=n-bosses;
      const incoming=n?power+(n-1)*normal+(bosses-+(skip?pulse%6===0:!!i.boss))*(boss-normal):0;
      const need=Math.max(0,incoming-hp+Math.min(20000,hp));
      // Prefer the boss, spread the remainder over regular pulses. For the last
      // few waves redistribute any shortfall before it becomes lethal.
      const cycle=need*6/Math.max(1,n);
      const maxBoss=Math.min(cap,boss),maxNormal=Math.min(cap,normal);
      heavy=bosses?Math.min(maxBoss,boss*(cycle>boss*.8 ? .8 : .6),need/bosses):0;
      regular=plain?Math.min(maxNormal,Math.max(0,need-heavy*bosses)/plain):0;
      if(bosses)heavy=Math.min(maxBoss,Math.max(heavy,(need-regular*plain)/bosses));
      goal=n?Math.ceil(Math.min(power,i.boss?heavy:regular)):0;
      shortfall=Math.max(0,need-heavy*bosses-regular*plain);
      const extra=Math.max(0,(need-shortfall)/Math.max(1,horizon)-(prior.absorbed||0));
      const nextLoss=Math.min(out*.25,extra*(1+600/raidSingle));
      if(Math.abs(nextLoss-loss)<1 || pass===4)break;
      loss=nextLoss;
    }
    const urgent=i.next>at && seconds<=5 && seconds<=left && power>=hp+(v.shield||0) && enemy>out*seconds?
      Math.min(total,Math.ceil((power-hp+1-(v.shield||0))/raidSingle)):0;
    if(skip || !(i.next>at) || seconds>left || seconds>eta)goal=0;
    if(urgent)goal=Math.max(goal,power-hp+1);
    const count=Math.min(total,Math.max(urgent,Math.ceil(Math.max(0,goal-(v.shield||0))/raidSingle)));
    const plan={interval:i.interval,count,goal,regular,heavy,shortfall:Math.round(shortfall),level:urgent?4:count?1:0,loss,ward:0,eta,urgent,pulse:i.next};
    return [plan.count,Math.round(rate),Math.round(out),Math.ceil(hp/rate),Math.ceil(Math.min(left,plan.eta)),plan];
  }
  function shieldAction(s,level,now,lastLight){
    if(!level || !s.view?.home || s.view.shield==null ||
       (!s.view.estimated && s.view.shield>=s.view.shieldMax))return false;
    if(s.view.invasion && (s.series?.rank || s.charge>=100 && s.canUlt))return false;
    const charged=s.charge>=100 && s.canUlt && s.laneFree && !s.ultDelay;
    if(charged)return level>=3 && s.guardSpend && (s.view.estimated ||
      s.view.shieldMax-s.view.shield>=(s.current?.guardUlt?.b||9792));
    if(s.series?.rank)return level>=2 && s.guardSpend && !s.handOnly;
    if(level===4)return true;
    if(level!==1 || now-lastLight<10000 || !s.hand?.length)return false;
    return s.hand.every(r=>s.rankWait?.[r]>200);
  }
  // Use the same inventory, personal limits and exact-hand checks as an ordinary
  // single. Attack cooldowns do not block a shield. Verification locks still do.
  function raidMove(s){
    const power=s.current?.guardPower || (s.guarding?s.power:defaultPower);
    const one={...s,guarding:true,canUlt:false,maxBatch:1,series:s.series?{used:[]}:null,
      power,weak:null,multiplier:1,beam:s.current?.shieldPower||170,
      cooling:Object.fromEntries(ranks.map(r=>[r,blocked('verify-'+r)]))};
    const resting=s.hand.filter(r=>s.rankWait?.[r]>200);
    if(resting.length && s.guardSpend){
      const trial=decide({...one,cooling:Object.fromEntries(ranks.map(r=>[r,one.cooling[r] || !resting.includes(r)]))},mode,cfg);
      if(trial.kind==='card')return trial;
    }
    return decide(one,mode,cfg);
  }
  function astraTeam(){
    let bidAt=0,raidLogAt=0,loggedInterval=0,lastBidPulse=0,rejectedPulse=0,allocation=false,lastPower=0,reconnectAt=0,caps=false,canPlayAt=0,planAt=0,queueAt=0,planCandidate='',candidateAt=0;
    let previousStrategy='',lastFailure='',assignedAt=0,storage='',firstJoin=0,socket=null,key='',member='',next=0,until=0,attempt=0,view=null,role=null,last='',sentAt=0,sample=null;
    let history={bosses:{}},plan=null,lastLight=-Infinity,lastPulse=0;
    let forecast=null,status='',series=[],local=0,decision=0,latest=null;
    const connected=()=>socket?.readyState===1;
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden && latest && connected()){
        latest.play=0;try{report(true)}catch{}
      }
    });
    function close(reset=true){
      const old=socket;socket=null;
      if(old)try{old.close()}catch{}
      if(reset){raidLogAt=loggedInterval=lastBidPulse=0;planAt=canPlayAt=queueAt=candidateAt=0;planCandidate=previousStrategy='';history={bosses:{}};plan=null;lastLight=-Infinity;lastPulse=rejectedPulse=0;key='';assignedAt=0;role=null;latest=null;next=until=attempt=0;local=0;forecast=null;series=[];sample=null;decision=0;status=''}
    }
    function level(){
      if(!latest || !role?.[2])return 0;
      const now=Date.now(),fresh=connected() && now-assignedAt<15500;
      if(latest.s.view.invasion && !fresh)return 0;
      const count=fresh?role[4]:local;
      const s=latest.s;
      if(s.view.invasion){
        const i=s.view.invasion,remaining=i.next-s.at;
        if(!(remaining>0 && remaining<=Math.min(5000,s.view.shieldDuration??18000,s.left*1000)) ||
           s.view.shield==null || !(i.power>0) || s.view.shield>=i.power)return 0;
        const lethal=i.power>=s.view.attackHP+s.view.shield;
        if(rejectedPulse===i.next)return 0;
        if(role[6]===1)return role[2]<=count?4:0;
        if(!forecast || now-forecast[0]>6500 || plan?.pulse!==i.next)return 0;
        if(!lethal && (lastPulse===i.next || remaining>3000))return 0;
        if(allocation && role.length===12){
          if(lethal && role[9]!==i.pulse && count)return role[2]<=Math.min(count,plan.urgent)?4:0;
          if(role[9]!==i.pulse || !role[10] || s.view.shield>=role[11])return 0;
          return lethal?4:1;
        }
        if(!count || s.view.shield>=plan.goal)return 0;
        if(lethal)return role[2]<=count?4:0;
        const pool=role[8]??role[3];
        if(!s.guardSpend || !pool || role[2]>pool)return 0;
        const slots=Math.min(pool,count,plan.count);
        const offset=slots*Math.max(0,(i.pulse||1)-1)%pool;
        return (role[2]-1+pool-offset)%pool<slots?1:0;
      }
      if(!count || role[2]>count)return 0;
      if(fresh && role[6]===1)return 4;
      if(s.view.siege!=='pair')return 4;
      if(!forecast || now-forecast[0]>6500)return 0;
      if(role[2]<=plan?.urgent)return 4;
      if(!caps && count>1 && count===role[3] && count>local && fresh)return 4;
      return role[2]<=local ? plan?.level||0 : count>local && fresh ? 1 : 0;
    }
    function target(v){
      const l=level();
      if(!l)return false;
      const s=latest.s;
      if(v.siege!=='pair')return true;
      if(v.invasion){
        if(s.series?.rank || s.charge>=100 && cfg.ult)return false;
        if(!v.estimated && v.shield>=v.shieldMax)return false;
        const move=raidMove(s);
        return move.kind==='card' || l===4 && move.kind==='beam';
      }
      const options=effective(s,cfg);
      const canUlt=s.canUlt && options.ult && s.charge>=100 && canAffordUlt(s,options);
      const series=s.series?.rank;
      if((l===2 || l===3 && !canUlt) && (!options.batch || !series || !canSpendSeries(s,options,series)))return false;
      if(l===2 && !v.estimated && v.shieldMax-v.shield<3*(s.current?.guardPower?.[series]||0))return false;
      return shieldAction({...s,canUlt,view:v},l,Date.now(),lastLight);
    }
    function analyse(s,now){
      const v=s.view,side=s.side==='attack', hp=side?v.attackHP:v.defendHP,enemy=side?v.defendHP:v.attackHP;
      const total=role?.[3]||1, k=role?.[4]??1;
      rememberPulse(history,v.invasion);
      const changedWave=v.invasion && v.invasion.next!==plan?.pulse;
      const critical=v.invasion?.next>s.at && v.invasion.next-s.at<=5000 && v.invasion.power>=hp+(v.shield||0);
      const fast=v.invasion && (history.interval||v.invasion.interval)<=2500;
      const finalArena=v.clubArena && !v.invasion && s.left<=30;
      if((now-decision<(fast?500:finalArena?1000:2000) && !changedWave && !(critical && !plan?.urgent && now-decision>=250))||!hp||(!v.invasion && (v.shield==null||!v.shieldMax)))return;
      decision=now;
      series.push({now,at:s.at,next:v.invasion?.next,power:v.invasion?.power,hp,enemy,shield:v.shield,guard:s.guarding,blocked:s.current?.blocked});
      series=series.filter(x=>now-x.now<=(v.invasion?30000:finalArena?8000:16000));
      const old=series[0],dt=(now-old.now)/1000;
      if(dt<4 && !fast && !(v.invasion && v.invasion.power>=hp+(v.shield||0)))return;
      const incoming=dt?Math.max(0,(old.hp-hp)/dt):0,out=enemy && dt?Math.max(0,(old.enemy-enemy)/dt):0;
      if(v.siege!=='pair'){
        local=incoming>0 && v.shield<=v.guardAt?Math.min(total,k+1):v.shield>=v.strikeAt?0:k;
        forecast=[now,local,Math.round(incoming),0,incoming?Math.ceil(hp/incoming):null,null];
        return;
      }
      if(!enemy || !(s.left>0))return;
      const assigned=Math.min(k,plan?.count||0);
      const fraction=assigned?assigned/plan.count:0;
      const oldLoss=(plan?.loss||0)*fraction,oldWard=(plan?.ward||0)*fraction;
      if(v.invasion){
        const pulses=new Map(series.filter(x=>x.next>old.at && x.next<=s.at).map(x=>[x.next,x.power]));
        const absorbed=dt?Math.max(0,[...pulses.values()].reduce((n,x)=>n+x,0)/dt-incoming):0;
        const result=invasionPlan(v,s.at,s.left,out,total,k,history,{
          absorbed,pool:role?.[6]===0?role[8]:undefined,start:s.current?.start,pressure:s.current?.pressure,sampleStart:old.at});
        const proposed=result?.[5];
        if(!proposed){forecast=plan=null;local=0;return}
        // Lock the ordinary goal within a pulse, except for a lethal hit.
        if(changedWave || !plan || fast && proposed.goal>plan.goal && !s.view.shield || proposed.urgent || plan.urgent || proposed.eta<=3){
          plan=proposed;planAt=now;local=plan.count;
        }
        forecast=[now,local,...result.slice(1,5)];
        if(plan.interval!==loggedInterval || now-raidLogAt>=30000){
          loggedInterval=plan.interval;raidLogAt=now;
          records?.diagnostic(mode,'Нашествие · '+plan.interval+' мс · удар '+v.invasion.power+' · цель '+plan.goal+' · щит '+(v.shield||0)+' · группа '+(role?.[8]??total));
        }
        return;
      }
      const available=v.clubArena && role?.[6]===0 ? role[8]??total : total;
      const proposed=(v.clubArena?arenaPlan:racePlan)({hp,enemy,left:s.left,incoming,out,shield:v.shield,total:available,oldLoss,oldWard:incoming?oldWard:0,defender:!side});
      const signature=proposed.level+'-'+proposed.count;
      if(planCandidate!==signature){planCandidate=signature;candidateAt=now}
      if(!plan || proposed.level===4 || proposed.eta<=3 ||
         v.clubArena && (finalArena || proposed.win!==plan.win || now-planAt>=2000) || (now-planAt>=6000 && (now-candidateAt>=2000 || now-planAt>=12000))){
        plan=proposed;planAt=now;
      }
      local=plan?.count||0;
      forecast=[now,local,Math.round(incoming),Math.round(out),
        incoming?Math.ceil(hp/incoming):null,out?Math.ceil(enemy/out):null];
    }
    function report(force=false){
      if(!connected()||!latest)return;
      const {s,play}=latest,now=Date.now();
      const eligible=+!!(s.guardSpend && s.current?.cardsAllowed!==false && (!s.view.invasion || s.view.shield!=null));
      let urgent=plan?.urgent||0;
      if(urgent && role?.[8]!=null && role[8]<urgent){
        const gap=s.view.invasion.power-s.view.attackHP-(s.view.shield||0)+1-role[8]*raidSingle;
        urgent=Math.min(role[3],role[8]+Math.ceil(Math.max(0,gap)/170));
      }
      const i=s.view.invasion;
      let bid=null;
      if(allocation && i?.pulse>0 && i.next>s.at && role?.[6]!==1 && plan?.pulse===i.next){
        const used=lastPulse===i.next;
        let amount=used?lastPower:0,priority=used?3:0;
        if(!used && s.view.shield!=null && rejectedPulse!==i.next && play && !s.safety && !s.badConnection && !s.series?.rank && !(s.charge>=100 && cfg.ult) &&
           (s.current?.ready||0)<i.next-120 && (plan.goal>0 || role?.[11]>0)){
          const move=raidMove(s);
          if(move.kind==='card' && eligible){
            amount=Math.round(move.power);priority=s.rankWait?.[move.rank]>200?2:1;
          }else if(move.kind==='beam' && urgent){amount=s.current?.shieldPower||170;priority=1}
        }
        bid=[i.pulse,plan.goal,amount,priority,s.view.shield||0];
      }
      const state=[play,local,eligible,urgent,!!i,...(bid && (bid[1] || bid[2])?bid.slice(0,4):[])].join('-');
      // New pulse takes priority over a refresh of the previous bid.
      const newPulse=bid && bid[0]!==lastBidPulse && plan.interval<=2500;
      if(!force && now-sentAt<10000 && (state===last || now-sentAt<(bid && plan.interval<=2500?650:500) && !newPulse))return;
      if(bid){if(newPulse)bidAt=now;lastBidPulse=bid[0];}
      const dt=sample?(now-sample.at)/1000:0;
      const rate=(x,y)=>dt>0 && x!=null && y!=null?Math.min(1000000,Math.max(0,Math.round((x-y)/dt))):0;
      const blocked=s.current?.blocked;
      const packet=['s',play,+s.guarding,rate(s.mine,sample?.damage),rate(blocked,sample?.blocked),local];
      if(caps)packet.push(eligible,+!!s.view.invasion,urgent);
      if(bid)packet.push(...bid);
      socket.send(JSON.stringify(packet));
      sample={at:now,damage:s.mine,blocked};
      last=state;sentAt=now;
    }
    function update(root,s){
      const now=Date.now(), c=s.current, club=String(c?.club|| (state?.id===s.ident && state.club) ||player().clubId||'');
      const start=c?.start|| (state?.id===s.ident && state.start) || autoStart.time?.(root,s) ||+document.querySelector('[data-start][data-battle-id="'+s.ident+'"]')?.dataset.start;
      if((c?.joined || root.dataset.joined==="true") && start && s.ident && !s.terminal && root.dataset.spectator!=='true' && [61200000,62100000].includes(start%86400000))
        travel.mark(player().nick,s.ident,start);
      if(!s.pvp||!s.view?.home||s.terminal||!s.ident||!['2','440'].includes(club)||root.dataset.spectator==='true'||
         !['attack','defend'].includes(s.side)||!start||![61200000,62100000].includes(start%86400000)||s.at<start-60000||s.at>=start+600000||
         !(running || starting || prefs.auto && (start%86400000!==62100000 || prefs.arenaAuto!==false) && (s.phase==='scheduled'||autoStart.armed()) && +prefs.skip?.id!==s.ident) ||
         !(c?.joined || root.dataset.joined==='true' || (!c && running && !s.safety && positionSide(root)) || (key && !c && running)) || c?.spectator){
        if(key)close();
        return;
      }
      const path='/group/'+s.ident+'/'+club+'/'+s.side;
      if(key!==path){
        close();key=path;firstJoin=now;
        if(s.view.siege!=='pair')local=1;
        storage='astra:team:'+club+':'+(c?.owner||player().nick);
        let saved=GM_getValue(storage);
        if(saved?.path!==path||saved?.start!==start){
          saved={path,start,id:crypto.randomUUID()};GM_setValue(storage,saved);
        }
        member=saved.id;
        if(saved.role?.[2]>0){role=saved.role;assignedAt=saved.assignedAt||0}

      }
      const waiting=s.phase==='scheduled' && prefs.auto;
      const play=+((waiting || starting || running && s.phase==='battle' && !s.safety) && !s.badConnection && !document.hidden &&
        now>=manualUntil && !anyModal() && (!s.noHero||s.guardSpend));
      if(play)canPlayAt=now;
      const brief=running && !document.hidden && !anyModal() && now>=manualUntil && canPlayAt && now-canPlayAt<3000;
      latest={s,play:play || +!!brief};
      if(play && running && s.phase==='battle')analyse(s,now);
      if(socket && now>until+3000){close(false);next=now}
      if(!socket && now>=next){
        next=now+Math.min(30000,2000*2**Math.min(4,attempt++))+Math.random()*1000;
        until=now+6000;
        caps=allocation=false;reconnectAt=now;
        const ws=socket=new WebSocket('wss://animesss-astra-team.inaricyn69.workers.dev'+key);
        ws.onopen=()=>{
          if(socket!==ws)return;
          ws.send(JSON.stringify(['join',member,latest.play]));
          report(true);
        };
        ws.onmessage=e=>{
          if(socket!==ws)return;
          let v;try{v=JSON.parse(e.data)}catch{return}
          if(Array.isArray(v) && v[0]==='caps' && v[1]===1 && !caps){caps=true;allocation=v[2]===2;report(true);return}
          if(!Array.isArray(v)||v[0]!=='role'||!(v.length===6 || caps && (v.length===8 || v.length===9 || allocation && v.length===12))||!v.slice(1,9).every(x=>Number.isInteger(x)&&x>=0&&x<=150)||
             (v.length===12 && (!v.slice(9).every(x=>Number.isSafeInteger(x)&&x>=0&&x<=1000000) || v[10]>1)) ||
             v[2]>v[3]||v[4]>v[3]||v[3]>v[5])return;
          const changed=!role || role[1]!==v[1] || role[4]!==v[4];
          role=v;assignedAt=Date.now();until=assignedAt+15500;attempt=0;
          if(v[2] && (changed || GM_getValue(storage)?.role?.[2]!==v[2]))
            GM_setValue(storage,{path:key,start,id:member,role:v,assignedAt});
          if(changed && assignedAt-queueAt>=5000){
            queueAt=assignedAt;
            const msg='Очередь №'+v[1]+' · щиты '+v[4]+'/'+v[3];
            if(running)records?.diagnostic(mode,msg);
            else records?.preflight?.(s.ident,mode,msg);
          }
          schedule(0);
        };
        ws.onclose=()=>{if(socket===ws){socket=null;next=Math.max(next,Date.now()+1500);if(running)records?.diagnostic(mode,'Координатор · связь потеряна')}};
      }
      report();
      status=role?'№'+role[1]+' · '+(connected() && now-assignedAt<15500?'в группе '+role[5]+' · защита '+role[4]+'/'+role[3]:'связь потеряна · локально'):
        'Жду координатора · пока атака';
    }
    window.addEventListener('pagehide',()=>close());
    return {tick(root,s){
      try{update(root,s)}catch(err){
        status='Координатор недоступен';
        if(lastFailure!=='update')records?.diagnostic(mode,'Сбой координатора · '+err?.name);
        lastFailure='update';return;
      }
      if(running && s.view?.invasion && !s.safety){
        const failure=!key?'нет группы':!connected() && Date.now()-firstJoin>2500?'нет соединения':
          connected() && !role && Date.now()-firstJoin>3000?'нет ответа':'';
        if(failure && failure!==lastFailure)records?.diagnostic(mode,'Координатор · '+failure+' · атака');
        lastFailure=failure;
      }
      const el=ui?.querySelector('[data-team-info]');
      const raid=s.view?.invasion;
      const hit=raid?.next>s.at && raid.power>0?' · '+(raid.boss?'Босс':'Удар')+' '+raid.power+' через '+Math.ceil((raid.next-s.at)/1000)+' с':'';
      const goal=raid && role?.[6]===1?' · вручную':raid && plan?.pulse===raid.next?
        ' · цель щита '+(role?.length===12 && role[9]===raid.pulse?role[11]:plan.goal):'';
      const warning=raid && plan?.shortfall>0?' · не хватает защиты':raid && plan?.eta>s.left?' · не успеваем по урону':'';
      const outlook=s.view?.clubArena && !raid && plan?.ownHP!=null && role?.[6]!==1 && forecast && Date.now()-forecast[0]<6500?
        ' · Прогноз HP к концу боя · мы '+plan.ownHP.toLocaleString('ru-RU')+' · соперник '+plan.enemyHP.toLocaleString('ru-RU')+
        (plan.margin===0?' · ничья':plan.margin>0?' · ведём':' · отстаём'):'';
      const label=(status || (s.view?.home?'Автоматическое распределение':''))+hit+goal+warning+outlook;
      const strategy=key && role && s.view?.siege==='pair'?' · '+['Наступление','Лёгкая защита','Серии в щит','Усиленное сдерживание','Критическая защита'][level()]:'';
      if(running && strategy && strategy!==previousStrategy)records?.diagnostic(mode,'Тактика'+strategy);
      previousStrategy=strategy;
      if(el && el.dataset.strategy!==strategy)el.dataset.strategy=strategy;
      if(el)el.dataset.teamSide=s.view?.invasion?'attack':'';
      if(el&&el.textContent!==label+strategy)el.textContent=label+strategy;
      const estimate=forecast && latest?.play && role && Date.now()-forecast[0]<6500 ? JSON.stringify(forecast):'';
      if(el&&el.dataset.estimate!==estimate)el.dataset.estimate=estimate;
    },close,target,level,
    refused(){rejectedPulse=lastPulse;lastPower=0;lastPulse=0},
    spent(s,move){if(s.guarding){lastPower=Math.round(move.power||s.current?.shieldPower||170);lastLight=Date.now();lastPulse=s.view?.invasion?.next||0}},
    active:()=>!!key,pending:()=>{
      const v=latest?.s.view;
      const danger=v?.invasion?.power>=v?.attackHP+(v?.shield||0);
      if(v?.invasion && plan?.interval<=2500 && plan.goal>(v.shield||0) && latest.play &&
         plan.pulse===v.invasion.next && latest.s.guardSpend && role?.[6]!==1 &&
         !latest.s.series?.rank && !(latest.s.charge>=100 && cfg.ult)){
        // A prior pulse's slot is not a decision for the current strike.
        const now=Date.now();
        if(!connected() && now-reconnectAt<300)return true;
        if(allocation && lastBidPulse===v.invasion.pulse && role?.[9]!==lastBidPulse && now-bidAt<180)return true;
      }
      if(v?.invasion)return !!key && danger && (!role || !connected() || Date.now()-assignedAt>=15500) && Date.now()-reconnectAt<350;
      return !!key && !role && Date.now()-firstJoin<650;
    }};
  }

  function player(){
    const link=document.querySelector('.header__group-menu a[href*="/user/"]');
    const match=link?.pathname?.match(/^\/user\/([^/]+)\/?$/);
    let nick='';
    try{nick=accountName() || (match && match[1]!=='cards'?decodeURIComponent(match[1].replace(/\+/g,' ')):'');}catch{}
    const club=Array.from(document.querySelectorAll('a[href*="/clubs/"]')).find(a=>a.textContent.trim()==='Мой клуб');
    return {nick:nick.trim(),clubId:club?.pathname?.match(/^\/clubs\/(\d+)/)?.[1]};
  }
  const journal=practice?null:astraQueue({endpoint:'https://animesss-astra-logs.inaricyn69.workers.dev/report',publicReport:true,version:'1.13.0',battle:inBattle,identity:player});
  const preferences=astraPreferences(), autoStart=practice?null:astraAutoStart(), travel=practice?null:astraTravel(player,inBattle), team=practice?null:astraTeam();
  const services=practice?null:astraServices({version:'1.13.0',base:'https://raw.githubusercontent.com/Grizordin/Astra/main',download:'https://raw.githubusercontent.com/Grizordin/Astra/main/AnimeSSS_astra_autobattle.user.js',access:'https://animesss-astra-logs.inaricyn69.workers.dev/report',identity:player});
  if(!inBattle)return;
  const site=typeof unsafeWindow!=='undefined'?unsafeWindow:window;
  const ranks = ['e', 'd', 'c'];
  const stockRanks = [...ranks,'b'];
  const quickOptions = ['off','eee','ddd','ccc','bbb'];
  const quickArena = root => root?.dataset.quickRank === 'true' ||
    (root?.dataset.quickRank !== 'false' && !!root?.querySelector('[data-war-ranks]:not([hidden]) [data-war-rank]'));
  function effective(s, options) {
    if (s.guarding && !s.guardSpend) return {...options,ult:false,combo:''};
    if (!s.quick) return options;
    const combo=options.quickCombo;
    const ult=quickOptions.includes(combo) && combo!=='off';
    return {...options, combo:ult?combo:'', ult, refill:true};
  }
  const cost = { e: 1, d: 1.8, c: 3.3 };
  const defaultPower = { e: 300, d: 600, c: 1200 };
  const modes = {pace:'Смешанный', max:'Максимум'};
  const lowerRank = value => typeof value === 'string' && /^[cde]$/i.test(value) ? value.toLowerCase() : '';
  const number = x => (typeof x === 'number' || typeof x === 'string' && /^\d+$/.test(x)) &&
    Number.isFinite(+x) && +x >= 0 ? +x : null;
  const int = x => Number.isSafeInteger(number(x)) ? +x : null;
  const bounded = (v, min, max, fallback) => Math.min(max, Math.max(min, int(v) ?? fallback));
  const clock = () => Date.now();
  const fmt = x => x == null ? '—' : Math.round(x).toLocaleString('ru-RU');
  const cardsOf = s => Array.from(s || '').map(lowerRank).filter(Boolean).sort().join('');
  const routeId = int(route?.[1] || query.get('battle_id') || query.get('id'));
  // Independent of the script version. Bump only for an intentional settings reset.
  const settingsRevision=1;
  const configKey = 'astra.autobattle.pve.'+settingsRevision;
  let panelKey='', prefs={};
  const modeKey=name=>(panelKey||configKey)+'.'+name;
  function readPrefs(){
    try { return GM_getValue(panelKey,null)||prefs; } catch { return prefs; }
  }
  function remember(changes){
    prefs={...readPrefs(),...changes};
    try { GM_setValue(panelKey,prefs); } catch { /* tab only without a userscript manager */ }
  }
  // Also called by travel on non-arena pages, before the combat engine initializes.
  function enableAutoOnce(key){
    const old=GM_getValue(key,null);
    if(old?.autoPreset===1)return old;
    const next={...old,auto:true,autoPreset:1};
    GM_setValue(key,next);
    return next;
  }
  function initPrefs(root){
    const account=accountName() || (typeof player==='function' && player().nick) || root.dataset.userId || '';
    panelKey='astra:panel:'+settingsRevision+':'+account;
    prefs=readPrefs();
    if(account && prefs.autoPreset!==1){
      try{prefs=enableAutoOnce(panelKey);}catch{/* No persistent storage: keep manual controls. */}
    }
    if(prefs.damagePreset!==1){
      // Reset both profiles once per account, independently of the current battle.
      for(const name of Object.keys(modes))storeMode(name,defaults(name));
      remember({damagePreset:1,mode:'max',notice:true,defense:'manual',spend:false,
        folded:false,limitsOpen:false,explicit:prefs.auto!=null});
    }
    if(!Object.hasOwn(modes,prefs.mode))
      remember({mode:'pace',notice:true});
    mode=prefs.mode;
    cfg=loadOptions(mode);
    if(mode!=='pace')loadOptions('pace'); // Migrate an inactive mixed profile too.
    smartDefense=true;
  }
  function storeMode(name,options){
    try { preferences.setItem(modeKey(name),JSON.stringify(options)); } catch { /* tab only */ }
  }
  function defaults(mode) {
    return {
      ult:true, combo:mode === 'max' ? 'ccc' : 'cde', refill:true,
      batch:true, siteSeries:true, weakFirst:false, margin:15, minDps:mode==='pace'?900:0,
      ...(mode==='pace'?{minDpsRevision:1}:{}),
      quickCombo:mode==='max'?'bbb':'off',
      limit:{e:null,d:null,c:null,b:null}, keep:{e:0,d:0,c:0,b:0}
    };
  }
  function loadOptions(mode) {
    const prefs = defaults(mode);
    try {
      const saved=preferences.getItem(modeKey(mode));
      const stored = JSON.parse(saved ?? (settingsRevision===1?preferences.getItem(configKey + '.' + mode):null));
      if (!stored) return prefs;
      for (const k of ['ult','refill','batch','siteSeries','weakFirst']) {
        if (typeof stored[k] === 'boolean') prefs[k] = stored[k];
      }
      if (['ccc','cde'].includes(stored.combo)) prefs.combo = stored.combo;
      // Existing opt-outs and support-only preferences never migrate to paid damage.
      if (quickOptions.includes(stored.quickCombo)) prefs.quickCombo=stored.quickCombo;
      else if (!prefs.ult || prefs.combo!=='ccc') prefs.quickCombo='off';
      prefs.margin = bounded(stored.margin,0,90,15);
      if (mode==='pace') {
        // Reset only the target once. Preserve a subsequent explicit zero.
        if(stored.minDpsRevision===prefs.minDpsRevision)
          prefs.minDps=bounded(stored.minDps,0,99999,prefs.minDps);
        else if(saved!=null)
          storeMode(mode,{...stored,minDps:prefs.minDps,minDpsRevision:prefs.minDpsRevision});
      }
      for (const r of stockRanks) {
        prefs.limit[r] = int(stored.limit?.[r]);
        prefs.keep[r] = int(stored.keep?.[r]) ?? 0;
      }
    } catch { /* The default settings also work without persistent storage. */ }
    return prefs;
  }

  // Pure decision logic. Rates are HP per second, not numbers of button presses.
  function paceFor(s, history, margin) {
    if (s.pvp) {
      if (!Number.isFinite(s.lead) || !(s.left>0)) return null;
      // A tie favours the owner. Estimate the change of the lead, not raw damage:
      // shields absorb attacks, and either team can change its tactics.
      const first=history[0], last=history.at(-1);
      const span=first && last ? (last.at-first.at)/1000 : 0;
      const team=span>=5 && Number.isFinite(first.lead) ? (s.lead-first.lead)/span : null;
      const horizon=Math.min(Math.max(1,s.left),Math.max(5,margin));
      const gap=(s.side==='attack'?1:0)-s.lead;
      const goal=Math.max(0,gap/horizon);
      const falling=Math.max(0,-(team||0));
      const need=gap>0 && s.left<=margin+3 ? Infinity :
        gap+falling*horizon>0 ? Math.max(0,gap/horizon+falling) : 0;
      return {team,goal,gap,need,netTarget:Math.max(0,Math.ceil(gap/s.left))};
    }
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

  // Smooth the player's own damage over a short window. A burst can pay for a few
  // basic hits. The team's required contribution always wins if it is higher.
  function personalGoal(s,history,minimum) {
    if (!minimum || s.guarding) return 0;
    const first=history[0],last=history.at(-1);
    if (!first || !last || first.mine==null || last.mine==null || last.mine<first.mine) return minimum;
    const dt=(last.at-first.at)/1000;
    if (dt<2) return minimum;
    const debt=minimum*dt-(last.mine-first.mine);
    return Math.max(0,minimum+debt/Math.min(dt,5));
  }

  function available(s, cfg, r) {
    const spent = s.spent[r], limit = cfg.limit[r];
    const budget = limit == null ? Infinity : spent == null ? 0 : Math.max(0,limit-spent);
    // An exact, playable hand slot proves the existence of one card, never a
    // batch or an ultimate. An unknown reserve cannot be spent.
    if (s.stock[r]==null && !cfg.keep[r] && s.exactHand?.includes(r))
      return Math.min(budget,1);
    return Math.min(budget,Math.max(0,(s.stock[r] ?? 0) - cfg.keep[r]));
  }
  function ultShortage(s,cfg) {
    const r=cfg.combo?.[0];
    if(!stockRanks.includes(r) || cfg.combo!==r.repeat(3))return 'Выберите ранг ульты';
    const name=cfg.combo.toUpperCase();
    if(s.cooling[r])return 'Откат ранга '+r.toUpperCase();
    if(cfg.limit[r]!=null){
      if(cfg.limit[r]<3)return name+' · для ульты нужен лимит от 3 карт';
      if(s.spent[r]==null)return name+' · жду счётчик расхода для лимита';
      if(cfg.limit[r]-s.spent[r]<3)return name+' · лимит не позволяет потратить 3 карты';
    }
    if(s.stock[r]==null)return name+' · жду подтверждения запаса';
    const n=s.stock[r];
    if(n<3)return name+' · доступно '+n+' из 3 карт';
    if(n-cfg.keep[r]<3)return name+' · 3 карты затронут резерв';
    return '';
  }
  function canAffordUlt(s, cfg) {
    if (s.quick) {
      return !ultShortage(s,cfg);
    }
    return ranks.every(r => {
      const quantity = cfg.combo.split(r).length-1;
      if (!quantity) return true;
      if (s.open?.[r]!=null && s.open[r]<quantity && s.current?.counts?.[r]==null) return false;
      if (cfg.limit[r] != null && (s.spent[r] == null || s.spent[r]+quantity > cfg.limit[r])) return false;
      const reserved = s.slots.split(r).length-1;
      if (s.stock[r] == null) return reserved >= quantity && cfg.keep[r] === 0;
      // The UI's stock may include reserved cards. Do not count them twice.
      if (reserved >= quantity && !cfg.keep[r]) return true;
      return available(s,cfg,r) >= quantity;
    });
  }

  function wardRoom(s){
    const v=s.view;
    return !s.guarding || v?.estimated || v?.shield==null || !(v.shieldMax>0) ? Infinity :
      Math.max(0,v.shieldMax-v.shield);
  }
  function fitsBBB(s,combo){
    if(!s.guarding || combo!=='bbb')return true;
    const power=s.shownWard || s.current?.guardUlt?.b;
    return !power || wardRoom(s)>=Math.min(power,s.view?.shieldMax||Infinity);
  }
  function decide(s, mode, cfg) {
    cfg=effective(s,cfg);
    const hasBeam=!s.noHero && s.beamReady!==false;
    const free = (reason) => hasBeam ? {kind:'beam',reason} : {kind:'wait',reason:'SSS недоступен'};
    if (!wardRoom(s)) return {kind:'wait',reason:'Щит заполнен'};
    if (s.guarding && !s.guardSpend) return free('Бесплатный щит');
    const pace = mode === 'pace' ? s.pace : null;
    const beam = hasBeam ? s.beam * (s.awake ? 1.5 : 1) * s.multiplier : 0;
    const floor=mode==='pace' && !s.guarding && cfg.minDps ? (s.personalNeed??cfg.minDps) : 0;
    const needed = Math.max(pace?.need??0,floor)*s.interval;
    const useCards = mode === 'max' || (mode === 'pace' && (needed > beam * 1.06 || floor*s.interval>beam));
    // An awarded series is independent of the hand. Spending it starts the next cycle. Never substitute a different rank or quantity.
    const award=s.series?.rank;
    const trio=award && s.series.ready && s.inReach!==false && !s.handOnly && cfg.batch &&
      s.maxBatch>=3 && !s.cooling?.[award] && canSpendSeries(s,cfg,award) ?
      {kind:'card',rank:award,count:3,award:true,cost:3*cost[award],
        power:3*s.power[award]*s.multiplier*(s.weak===award?s.weakFactor:1),
        reason:'Серия ×3 '+award.toUpperCase()} : null;
    const ultimate = cfg.ult && fitsBBB(s,cfg.combo) && s.canUlt && canAffordUlt(s,cfg) && (mode !== 'pace' || useCards);
    if (ultimate && s.slots === cfg.combo && s.ultReady && s.charge>=100) {
      return {kind:'ultimate', combo:cfg.combo, reason:'Ульта ' + cfg.combo.toUpperCase()};
    }
    if (ultimate && s.slots !== cfg.combo && cfg.refill && s.canRefill && s.charge >= 85 &&
        (!trio || mode!=='max' || s.charge>=100 && s.laneFree)) {
      return {kind:'load', combo:cfg.combo, reason:'Подбор ' + cfg.combo.toUpperCase()};
    }
    if (trio && mode==='max') return trio;
    if (!useCards) return free(s.awake ? 'Усиленный луч' :
      !pace ? 'Нет данных о темпе' : pace.team == null ? 'Замер темпа' : 'Клуб успевает');
    const choices = trio && trio.power>beam ? [trio] : [];
    const seek=s.series && !award && cfg.batch ?
      new Set([...(s.series.used||[]),s.series.first].filter(Boolean)) : null;
    for (const r of ranks) {
      if (s.cooling?.[r]) continue;
      const onlyHand=!!s.series || s.stock[r]==null || s.handOnly;
      const max = Math.min(available(s,cfg,r), s.maxBatch, !cfg.batch || onlyHand ? 1 : 3);
      const single = s.hand.includes(r);
      if (onlyHand && !s.exactHand?.includes(r)) continue;
      for (let count=1; count<=max; count++) {
        if (!s.batch && !(count === 1 && single)) continue;
        const power = s.power[r] * count * s.multiplier * (s.weak === r ? s.weakFactor : 1);
        if ((mode!=='max' || s.guarding) && power <= beam && !(seek?.size===2 && !seek.has(r))) continue;
        choices.push({kind:'card', rank:r, count, power, cost:cost[r]*count, ...(onlyHand?{exact:true}:{}),
          reason:(onlyHand?'Из руки ':count > 1 ? 'Серия ' : 'Карта ') + count + ' ' + r.toUpperCase() + (s.weak === r ? ' · слабость' : '')});
      }
    }
    if (!choices.length) {
      // Don't spend a full action on a beam for the last fraction of a rank cooldown.
      if(mode==='max' && !s.guarding && s.exactHand?.some(r=>s.cooling?.[r] &&
          available(s,cfg,r)>0 && s.rankWait?.[r]>0 && s.rankWait[r]<=180))
        return {kind:'wait',reason:'Карта почти готова'};
      return free('Нет подходящих карт или достигнут лимит');
    }
    const strongest = (a,b) => b.power-a.power || a.cost-b.cost;
    choices.sort(strongest);
    const best=choices[0];
    if(mode==='max' && !s.guarding && s.awake && best.rank==='e' && best.count===1 &&
        best.power<beam && !(seek?.size && !seek.has('e'))) return free('Усиленный луч сильнее E');
    if (seek?.size && seek.size<3) {
      const fresh=choices.filter(o=>!seek.has(o.rank));
      if (fresh.length) {
        if(mode==='max')return (cfg.weakFirst && fresh.find(o=>o.rank===s.weak && o.power>=fresh[0].power))||fresh[0];
        choices.splice(0,choices.length,...fresh);
      } else if(mode==='max' && s.series){
        // Repeating a rank preserves progress. Prefer actual damage over weakFirst here.
        return choices[0];
      }
    }
    if (mode === 'pace') {
      const enough = choices.filter(o => o.power >= needed);
      if (enough.length) return enough.sort((a,b) => a.cost-b.cost || a.count-b.count || strongest(a,b))[0];
    }
    if (mode === 'max' && cfg.weakFirst && s.weak) return choices.find(o=>o.rank===s.weak && o.power>=best.power) || best;
    return choices[0];
  }

  function canSpendSeries(s,cfg,r){
    if(s.stock[r]!=null)return available(s,cfg,r)>=3;
    if(s.series?.autoControl && !s.current?.seriesStock?.[r])return false;
    // The old native button can confirm one exact award while background counts
    // are still pending. It cannot prove a reserve or a remaining limit.
    const limit=cfg.limit[r];
    return s.series?.rank===r && s.series.ready && !cfg.keep[r] &&
      (limit==null || (s.spent[r]!=null && s.spent[r]+3<=limit));
  }

  // Average rates over a ten-minute fight. The two measured limits come from the
  // 21 Dec shadow runs. The mixed trial changed tactics, it was not pace mode.
  function estimateDamage(s,mode,options){
    if(s.guarding || s.terminal)return null;
    const opt=effective(s,options), live=s.current;
    const cooldown=(s.hitCooldown||live?.cooldown||1000)/1000;
    const freeHit=s.noHero?0:s.beam*(484+96*1.5)/580;
    // The observed interval includes normal network overhead. Do not add it twice.
    const observed=s.measuredInterval||0;
    const freeCount=600/Math.max(cooldown+20/580,observed);
    const freeDamage=freeCount*freeHit;
    const perHit={},budget={}, estimated=r=>s.stock[r]==null || opt.limit[r]!=null && s.spent[r]==null;
    for(const r of stockRanks){
      const stock=s.stock[r]==null?Infinity:Math.max(0,s.stock[r]-opt.keep[r]);
      const limit=opt.limit[r]==null?Infinity:Math.max(0,opt.limit[r]-(s.spent[r]??0));
      // Training returns the copies immediately. A reserve constrains one hit,
      // but only the player's limit reduces the ten-minute training budget.
      perHit[r]=Math.min(stock,limit);
      budget[r]=s.practice && stock>0?limit:perHit[r];
    }
    const active=opt.ult&&(opt.refill||opt.combo===s.slots);
    const weak=s.current?.weak;
    const cycle=weak?.cycle||s.weak||'';
    const factor=weak?.factor||s.weakFactor||1;
    const share=r=>cycle?cycle.toLowerCase().split(r).length-1:0;
    const uptime=weak?Math.min(1,weak.duration/weak.period):s.weak?1:0;
    const unknown=(ranks.some(r=>estimated(r) && budget[r]>0)) ||
      (active && [...opt.combo].some(r=>estimated(r) && budget[r]>0));
    const cards=live?.cardsAllowed!==false && ranks.some(r=>budget[r]>0);
    const usable=cards;
    const combos=active && live?.ultAllowed!==false && (mode!=='pace'||usable);
    const r=opt.combo?.[0], same=r && opt.combo===r.repeat(3);
    const baseUlt={b:13392,c:9936,d:8208,e:7344};
    const cast=(s.castMs??2400)/1000;
    const seriesEnabled=opt.batch && !(s.series?.autoControl && !s.series.keyboard && !siteControls(s,opt));
    // The range replaces the 0/3 guide with the award label while ×3 is banked.
    const threeRanks=s.series && (s.practice || s.series.threeRanks);
    const overhead=usable && seriesEnabled && threeRanks && s.rankDelay===4000 ? (600-13*2.4)/544.5-1 : usable && seriesEnabled?(s.pvp && threeRanks?15.8/553:13.8/555):20/580;
    const interval=Math.max(cooldown+overhead,observed);
    const chargeSeconds=Math.ceil((live?.cost||100)/(usable?12:8))*interval;
    const ultPeriod=Math.max((live?.ultCooldown??45000)/1000,chargeSeconds)+cast;
    let casts=combos && (usable||freeHit) ? Math.max(0,1+Math.floor((600-chargeSeconds-cast)/ultPeriod)) : 0;
    if(casts){
      for(const key of new Set(opt.combo)){
        const quantity=opt.combo.split(key).length-1;
        casts=perHit[key]<quantity?0:Math.min(casts,Math.floor(budget[key]/quantity));
      }
      for(const key of opt.combo)budget[key]-=casts;
    }
    const turns=Math.max(0,(600-casts*cast)/interval-casts);
    let total=casts*(same?(live?.ultPower?.[r]??baseUlt[r]):0);
    const power=r=>s.power[r]*(1+(factor-1)*uptime*share(r)/Math.max(1,cycle.length));
    let left=turns;
    const rankSlots=Math.min(turns,600000/(s.rankDelay||1));
    if(usable){
      const triples=seriesEnabled && s.maxBatch>=3 && !s.handOnly && (!s.practice || ranks.every(k=>perHit[k]>=3));
      // The PvE arena awarded fewer triples than the shadow trial. Use confirmed
      // card hits in max mode from battle 60, without extrapolating to PvP.
      const field=triples && s.series && !s.pvp && !s.practice;
      // Three-rank PvP proxy: Dec 22 shadow trial, 540 card actions + 13 BBB.
      const modern=triples && threeRanks;
      // Dec 26: mean of both BBB sessions, including 130.5 free attacks.
      const four=modern && s.rankDelay===4000 && !s.noHero;
      const single=four?{c:112,d:103.5,e:105}:field?{c:336,d:340,e:277}:modern?{c:162,d:126,e:126}:triples?{c:161,d:136,e:80}:{c:22,d:24,e:12};
      const triple=four?{c:26,d:31,e:23.5}:field?{c:46,d:34,e:34}:modern?{c:42,d:47,e:37}:{c:52,d:57,e:56};
      // A blocked award eventually stops the chain. Allow only the part that
      // the smallest remaining rank budget can support, then model singles.
      const sample=ranks.reduce((n,k)=>n+single[k]+triple[k],0);
      const scale=triples?Math.min(turns/(sample+(four?130.5:0)),...ranks.map(k=>budget[k]/(single[k]+3*triple[k]))):0;
      const used={};
      for(const k of ranks){
        used[k]=triple[k]*scale;
        left-=used[k];
        budget[k]-=used[k]*3;
        total+=used[k]*3*power(k);
      }
      // Reallocate singles when a rank runs out. Remaining opportunities go to SSS.
      const beamTurns=four?130.5*scale:0;
      left-=beamTurns;
      total+=beamTurns*s.beam*(1+63.5/130.5*.5);
      for(let pass=0;pass<3 && left>0.001;pass++){
        const eligible=ranks.filter(k=>budget[k]>0.001 && used[k]<rankSlots-0.001);
        const weight=k=>single[k]*(mode==='max' && opt.weakFirst?1+uptime*share(k)/Math.max(1,cycle.length):1);
        const sum=eligible.reduce((n,k)=>n+weight(k),0);
        if(!sum)break;
        const count=left;
        for(const k of eligible){
          const qty=Math.min(count*weight(k)/sum,budget[k],rankSlots-used[k]);
          total+=qty*power(k);
          budget[k]-=qty;left-=qty;used[k]+=qty;
        }
      }
    }
    total+=Math.max(0,left)*freeHit;
    if(!usable && !casts)total=freeDamage;
    const rush=1+(live?.rush||0)/100;
    const hi=Math.max(0,total*rush/600), lo=mode==='pace'?Math.min(freeDamage*rush/600,hi):hi;
    return {lo,hi,unknown,casts,field:!!(usable && s.series && !s.pvp &&
      seriesEnabled && s.maxBatch>=3 && !s.handOnly)};
  }

  // Only small numerical fields from the game's normal state update are kept
  // in memory. No battle requests of our own, no request bodies, tokens or card IDs.
  let fieldRange=null;
  let state = null, latestStart = 0, laneUntil = 0, preparingUntil=0, buffUntil = 0, seq = 0;
  function invasionInfo(b,v) {
    const i=b?.invasion;
    if(!i || b.mode!=='pvp' || !b.crystal || !b.duel_damage ||
       int(b.defender_club_id)!==0 || !(int(b.attacker_club_id)>0) ||
       v.side!=='attack' || int(v.club_id)!==int(b.attacker_club_id) || v.spectator)return null;
    return {interval:int(i.interval_ms),power:int(i.power),next:int(i.next_ms),pulse:int(i.pulse),monster:String(i.monster||"").slice(0,48),boss:!!i.boss};
  }
  function observe(data, started) {
    const b = data?.battle, v = data?.viewer, stamp = number(data?.server_time_ms);
    if (!data?.ok || !int(b?.id) || !stamp || !v || (routeId && +b.id !== routeId)) return;
    if (state && state.id===+b.id && (stamp < state.at || started < latestStart)) return;
    const rules = data.rules || {}, u = rules.ultimate || {}, inv = v.inventory || {};
    if (!state || state.id!==+b.id || state.side!==v.side || state.lane!==int(v.lane_no)) {
      laneUntil=preparingUntil=laneDOM=buffUntil=0;
    }
    if (state?.id === +b.id && number(state.revision) != null && number(b.revision) != null && +b.revision < state.revision) return;
    const lock = bounded(u.lane_lock_ms,0,60000,8000);
    const pvp=b.mode==='pvp';
    const sameLane=(x,club)=>{
      const side=x?.side || (club && +club===+b.attacker_club_id?'attack':
        club && +club===+b.defender_club_id?'defend':'');
      const lane=int(x?.lane_no??x?.lane);
      if (side && side!==v.side) return false;
      if (pvp && !side) return false;
      return lane!=null && int(v.lane_no)!=null?lane===int(v.lane_no):!pvp;
    };
    // Preparing locks the path only until resolution. Only a confirmed ultimate
    // starts the team cooldown. A cancellation must not add another 8 seconds.
    if (Array.isArray(data.casts)) preparingUntil=0;
    for (const c of Array.isArray(data.casts) ? data.casts : []) {
      if (!sameLane(c,c?.club_id)) continue;
      const at = number(c?.resolves_at_ms);
      if (at && at > stamp && at-stamp <= 15000) preparingUntil=Math.max(preparingUntil,at);
    }
    for (const e of Array.isArray(data.events) ? data.events : []) {
      if (!sameLane(e?.data,e?.club_id)) continue;
      const at=number(e?.at_ms);
      if (!at || at+60000<stamp || at>stamp+15000) continue;
      if (e.kind==='cast' && number(e.data?.resolves_at_ms)>stamp && +e.data.resolves_at_ms<=stamp+15000)
        preparingUntil=Math.max(preparingUntil,+e.data.resolves_at_ms);
      if (e.kind==='cast_cancelled' && !data.casts?.length) preparingUntil=0;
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
    const owner=int(v.user_id), previous=state?.id===+b.id && owner && state.owner===owner &&
      state.side===v.side && !v.spectator && !state.spectator ? state : null;
    const closed=inv.closed || v.spectator || ['finished','settling','cancelled'].includes(b.status);
    const counts=byRank(r=>closed||inv.counts_pending?null:int(inv.counts?.[r]));
    const measured=byRank(r=>counts[r]!=null?(int(inv.measuredAt)??stamp):null);
    if (!closed && previous) {
      for (const r of stockRanks) {
        const prev=previous.measured[r];
        const used=spent[r]??(r==='b'?int(data.budgetB):null);
        const before=previous.spent[r]??(r==='b'?previous.budgetB:null);
        if (counts[r]!=null || prev==null || stamp-prev>90000) continue;
        const unchanged=previous.actionCount!=null && previous.actionCount===int(v.action_count);
        const delta=used!=null && before!=null ? used-before : unchanged?0:null;
        if(delta==null || delta<0)continue;
        counts[r]=Math.max(0,previous.counts[r]-delta);
        measured[r]=prev;
      }
    }
    // A crystal belongs to the club's side, independently of the player's lane_no.
    const homeId=v.side==='attack'?0:v.side==='defend'?1:null;
    const home=pvp && homeId!=null && Array.isArray(data.lanes) ?
      data.lanes.find(l=>int(l?.id)===homeId) : null;
    const shieldBonus=bounded(rules.shield_bonus_pct,0,100,0);
    const ward=n=>Math.round(Math.round(n)*(100+shieldBonus)/100);
    latestStart=started;
    lostAt=0;
    state={
      switchUntil:int(v.switch_until_ms),otherBattle:!!(v.switch_from||v.other_battle_id),club:int(v.club_id),id:+b.id, at:stamp, seen:clock(), revision:number(b.revision), phase:b.status, mode:b.mode,
      joined:v.joined, spectator:v.spectator, side:v.side, lane:int(v.lane_no), duration:number(b.ends_at_ms)-number(b.starts_at_ms),
      start:number(b.starts_at_ms), end:number(b.ends_at_ms), hp:number(b.hp), maxHP:number(b.max_hp),
      seriesStock:byRank(r=>r!=='b' && inv.ready?.['edc'.indexOf(r)]===true),
      invasion:invasionInfo(b,v),attackMaxHP:number(b.attack_max_hp),
      attackHP:number(b.attack_hp),duel:b.duel_damage,crystal:b.crystal,
      attackScore:number(data.teams?.attack?.total_damage),defendScore:number(data.teams?.defend?.total_damage),
      shieldDuration:int(rules.shield_duration_ms)??previous?.shieldDuration??18000,
      shield:int(home?.shield),shieldAt:int(data.lanesAt)??stamp,
      shieldMax:int(home?.shield_max)||int(rules.shield_cap)||int(b.shield_cap)||previous?.shieldMax||null,
      shieldBonus,blocked:int(v.shield_blocked),rush:bounded(b.rush_pct,0,20,0),
      rates:Array.isArray(rules.core_rates) && rules.core_rates.length===10 ? rules.core_rates.map(x=>int(x)) : null,
      pierce:int(rules.pierce_pct),parry:int(rules.parry_pct),
      shieldPower:ward(number(v.hero?.shield_power)??240),
      guardPower:byRank(r=>ward((number(rules.rank_power?.[r])||defaultPower[r])*(1+(number(v.hero?.defense_bonus_bps)||0)/10000))),
      guardUlt:byRank(r=>{
        const unit=number(r==='b'?u.b_power:rules.rank_power?.[r]);
        if(unit==null || [u.base_power,u.rank_sum_bps,u.focus_attack_bps].some(x=>number(x)==null))return null;
        return ward(Math.round(+u.base_power+3*unit*u.rank_sum_bps/10000)*u.focus_attack_bps/10000);
      }),
      guardCast:bounded(u.defense_cast_ms,0,15000,2400),
      ready:number(v.ready_at_ms), ultReady:number(v.ultimate_ready_at_ms), charge:number(v.energy),
      spent,counts,measured,owner,inventoryPending:!!inv.counts_pending,damage:number(v.damage), actionCount:int(v.action_count), noHero:v.no_hero===true,
      first:lowerRank(v.series_first),second:lowerRank(v.series_second),seriesKnown:'series_second' in v,
      award:lowerRank(v.series_rank),ultCooldown:bounded(u.cooldown_ms,0,180000,45000),
      explicitLock:int(u.lane_lock_ms)!=null,
      budgetB:int(data.budgetB),
      afterShield:!!v.after_shield,shieldCooldown:bounded(v.shield_cooldown_ms??rules.shield_cooldown_ms,0,30000,0),
      rankDelay:bounded(v.rank_cooldown_ms??data.rank_cooldown_ms,0,60000,0),
      rankReady:byRank(r=>int(data.rank_ready_at_ms?.[r]??v.rank_ready_at_ms?.[r])||0),
      slots:Array.isArray(inv.slots) ? inv.slots.slice(0,3).map(x=>lowerRank(x?.rank || x)).sort().join('') : null,
      awakeUntil:number(v.tactics?.awake_ms), weak, pressure, cost:number(u.cost)||100, lock,
      support:1+(number(u.support_attack_bonus_bps)??2000)/10000,
      cast:bounded(u.attack_cast_ms,0,15000,2400), cooldown:bounded(rules.cooldown_ms,1,30000,1000),
      ultPower:byRank(r=>{
        const unit=number(r==='b'?u.b_power:rules.rank_power?.[r]);
        if(unit==null || [u.base_power,u.rank_sum_bps,u.focus_attack_bps,u.attack_extra].some(x=>number(x)==null))return null;
        const base=Math.round(+u.base_power+3*unit*u.rank_sum_bps/10000);
        return Math.round(base*u.focus_attack_bps/10000)+Number(u.attack_extra);
      }),
      stale:Math.max(5000,Math.min(30000,3*(number(data.poll_interval_ms)||2000))),
      maxBatch:bounded(rules.max_cards_per_action,1,3,3),
      beam:number(v.hero?.strike_power)||240, power:byRank(r=>(number(rules.rank_power?.[r])||defaultPower[r])*(1+(number(v.hero?.attack_bonus_bps)||0)/10000)),
      ultAllowed:data.features?.ultimate!==false, cardsAllowed:!closed && data.features?.supplies!==false
    };
  }
  function attachObserver() {
    if(practice)return;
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
              if(!routeId || +(body?.battle?.id??body?.battle_id)===routeId){
                if(meta?.issuedAt && (body?.ok===true || body?.definitive || body?.code==="rank_cooldown")){
                  const result=body.ok?"accepted":"refused";
                  statusOfRequest(meta,result,body);
                  journal.outcome(meta.issuedAt,body.code==="rank_cooldown"?"cooldown":result,body);
                }
                journal.capture(body,meta);
              }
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
  try { if(practice)watchAstraPractice(site);else watchAstraLive(site); } catch { /* DOM fallback */ }
  // Controls are rediscovered after every render. Labels are only a fallback
  // within the arena, never a global text search across the page.
  const $ = (root, selector) => root?.querySelector(selector);
  const $$ = (root, selector) => Array.from(root?.querySelectorAll(selector) || []);
  const text = el => (el?.textContent || '').replace(/\s+/g,' ').trim();
  const visible = el => !!el && el.isConnected && !el.closest('[hidden],[inert]') &&
    el.getClientRects().length > 0 && !['hidden','collapse'].includes(getComputedStyle(el).visibility);
  const infoTab=root=>['members','log'].includes(root?.dataset.screen) &&
    !!$(root,'[data-screen-button="'+root.dataset.screen+'"][aria-pressed="true"]') &&
    visible($(root,'[data-screen-panel="'+root.dataset.screen+'"]'));
  // The site hides the whole battlefield on the two read-only screens. Only
  // use native game controls in that panel, never a hidden or inert action.
  function gameControl(el) {
    if (visible(el)) return true;
    if (!el?.isConnected || el.hidden || el.closest('[inert]') ||
        !el.matches('button[data-basic],button[data-ultimate],button[data-supply],button[data-hand-slot],button[data-strike-size],button[data-retry],button[data-enlist],button[data-intent]')) return false;
    const root=el.closest('#asCastleSiege');
    const holder=el.closest('[hidden]');
    return !!root && infoTab(root) && holder?.matches('.sw-battle,.sw-workspace,[data-screen-panel="battle"]') &&
      root.dataset.spectator!=='true' && root.dataset.battleStatus==='battle';
  }
  const enabled = el => gameControl(el) && !el.matches(':disabled,[disabled],[aria-disabled="true"]');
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
    if (root?.dataset.battleMode==='pvp' && root.dataset.guarding==='true' &&
        ['beam','supply','ultimate'].includes(kind)) {
      const control=$(root,'button[data-'+(kind==='beam'?'basic':kind)+']');
      return gameControl(control)?control:null;
    }
    const match = el => !/щит|защитить|поставить|ремонт|заплатить/i.test([text(el),el.title,el.getAttribute('aria-label')].join(' '));
    const main=$$(root,buttonSelectors[kind]).find(el=>gameControl(el)&&match(el));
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
  function seriesFromDOM(root,current) {
    const three=$(root,'button[data-strike-size="3"]');
    if (!three && !$(root,'[data-strike-controls]')) return null;
    const rank=lowerRank(text(three).match(/^[×x]\s*3\s*([edc])$/i)?.[1]);
    const guide=text($(root,'[data-strike-guide]'));
    const progress=guide.match(/^(?:Авто\s*·\s*)?([012])\s*\/\s*3\b/i);
    const missing=guide.toLowerCase().match(/\b[edc]\b/g)||[];
    const shown=progress && new Set(missing).size===3-Number(progress[1])
      ? ranks.filter(r=>!missing.includes(r)) : null;
    const collected=progress?Number(progress[1]):null;
    const liveRanks=current?.seriesKnown?[...new Set([current.first,current.second].filter(Boolean))]:null;
    const used=shown ?? (collected===0?[]:liveRanks && (collected==null || liveRanks.length===collected)?liveRanks:null);
    const first=used?.[0] || (!used && (lowerRank(guide.match(/кроме\s+([edc])/i)?.[1]) || current?.first)) || '';
    // New ×3 is a persistent auto-spend toggle. Only E plays one award.
    const autoControl=[three?.title,three?.getAttribute('aria-label')].some(x=>/^Авто\s*[×x]3/i.test(x));
    const keyboard=root.dataset.keyboard==='on';
    const automatic=autoControl && three.getAttribute('aria-pressed')==='true';
    const shortcut=keyboard && [three,button(root,'supply')].some(el=>
      el?.getAttribute('aria-keyshortcuts')?.split(/\s+/).includes('E'));
    const oneShot=!autoControl || (!automatic && shortcut && !$(root,'[data-settings]')?.open);
    return {autoControl,automatic,keyboard,rank,first,used,collected,threeRanks:!!progress || !!current?.seriesKnown || /по одному удару картами/i.test(text($(root,'[data-series-help]'))),ready:oneShot && !!rank && enabled(three) && (!current?.award || current.award===rank)};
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
    if (root?.dataset.guarding==='true') return ['',1];
    const w=live?.weak;
    if (w) {
      const elapsed=at-w.first;
      if (elapsed>=0 && elapsed%w.period < w.duration)
        return [w.cycle[Math.floor(elapsed/w.period)%w.cycle.length],w.factor];
      return ['',1];
    }
    const side=live?.side || positionSide(root);
    const field=$(root,'.cw-elements[data-active=true]:not([hidden]) [data-weak-side='+(side==='defend'?'attack':'defend')+']');
    const value=lowerRank(field?.dataset.element);
    if (value && !field.closest('[hidden]')) {
      const percent=text($(root,'[data-weak-clock]')).match(/\+(\d+)%/);
      return [value, 1+(percent ? +percent[1] : 50)/100];
    }
    const mark=hands(root).find(b=>b.classList.contains('cw-boosted'));
    return mark ? [rankList(mark),1.5] : ['',1];
  }
  const lifecycle=autoStart, records=journal;
  for(const name of ['free',...Object.keys(modes)])preferences.getItem(configKey+'.'+name);
  let running=false, mode='max', cfg=defaults(mode), ui, fight=null;
  let history=[], job=null, pending=null, releaseLock=null, epoch=0, lastClock=null, tickAt=0;
  let nextAction=0, laneDOM=0, lastUlt=0, cadence=1.25, lastShot=0, issued=0;
  let note='', lastMove='Ещё нет действий', fallback='', blockedUntil={}, committed={};
  let manualUntil=0, checkAt=0, pauseReason='', pauseSince=0, resumeAt=0, lostAt=0;
  let retryUlt=null;
  let ultWait='', ultSince=0;
  // The arena alone awards ×3. Remember confirmed singles only to choose the next rank.
  const seriesRanks=new Set();
  let lastSupplyNotice='', nextSupplyNotice=0;
  const waitFor=(key,ms)=>{ blockedUntil[key]=Math.max(blockedUntil[key]||0,clock()+ms); };
  function pauseFor(reason) {
    if (pauseReason!==reason) {
      const now=clock();
      if (pauseReason) records?.diagnostic(mode,'Конец паузы · '+Math.max(0,now-pauseSince)+' мс · '+pauseReason);
      if (reason) {
        trackUltWait('');
        records?.diagnostic(mode,'Пауза · '+reason.replace(/^Пауза · /,''));
      }
      pauseSince=now;
      pauseReason=reason;
    }
    if (reason) note=reason;
  }
  // A team lock or a refusal affects only the ultimate. Log transitions, never the site's message.
  function trackUltWait(reason) {
    if (reason===ultWait) return;
    const now=clock();
    if (ultWait) records?.diagnostic(mode,'Ожидание ульты · '+Math.max(0,now-ultSince)+' мс · '+ultWait);
    ultWait=reason;
    ultSince=now;
  }
  function restoreGuard(g) {
    const left=Math.min(45000,g.until-clock());
    if (left<=0) return;
    if (g.ult) waitFor('ult',left);
    else if(ranks.includes(g.rank))waitFor('verify-'+g.rank,Math.min(left,2000));
    else for(const r of ranks)waitFor('verify-'+r,Math.min(left,2000));
    for (const r of stockRanks) if (g.holds?.[r]) committed[r]=g.holds[r];
    nextAction=Math.max(nextAction,clock()+800);
  }
  // A missing unit also returns false. Only delay once per out-of-range period.
  let transportRoot=null,rangeGate=null;
  function waitForRange(s,move){
    if(s.inReach!==false || !s.pvp || s.guarding || s.practice){
      rangeGate=null;return false;
    }
    if(move.award || !['beam','card','ultimate'].includes(move.kind))return false;
    if(!rangeGate || rangeGate.id!==s.ident)rangeGate={id:s.ident,until:s.time+200};
    return s.time<rangeGate.until;
  }
  function statusOfRequest(meta,outcome,error,missing=false) {
    if (!pending || !meta?.issuedAt || pending.time!==meta.issuedAt) return;
    if(pending.outcome==='accepted')return;
    pending.outcome=outcome;
    if(outcome==='refused' && !error?.rankCooldown && error?.code!=='rank_cooldown'){
      const range=/out_of_range|подойдите ближе|слишком далеко|вне зоны удара/i.test(
        String(error?.code||'')+' '+String(error?.message||error?.error||'').slice(0,350));
      pending.clearRank=range || missing;
      if(range && !pending.guarding)rangeGate={id:fight,until:clock()+1200};
    }
  }
  const blocked=key=>clock()<(blockedUntil[key]||0);
  const activeID=root=>practice?(onRange(root)?'practice':null):int(root?.dataset.battleId)||routeId||state?.id;

  // The user's own account menu supplies
  // the name. Never derive it from a participant, chat message or roster.
  let inventoryCheck=null, checking=false, syncing=false, checkedKey='', restoredKey='', preflightAt=0;
  const stockLifetime=960000; // Five minutes of preparation, ten minutes of battle and grace.
  const stockKey='astra:preflight:v1';
  function stockAccount(root) {
    const name=accountName(), id=root && activeID(root);
    return id && name ? JSON.stringify([location.host,id,root.dataset.userId||'',name]) : '';
  }
  function rememberStock() {
    if (!inventoryCheck || typeof GM_setValue!=='function') return;
    try { GM_setValue(stockKey,inventoryCheck); } catch { /* tab only */ }
  }
  function prepareStock(root,s) {
    if (practice || !s.quick || s.terminal || root.dataset.mode==='preview' || root.dataset.spectator==='true' ||
        s.current?.spectator || routeId && routeId!==s.ident || !['battle','scheduled'].includes(s.phase)) return;
    const key=stockAccount(root);
    if (!key) return;
    if (restoredKey!==key) {
      restoredKey=key;
      // Restore the battle plan and let a mode change settle before choosing ranks.
      preflightAt=s.time+850;
      try {
        const saved=GM_getValue(stockKey,null);
        if (saved?.key===key && saved.until>clock() && saved.used && saved.base && saved.counts) {
          inventoryCheck=saved;
          setText('[data-verified]','Восстановлена сверка этого боя. Учитываю расход карт.');
        }
      } catch { /* local check only */ }
    }
    if (s.phase!=='scheduled' || syncing || checking || !navigator.onLine) return;
    const known=state?.id===s.ident?state:null;
    const left=known?.start?(known.start-s.at)/1000:parseTime(root);
    if (left==null || left<=0 || left>300 || left>2 && s.time<preflightAt) return;
    const joined=known?.joined===true || !!positionSide(root);
    if (!(joined || lifecycle?.armed())) return;
    const recent=inventoryCheck?.key===key && inventoryCheck.until>clock()+left*1000+600000;
    const order=profileRanks().filter(r=>!recent || inventoryCheck.counts[r]==null);
    if (!order.length) return;
    // Retry a failed check only once near the start. Adding BBB may require B alone.
    const attempt=key+(left<=60?'late':'early')+(cfg.quickCombo==='bbb'?'b':'');
    if (checkedKey===attempt) return;
    checkedKey=attempt;
    verifyStock(true,order).catch(()=>setText('[data-verified]','Сверка недоступна. Использую данные арены.'));
  }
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
    if (!stockRanks.includes(rank) || rankTab?.dataset.rank?.toLowerCase()!==rank || lockTab?.dataset.locked!=='0') return null;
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
  const profileRanks=()=>quickArena(arena()) && cfg.quickCombo==='bbb'?['c','d','e','b']:['c','d','e'];
  async function verifyStock(automatic=false,order=profileRanks()) {
    if (syncing || checking || running || starting) return;
    const name=accountName(), id=activeID(arena());
    if (!id || !name) return setText('[data-verified]','Не вижу «Мои карты». Использую инвентарь боя.');
    const key=stockAccount(arena()), counts={}, base={}, used={e:0,d:0,c:0,b:0};
    const previous=inventoryCheck?.key===key && inventoryCheck.until>clock()?inventoryCheck:null;
    if (automatic && previous) for (const r of stockRanks) {
      if (!order.includes(r) && previous.counts[r]!=null) {
        counts[r]=previous.counts[r];base[r]=previous.base[r];used[r]=previous.used[r];
      }
    }
    syncing=true;
    checking=!automatic;
    $(ui,'[data-check-stock]').disabled=true;
    if (checking) $(ui,'[data-toggle]').disabled=true;
    try {
      for (const r of order) {
        if (key!==stockAccount(arena())) {
          setText('[data-verified]','Игрок или бой изменился. Повторите сверку.');
          return;
        }
        if (automatic && (labelsOf(arena())!=='scheduled' || running || starting || document.hidden)) break;
        setText('[data-verified]','Проверяю открытые карты '+r.toUpperCase()+'…');
        base[r]=labelsOf(arena())==='scheduled'?0:state?.id===id?state.spent[r]:null;
        try { counts[r]=await getOpenCount(name,r); } catch { counts[r]=null; }
        if (key!==stockAccount(arena())) return;
        if (automatic && (running || starting || labelsOf(arena())!=='scheduled')) return;
        if (counts[r]==null && (automatic || r==='c')) break;
        if (automatic && counts[r]!=null) {
          inventoryCheck={key,id,name,counts:{...counts},base:{...base},used:{...used},until:clock()+stockLifetime};
          rememberStock();
        }
      }
      if (id!==activeID(arena()) || name!==accountName()) return;
      const labels=profileRanks().map(r=>r.toUpperCase()+' '+fmt(counts[r]));
      if (!order.some(r=>counts[r]!=null)) {
        setText('[data-verified]','Не удалось проверить открытые карты. Сохранены прежние ограничения.');
        return;
      }
      for (const r of stockRanks) if (!automatic && counts[r]==null && previous?.counts[r]!=null) {
        counts[r]=previous.counts[r]; base[r]=previous.base[r]; used[r]=previous.used[r];
      }
      inventoryCheck={key,id,name,counts,base,used,until:clock()+stockLifetime};
      rememberStock();
      setText('[data-verified]','Открыто при сверке · '+labels.join('  ·  '));
    } finally {
      checking=syncing=false;
      $(ui,'[data-check-stock]').disabled=running||starting;
      $(ui,'[data-toggle]').disabled=false;
      if(automatic && (running||starting))setText('[data-verified]','Бой начался. Использую уже проверенные ранги и данные арены.');
      schedule(0);
    }
  }
  let fightRole='', lastGuard=null;
  const trainingShieldMax=20833;
  let smartDefense=false, switchAfter=0;
  function guardTarget(view,previous=view?.guarding) {
    if (practice) return previous;
    if(team?.active())return team.target(view);
    if(view?.invasion)return false;
    if (!smartDefense || !view?.home || view.shield==null) return previous;
    if (view.shield<=view.guardAt) return true;
    if (view.shield>=view.strikeAt) return false;
    return previous;
  }
  function positionSide(root) {
    const value=text($(root,'[data-position]'))||text($(root,'[data-board-view]'));
    return /^Вы в защите$/i.test(value)?'defend':/^Вы в атаке$/i.test(value)?'attack':'';
  }
  function pvpView(root,live) {
    const d=root.dataset, label=positionSide(root);
    const known=live || (state?.id===activeID(root)?state:null);
    const domInvasion=!known && !practice && d.duel==='true' && d.spectator!=='true' &&
      (root.hasAttribute('data-invasion') || d.defenderClubId==='0' && d.attackerClubId>0 &&
        /^Монстры лабиринта(?:\s|$)/i.test($(root,'[data-home="defend"]')?.title||''));
    const invasion=d.siege==='pair' && (known?.invasion || (domInvasion?{}:null)) || null;
    const side=invasion?'attack':live?.side||label;
    const siege=d.siege, pair=siege==='pair', single=siege==='single';
    const guarding=d.guarding==='true', home=pair || (single && side==='defend');
    const bar=team=>$(root,'[data-home="'+team+'"]');
    const hp=team=>int($(bar(team),'.cg-track')?.getAttribute('aria-valuenow'));
    const max=team=>int($(bar(team),'.cg-track')?.getAttribute('aria-valuemax'));
    const a=live?.attackHP??hp('attack'), b=live?.hp??hp('defend');
    const attackScore=live?.attackScore??readCount(text($(root,'[data-score-a]')));
    const defendScore=live?.defendScore??readCount(text($(root,'[data-score-d]')));
    const lead=pair ? (a!=null && b!=null?a-b:null) :
      attackScore!=null && defendScore!=null?attackScore-defendScore:null;
    const broken=team=>bar(team)?.dataset.broken==='true';
    const ended=(pair && (a===0 || broken('attack'))) || ((pair||single) && (b===0 || broken('defend')));
    const intent=guarding?'guard':'strike';
    const mismatch=home && $(root,'[data-intent="'+intent+'"]')?.getAttribute('aria-pressed')!=='true';
    const fault=d.duel!=='true' || live?.duel===false || !['classic','pair','single'].includes(siege) ||
      (live?.crystal!=null && !!live.crystal!==(pair||single)) ? 'Жду подтверждения формата PvP' :
      !['attack','defend'].includes(side) || (label && label!==side && !invasion) || (live ? live.joined!==true : !label) ?
      'Вступите в PvP и дождитесь подтверждения стороны' :
      (guarding && !home) || mismatch ? 'Проверяю выбор удара или щита' : '';
    let shield=null;
    if (home && !fault && !ended) {
      if (live) {
        const age=live.at-live.shieldAt+Math.max(0,clock()-live.seen);
        if (age>=0 && age<=live.stale) shield=live.shield;
      } else {
        const shown=text($(bar(side),'.cg-base b')).match(/^Щит\s+(\d[\d ]*)$/i);
        if (shown) shield=readCount(shown[1]);
      }
    }
    const shieldMax=live?.shieldMax||trainingShieldMax;
    return {side,siege,invasion,clubArena:d.clubArena!=null || known?.start%86400000===62100000,home,guarding,ended,fault,attackHP:a,defendHP:b,
      attackMax:live?.attackMaxHP??(pair && live?.attackHP!=null?live.maxHP:null)??max('attack'),defendMax:live?.maxHP??max('defend'),
      shieldDuration:live?.shieldDuration??18000,shield,shieldMax,estimated:!live?.shieldMax,guardAt:Math.floor(shieldMax/10),strikeAt:Math.ceil(3*shieldMax/5),
      lead:lead==null?null:side==='defend'?-lead:lead};
  }
  let forcedBattle=null;
  function applyMaxRule(id,pvp,view,maxHP,participant){
    if(practice || !id || routeId && routeId!==id)return;
    const enemy=!pvp ? maxHP : view.side==='attack' && ['single','pair'].includes(view.siege)
      ? view.defendMax : view.side==='defend' && view.siege==='pair' ? view.attackMax : null;
    // Never release the preset on a partial frame or after damage.
    if(forcedBattle===id)return;
    const lock=participant && enemy>=5000000;
    if(!forcedBattle && !lock)return;
    if(job)closeOurDeck();
    forcedBattle=lock?id:null;
    mode=lock?'max':prefs.mode;
    cfg=loadOptions(mode);
    if(lock){
      const rank=cfg.quickCombo;
      cfg=defaults('max');
      if(quickOptions.includes(rank) && rank!=='off')cfg.quickCombo=rank;
    }
    history=[];
    for(const el of $$(ui,'[data-mode],[data-opt],[data-rank],[data-guard-spend]'))
      el.disabled=lock && el.dataset.opt!=='quickCombo';
    $(ui,'[data-opt=quickCombo] option[value=off]').disabled=lock;
    $(ui,'[data-rule]').hidden=!lock;
    updateOptions();
  }
  function read(root) {
    const time=clock(), d=root.dataset, ident=activeID(root);
    const live=state && state.id===ident && time-state.seen<=state.stale ? state : null;
    const prior=state?.id===ident?state:null;
    const pvp=d.battleMode==='pvp';
    const view=pvp?pvpView(root,live):null;
    const guarding=!!view?.guarding, guardSpend=!!ident && prefs.spend===true &&
      !(smartDefense && guarding && view.shield==null);
    const at=prior ? prior.at+Math.max(0,time-prior.seen) : time;
    const phase=labelsOf(root)||live?.phase;
    const seconds=parseTime(root);
    if (seconds!==lastClock) { lastClock=seconds; tickAt=time; }
    const hpbar=$(root,'[data-core-progress], [data-common-health] [role=progressbar]');
    const hp=live?.hp ?? int(hpbar?.getAttribute('aria-valuenow')) ?? readCount(text($(root,'[data-core-hp]')));
    const maxHP=live?.maxHP ?? int(hpbar?.getAttribute('aria-valuemax')) ?? readCount(text($(root,'[data-core-max]')));
    if(ui && (pvp || d.battleMode==='pve' || !d.battleMode && live?.mode==='pve'))applyMaxRule(ident,pvp,view,maxHP,
      d.spectator!=='true' && !live?.spectator && (!live || !d.battleMode || live.mode===d.battleMode));
    const left=live?.end ? (live.end-at)/1000 : seconds;
    const duration=live?.duration>0 ? live.duration/1000 : 600;
    const mine=practice?readCount(text($(root,'[data-range-total]'))):live?.damage ?? (pvp && !view?.invasion || guarding?null:readCount(text($(root,'[data-contribution]'))));
    const ownCount=live?.actionCount ?? readCount(text($(root,'[data-actions]')));
    const terminal=['cancelled','finished','settling','ended'].includes(phase) ||
      ['finished','cancelled','settling'].includes(live?.phase) ||
      (phase==='battle' && ((pvp?view.ended:hp===0) || (live?.end && left<=0)));
    const readyText=text($(root,'[data-ready]')) || text($(root,'[data-quick-status]'));
    const noHeartbeat=seconds!=null && time-tickAt>7000;
    const errorFlag=!!$(root,'[data-connection][data-error="true"]');
    const message=errorFlag?text($(root,'[data-connection-text]')):'';
    const caption=text($(root,'[data-ult-cost]'));
    const verifyButton=$(root,'[data-retry]');
    // A normal in-flight write also sets the receipt caption. Wait for its result
    // without treating it as a disconnect or restarting the pace calculation.
    const sending=!!pending && !pending.outcome && !errorFlag && time-pending.time<4000 &&
      verifyButton?.disabled && /проверить действие/i.test(text(verifyButton));
    const verification=(!sending && /проверить действие/i.test(text(verifyButton))) ||
      /нужно подтверждение|проверить действие/i.test(readyText+' '+message);
    // The arena also sets data-error for 6.5 s after ultProblem(). During a
    // normal hit cooldown its "Отказ" caption can temporarily become "Откат".
    const ultAlert=/^Ульта(?:\s+[BCDE])?\s*·\s*\S/i.test(message) ||
      (caption==='Отказ' && pending?.kind==='ultimate' && pending.outcome==='refused');
    const onlyUlt=ultAlert && (live || (seconds!=null && !noHeartbeat)) &&
      ((d.actionReady==='true' && /^Готов к бою$/i.test(readyText)) || /^Откат\s/i.test(readyText));
    const connectionProblem=navigator.onLine===false ? 'Нет сети' :
      lostAt && (time-lostAt<2000 || tickAt<=lostAt) ? 'Восстановление связи с ареной' :
      verification ? 'Проверка действия на сайте' :
      /нет связи|сверка|сверяем данные|потеряна связь/i.test(readyText+' '+message) || caption==='Связь' ? 'Сверка данных арены' :
      errorFlag && !onlyUlt ? 'Ошибка связи или действия на сайте' : '';
    const badConnection=!!connectionProblem;
    const quick=quickArena(root), enlist=$(root,'[data-enlist]');
    const browsing=infoTab(root);
    const noHero=live?.noHero || (quick && gameControl(enlist) && /выбрать SSS/i.test(text(enlist)));
    const verifiedPhase=d.battleMode||live?.mode||(/зачистка/i.test(text($(root,'[data-location-kind]')))?'pve':'');
    const safety = (!practice && d.mode==='preview') || !ident || (routeId && ident!==routeId) || (state&&state.id!==ident) ? 'Другая или учебная арена' :
      terminal ? 'Бой завершён' :
      d.spectator==='true' || live?.spectator || /наблюдение/i.test(readyText) ? 'Режим наблюдения' :
      live?.mode && live.mode!==verifiedPhase || !pvp && (verifiedPhase && verifiedPhase!=='pve' || d.guarding==='true' || live?.side==='defend') ? 'Проверяю тип боя' :
      pvp && view.fault ? view.fault :
      pvp && prior && !live ? 'Жду свежих данных PvP' :
      !verifiedPhase ? 'Проверяю режим PvE' :
      phase!=='battle' || live?.phase && live.phase!=='battle' ? 'Ожидание начала боя' :
      live?.joined===false || (gameControl(enlist) && !noHero) || /выберите .*героя|вступите в бой/i.test(readyText) ? 'Вступите в бой и выберите героя' :
      badConnection ? 'Пауза · '+connectionProblem :
      !live && (noHeartbeat || (seconds==null && d.actionReady==null)) ? 'Ожидание свежих данных' :
      browsing && ((!live?.joined && !positionSide(root)) || d.actionReady==null) ? 'Жду подтверждения участия' : '';
    const current=live;
    const energy=button(root,'ultimate');
    const bar=number($(root,'[data-energy-bar]')?.getAttribute('aria-valuenow'));
    const shown=text($(root,'[data-energy]')).match(/(\d+)\s*%/);
    const charge=bar ?? (energy?.dataset.charged==='true'?100:shown?+shown[1]:
      current?.charge!=null ? 100*current.charge/current.cost : enabled(energy)?100:0);
    const domStock=stockFromDOM(root), stock={}, spent={}, reported={}, open={};
    const inv=inventoryCheck && inventoryCheck.until>time && inventoryCheck.key===stockAccount(root)?inventoryCheck:null;
    const quickStock={}, cooling={}, rankWait={};
    const series=seriesFromDOM(root,current);
    if(series && fight===ident){
      // Native auto ×3 can finish without an Astra request (notably on the range).
      // A banked award and the next 0/3 both invalidate all ranks from the last cycle.
      if(series.rank || series.collected===0)seriesRanks.clear();
      else if(series.used?.length){
        seriesRanks.clear();
        for(const r of series.used)seriesRanks.add(r);
      }
      if(!series.used){
        series.used=[...seriesRanks];
        if(series.collected!=null)series.first=series.used[0]||'';
      }
    }
    const rulesText=text($(root,'[data-rule-times]'));
    const ms=match=>match?Math.round(Number(match[1].replace(',','.'))*1000):0;
    const printedRank=ms(rulesText.match(/Повторный удар[^.]*?через\s+([\d,.]+)\s*с/i));
    const printedShield=ms(rulesText.match(/После щита\s+([\d,.]+)\s*с/i));
    const hitCooldown=current?.cooldown||ms(rulesText.match(/Откат\s+([\d,.]+)\s*с/i))||1000;
    const shieldCooldown=current?.shieldCooldown||printedShield||hitCooldown;
    const rankDelay=guarding ? 0 : current?.rankDelay || printedRank || (quick?2000:0);
    for (const r of stockRanks) {
      if (quick) {
        const label=text($(root,'[data-war-rank="'+r+'"] small'));
        const qty=label.match(/^Свободно\s+([\d ]+)$/i);
        if (qty) quickStock[r]=readCount(qty[1]);
      }
      rankWait[r]=Math.max(0,(blockedUntil['rank-'+r]||0)-time,(current?.rankReady?.[r]||0)-at);
      cooling[r]=blocked('verify-'+r) || (!guarding && (blocked('rank-'+r) || current?.rankReady?.[r]>at ||
        !!$(root,'[data-rank-wait][data-rank-pick="'+r+'"]') ||
        new RegExp('^'+r+'\\s*·\\s*[\\d,.]+\\s*с','i').test(text($(root,'[data-supply]')))));
      // The range recycles cards. Track Astra's training budget separately from real inventory.
      reported[r]=spent[r]=practice?(committed[r]?.floor??0):(current?.spent[r] ?? null);
      if (quick && r==='b' && spent.b==null && current?.budgetB!=null) spent.b=current.budgetB;
      // A cooldown may be visible before the game's inventory refresh. Never
      // reuse the same allowance even after a quick manual stop and restart.
      const hold=fight===ident && committed[r];
      if (hold) {
        if (spent[r]!=null && hold.floor!=null) spent[r]=Math.max(spent[r],hold.floor);
      }
      if (!terminal && inv?.counts[r]!=null) {
        const delta=inv.base[r]!=null && spent[r]!=null ? spent[r]-inv.base[r] : 0;
        open[r]=Math.max(0,inv.counts[r]-Math.max(delta,inv.used[r]));
      }
      const server=current?.counts[r];
      const confirmed=server!=null && !current.inventoryPending && current.measured[r]===current.at;
      stock[r]=server ?? open[r] ?? quickStock[r] ?? domStock[r] ?? null;
      // Release a local ceiling only after the server accounts for that spend.
      if(hold && confirmed && !pending && (hold.floor!=null && reported[r]!=null && reported[r]>=hold.floor ||
          hold.actions!=null && current.actionCount>=hold.actions && current.at>hold.at && !blocked('rank-'+r)))
        hold.cap=null;
      if(hold?.cap!=null && (stock[r]!=null || hold.cap===0))
        stock[r]=Math.min(stock[r]??Infinity,hold.cap);
    }
    const slotsDOM=slotsFromDOM(root);
    const slotsAgree=quick ? slotsDOM!==null : slotsDOM==null || current?.slots==null || slotsDOM===current.slots;
    const slots=slotsDOM ?? (quick ? '' : current?.slots) ?? '';
    const [weak,weakFactor]=guarding?['',1]:weakAt(root,current,at);
    const coreRate=view?.siege==='pair' && current?.duration>0 ?
      current.rates?.[Math.max(0,Math.min(9,Math.floor(10*(at-current.start)/current.duration)))] : null;
    const parryNow=pvp && !!$(root,'[data-intent="guard"][data-parry]');
    const shownWard=guarding && quick ? readCount(text($(root,'[data-war-rank="b"] strong'))) : null;
    let pressure=1;
    if (current?.start) {
      for (const step of current.pressure) if (at>=current.start+step.after) pressure=step.factor;
      pressure+=(current.rush||0)/100;
    } else {
      const match=text($(root,'[data-arena-note]')).match(/натиск.*?\+(\d+)%/i);
      if (match) pressure=1+Number(match[1])/100;
    }
    const lane=$$(root,'[data-cast-banner] .cw-ult').filter(visible);
    const casting=(!pvp && current?.lane==null && lane.some(el=>!el.classList.contains('cw-resolved'))) ||
      caption==='Союзник';
    const personal=prior?.explicitLock ? prior.lock===0 : !!series &&
      /у каждого (?:игрока )?свой откат/i.test(text($(root,'[data-rank-help]'))+' '+text($(root,'[data-series-help]')));
    const teamLeft=personal ? 0 : Math.max(0,laneDOM-time,(prior?laneUntil-at:0));
    const laneFree=caption!=='Команда' && caption!=='Союзник' &&
      (personal || !teamLeft && !casting && (!prior||at>=preparingUntil));
    const alertVisible=ultAlert || caption==='Отказ';
    // The game keeps the old rejection caption for 6.5 s after the button unlocks.
    const retrying=!guarding && retryUlt?.id===ident && retryUlt.combo===effective({quick},cfg).combo &&
      time<retryUlt.until && time>=retryUlt.at && charge===100 && enabled(energy);
    const rejected=alertVisible && !retrying;
    const ultDelay=rejected?'Отказ':/^(Команда|Союзник|Ранг|Личный|Проверка)$/.test(caption)?caption:'';
    const castMs=(guarding?current?.guardCast:current?.cast)??(ms(text($(root,'[data-rank-help]')).match(/Подготовка\s+([\d,.]+)\s*с/i))||2400);
    const canUlt=!!energy && !rejected && slotsAgree && !blocked('ult') && current?.ultAllowed!==false &&
      (left==null || left>castMs/1000+.45) &&
      (!current?.ultReady || at>=current.ultReady) && (!lastUlt || time-lastUlt>=3000);
    const basic=button(root,'beam');
    const ready=(d.actionReady==='true' || (d.actionReady==null && (/готов к бою/i.test(readyText) || enabled(basic)))) &&
      !/подготовка ульты|откат|запрос|ожидание старта/i.test(readyText) && (!current?.ready || at>=current.ready);
    const batch=!series && !blocked('batch') && !!$(root,'[data-batch-rank],.pw-reserve details select') &&
      !!$(root,'[data-use-batch],.pw-reserve details button') && !!$(root,'[data-batch-quantity],.pw-reserve details input');
    // Offscreen buttons still work. The game's keyboard shortcut and native ×3 do not.
    const seriesVisible=d.arenaVisible!=='false' && (!d.screen || d.screen==='battle');
    if(series?.autoControl && !seriesVisible){
      // Scrolling disables the native timer and shortcut. Only use an already selected triple.
      series.direct=d.arenaVisible==='false' && d.screen==='battle' && series.automatic &&
        !!series.rank && (!current?.award || current.award===series.rank) && enabled(button(root,'supply')) &&
        selectionOK(root,{award:true,rank:series.rank,count:3},true);
      series.ready=series.direct;
    }
    const held=hands(root), hand=held.map(rankList);
    const exactHand=held.filter(exactSlot).map(rankList);
    const s={practice,coreRate,parryNow,shownWard,time,at,ident,phase,safety,terminal,ready:ready&&!sending,sending,badConnection,charge,slots,stock,spent,reported,open,mine,ownCount,
      inReach:pvp && !guarding && view.siege==='pair' && d.front==='city' ? fieldRange?.() : undefined,
      ultRejected:alertVisible,
      quick,quickStock,hitCooldown,shieldCooldown,rankDelay,cooling,rankWait,noHero,pvp,side:view?.side,view,guarding,guardSpend,castMs,lead:view?.lead,
      exactHand,seriesVisible,handOnly:blocked('handOnly') || !!series && blocked('batch'),teamLeft,browsing,series,
      personalCooldown:d.actionReady==='false' && /^Откат\s/i.test(readyText),
      hp,maxHP,left,duration,weak,weakFactor,canUlt,ultDelay,ultReady:!rejected && laneFree && enabled(energy) && charge>=100,
      canRefill:!blocked('load') && !!button(root,'open'),laneFree, current, hand,batch,
      awake:!guarding && (basic?.dataset.awake==='true' || at<current?.awakeUntil),
      beamReady:!noHero && enabled(basic),beam:noHero?0:(guarding?current?.shieldPower:current?.beam)||240,
      multiplier:guarding?1:pressure*(current && at<buffUntil?current.support:1),
      power:(guarding?current?.guardPower:current?.power)||defaultPower,
      maxBatch:current?.maxBatch??bounded($(root,'[data-batch-quantity]')?.max,1,3,3),interval:Math.max((guarding?shieldCooldown:hitCooldown)/1000,cadence)};
    if (current?.cardsAllowed===false) { s.batch=false;s.hand=[];s.exactHand=[];if(series)series.ready=false; }
    if(running && issued>=5 && lastShot)s.measuredInterval=s.interval;
    if (running && !safety && (!history.length || time-history.at(-1).at>=800)) {
      if (history.length && (time-history.at(-1).at>4000 ||
        mine!=null && history.at(-1).mine!=null && mine<history.at(-1).mine))history=[];
      history.push({at:time,hp,mine,lead:s.lead});
      history=history.filter(item=>time-item.at<=20000);
    }
    s.pace=practice?null:paceFor(s,history.filter(v=>Number.isFinite(pvp?v.lead:v.hp)),cfg.margin);
    s.personalNeed=mode==='pace'?personalGoal(s,history,cfg.minDps):0;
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
  function prepareOnTab(root,s,move) {
    const back=$(root,'[data-screen-button="'+root.dataset.screen+'"]');
    const dialog=$(root,'[data-loadout-dialog]');
    if (!s.quick || !dialog || dialog.open || anyModal() || !enabled(back) ||
        !s.ready || !infoTab(root) || document.hidden) return false;
    // Use the same native preparation handlers. They return to battle
    // synchronously, so restore the selected tab before the browser paints.
    const target=root.dataset.screen;
    const pick=move.kind==='load';
    const use=pick?$(dialog,'[data-war-rank="'+move.combo[0]+'"]'):$(dialog,'[data-use-batch]');
    if (!use || use.matches(':disabled,[aria-disabled=true]') || use.closest('[inert]')) return false;
    const rank=$(dialog,'[data-batch-rank]'), qty=$(dialog,'[data-batch-quantity]');
    if (!pick && (!rank || !qty || rank.disabled || qty.disabled ||
        !Array.from(rank.options).some(o=>o.value===move.rank && !o.disabled) ||
        !Number.isInteger(move.count) || move.count>+qty.max || move.count<1)) return false;
    const old=[rank?.value,qty?.value];
    try {
      if (!pick) {
        rank.value=move.rank;qty.value=String(move.count);
        if (rank.value!==move.rank || !qty.validity.valid) return false;
      }
      use.click();
    } finally {
      if (!pick) {rank.value=old[0];qty.value=old[1];}
      if (root.dataset.screen==='battle' && target!=='battle' && enabled(back)) back.click();
    }
    return root.dataset.screen===target && (pick?slotsFromDOM(root)===move.combo:selectionOK(root,move));
  }
  function startJob(root,s,move) {
    if (s.browsing) {
      if (!prepareOnTab(root,s,move)) {
        waitFor(move.kind==='load'?'load':'batch',4500);
        fallback='Жду подтверждения подготовки на арене';
      }
      return;
    }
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
      journal?.intent(mode,{kind:'slots',combo:j.combo,reason:j.reason},s);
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

  const exactSlot=el=>el.dataset.stocked==='true' && el.hasAttribute('data-hand-slot') &&
    !!el.dataset.instance && !el.hasAttribute('data-rank-wait');
  const captions=el=>[text(el),el?.getAttribute?.('aria-label'),el?.title].filter(Boolean);
  function selectionOK(root,move,direct=false) {
    const el=button(root,'supply');
    if (move.award) {
      const actual=seriesFromDOM(root);
      if (!(direct ? actual?.automatic : actual?.ready) || actual.rank!==move.rank || move.count!==3 ||
          !$(root,'[data-strike-size="3"][aria-pressed="true"]')) return false;
    }
    if (move.count===1 && $(root,'[data-strike-size="3"][aria-pressed="true"]') &&
        !seriesFromDOM(root)?.autoControl) return false;
    if (move.exact && (move.count!==1 || !hands(root).some(b=>exactSlot(b) &&
        b.getAttribute('aria-pressed')==='true' && rankList(b)===move.rank) ||
        /^серия/i.test(text($(root,'[data-supply-power]'))) || visible($(root,'[data-clear-copy]')))) return false;
    if (move.count===1 && visible($(root,'[data-clear-copy]')) && !/^серия/i.test(text($(root,'[data-supply-power]')))) return false;
    const guard=root.dataset.guarding==='true';
    const verb=guard?/^(?:поставить )?щит/i:root.dataset.battleMode==='pvp'?/^(ударить|(?:дать )?отпор)/i:/^ударить/i;
    const labels=captions(el),caption=labels[0]||'';
    if (!verb.test(caption)) return false;
    const shown=caption.replace(verb,'').match(/^\s*[·×:—-]?\s*(\d+)\s*([cde])(?:\s|$)/i);
    const sel=$(root,'[data-supply-rank]'), qty=$(root,'[data-quantity]');
    if (sel && lowerRank(sel.value)!==move.rank || qty && +qty.value!==move.count) return false;
    if (shown) return +shown[1]===move.count && lowerRank(shown[2])===move.rank;
    if (move.award) return false;
    if (!sel || !qty || !el?.hasAttribute('data-supply')) return false;
    return /^серия/i.test(text($(root,'[data-supply-power]'))) ||
      (move.count===1 && hands(root).some(b=>b.getAttribute('aria-pressed')==='true' && rankList(b)===move.rank));
  }
  function fire(root,s,move,control) {
    if (!running || pending || !enabled(control) || document.hidden || !root.isConnected ||
        s.ident!==fight || anyModal() || clock()<nextAction || root.dataset.actionReady==='false') return;
    if (lifecycle && !lifecycle.canFire()) return;
    if (s.pvp) {
      const check=pvpView(root,s.current);
      if (root.dataset.battleMode!=='pvp' || root.dataset.spectator==='true' ||
          check.fault || check.ended || check.side!==s.side || check.guarding!==s.guarding ||
          guardTarget(check)!==check.guarding ||
          (check.guarding && check.invasion && (move.kind==='ultimate' || move.count>1 || s.series?.automatic)) ||
          (check.guarding && (!wardRoom({...s,view:check}) ||
            move.kind==='ultimate' && !fitsBBB({...s,view:check},move.combo))) ||
          (check.guarding && move.kind!=='beam' && (!s.guardSpend || prefs.spend!==true))) return;
    } else if (root.dataset.battleMode==='pvp' || root.dataset.guarding==='true') return;
    recordAction(s,move);
    if (move.award && s.series?.autoControl && !s.series.direct) {
      const key=new KeyboardEvent('keydown',{code:'KeyE',key:'e',bubbles:true,cancelable:true,composed:true});
      root.dispatchEvent(key);
      if (!key.defaultPrevented && pending && !pending.outcome) pending.outcome='refused';
    } else control.click();
  }
  function recordAction(s,move) {
    team?.spent(s,move);
    const now=clock(), previous={...committed}, priorUsed=inventoryCheck && {...inventoryCheck.used};
    const priorRanks={};
    for (const r of stockRanks) {
      const n=move.kind==='ultimate'?move.combo.split(r).length-1:move.rank===r?move.count:0;
      if (!n) continue;
      priorRanks[r]=blockedUntil['rank-'+r]||0;
      if (s.rankDelay) waitFor('rank-'+r,(r==='b'?2000:s.rankDelay)+(move.kind==='ultimate'?s.castMs:0));
      if (s.open[r]!=null && inventoryCheck) {
        inventoryCheck.used[r]=inventoryCheck.counts[r]-s.open[r]+n;
        rememberStock();
      }
      const known=s.stock[r]??committed[r]?.cap;
      committed[r]={at:s.at,actions:s.current?.actionCount==null?null:s.current.actionCount+1,
        floor:s.spent[r]==null ? committed[r]?.floor : s.spent[r]+n,
        cap:practice || known==null ? null : Math.max(0,known-n)};
    }
    if (move.kind!=='beam') lifecycle?.checkpoint({until:now+(move.kind==='ultimate'?45000:15000),
      ult:move.kind==='ultimate',rank:move.rank,holds:committed});
    pending={...move,banked:!!s.series?.rank,time:now,previous,priorUsed,castMs:s.castMs,countBefore:s.ownCount,readyBefore:s.current?.ready,
      chargeBefore:s.charge,priorRanks,priorAlert:s.ultRejected,guarding:s.guarding};
    nextAction=now+Math.max(300,s.guarding && move.kind!=='ultimate'?s.shieldCooldown:s.hitCooldown);
    issued++;
    lastMove=(s.guarding?'Щит · ':'')+move.reason;
    records?.intent(mode,move,s,pending.time,cfg,blockedUntil);
  }
  function beam(root,s,reason) {
    const el=button(root,'beam');
    if (s.noHero || !enabled(el)) { note=s.guarding?'Щит SSS пока недоступен':'Луч SSS пока недоступен'; return; }
    fire(root,s,{kind:'beam',reason:(s.awake?'SSS ×1,5':'SSS')+(reason?' · '+reason:'')},el);
  }
  function nextHandCard(root,s,move,why){
    if(mode!=='max' || s.guarding || !s.series || !move.exact)return beam(root,s,why);
    // Only selection has happened. Re-read the hand, excluding each failed rank once.
    const fresh=read(root);
    if(!fresh.ready || fresh.safety || fresh.sending || fresh.guarding || pending || fresh.ident!==s.ident)return;
    const skipped=[...(move.skipped||[]),move.rank];
    const next=decide({...fresh,handOnly:true,exactHand:fresh.exactHand.filter(r=>!skipped.includes(r))},mode,cfg);
    if(next.kind==='card' && next.exact)return play(root,fresh,{...next,skipped});
    if(next.kind!=='wait')return beam(root,fresh,why);
  }
  function play(root,s,move) {
    if (move.kind==='wait') return;
    if (move.kind==='beam') return beam(root,s,move.reason);
    if (move.kind==='load') return startJob(root,s,move);
    if (move.kind==='ultimate') {
      const active=effective(s,cfg);
      if (!active.ult || !s.ultReady || s.slots!==active.combo || !canAffordUlt(s,active) ||
          s.quick && slotsFromDOM(root)!==active.combo) return;
      return fire(root,s,move,button(root,'ultimate'));
    }
    if (move.award ? !canSpendSeries(s,cfg,move.rank) : available(s,cfg,move.rank)<move.count)
      return beam(root,s,'Лимит карт');
    if (move.award && s.series?.autoControl) {
      if(s.inReach===false || (s.inReach===true && fieldRange?.()===false))return;
      const actual=seriesFromDOM(root,s.current);
      if(s.series.direct && root.dataset.arenaVisible==='false' && root.dataset.screen==='battle' &&
          selectionOK(root,move,true))return fire(root,s,move,button(root,'supply'));
      if (s.seriesVisible && root.dataset.arenaVisible!=='false' && actual?.autoControl && actual.ready && actual.rank===move.rank && move.count===3)
        fire(root,s,move,$(root,'button[data-strike-size="3"]'));
      return;
    }
    if (move.award && !selectionOK(root,move)) {
      const three=$(root,'button[data-strike-size="3"]');
      if (enabled(three) && seriesFromDOM(root,s.current)?.rank===move.rank &&
          three.getAttribute('aria-pressed')!=='true') three.click();
    }
    if (!selectionOK(root,move)) {
      const card=move.count===1 && hands(root).find(b=>rankList(b)===move.rank && (!move.exact||exactSlot(b)));
      if (card) card.click(); // One click selects a hand slot; only the attack button spends it.
      else if (move.exact) return nextHandCard(root,s,move,'Карта в руке сменилась');
      else if (s.batch) return startJob(root,s,move);
    }
    const hit=button(root,'supply');
    if (!selectionOK(root,move) || !enabled(hit)) {
      if (move.award && s.time>=nextSupplyNotice) {
        records?.diagnostic(mode,'Серия ×3 '+move.rank.toUpperCase()+' · '+
          (captions(hit).some(x=>/считаем карты|^проверка/i.test(x))?'идёт подсчёт':!enabled(hit)?'удар недоступен':'не подтверждён состав'));
        nextSupplyNotice=s.time+5000;
      }
      if (move.award || !move.exact && s.exactHand.length && !enabled(hit) && selectionOK(root,move)) {
        waitFor('handOnly',1600);
        const alternate=decide({...s,handOnly:true},mode,cfg);
        if (alternate.kind!=='card' || alternate.exact) return play(root,s,alternate);
      }
      if(move.exact && mode==='max' && s.series && !s.guarding)
        return nextHandCard(root,s,move,'Карта недоступна после выбора');
      // No click was submitted. Only suppress the unavailable selection briefly.
      if(move.count===1)waitFor('rank-'+move.rank,1000);
      else waitFor('batch',1200);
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
    const casting=p.kind==='ultimate' && (s.charge<p.chargeBefore ||
      s.current?.ultReady>s.at || /подготовка ульты/i.test(text($(root,'[data-ready]'))));
    // Only an explicit rejection with unchanged counters can release a DOM-only hold.
    if(!s.ultRejected)p.priorAlert=false;
    if(!s.current && !s.guarding && !p.guarding && !p.priorAlert && p.kind==='ultimate' && !p.outcome && !casting &&
       s.ultRejected && !s.sending && !s.badConnection && !s.safety && s.ready && !readyMoved &&
       p.countBefore!=null && s.ownCount===p.countBefore && s.charge===100){
      p.outcome='refused';
      records?.outcome(p.time,'screenRefusal');
      records?.diagnostic(mode,'Ульта · отказ на экране, заряд 100%');
    }
    if(p.outcome==='refused' && p.clearRank && (readyMoved || countMoved || casting))p.outcome='unknown';
    if (p.outcome==='refused') {
      if(p.guarding && s.view?.invasion)team?.refused();
      committed=p.previous;
      if (inventoryCheck && p.priorUsed) { inventoryCheck.used=p.priorUsed;rememberStock(); }
      if (p.kind!=='beam') lifecycle?.checkpoint(null);
      if (p.kind==='ultimate') {
        if(p.guarding || s.guarding)waitFor('ult',Math.max(4000,s.current?.lock??8000));
        else {
          // Undo only our speculative rank cooldown. Real rank and arena locks still apply.
          for(const [r,until] of Object.entries(p.priorRanks||{}))blockedUntil['rank-'+r]=until;
          const delay=retryUlt?.combo===p.combo && s.time<retryUlt.until?2000:1000;
          retryUlt={id:s.ident,combo:p.combo,at:s.time+delay,until:s.time+7500};
          waitFor('ult',delay);
          if(delay===1000)nextAction=Math.max(nextAction,retryUlt.at);
        }
        fallback='Сайт отклонил ульту · продолжаю обычные атаки';
      } else if (p.kind==='card') {
        if(p.clearRank && p.countBefore!=null && s.ownCount===p.countBefore){
          blockedUntil['rank-'+p.rank]=p.priorRanks?.[p.rank]||0;
          if(p.award && s.series?.rank===p.rank && s.series.keyboard)takeoverRank=p.rank;
        }else waitFor('rank-'+p.rank,Math.max(2000,s.rankDelay));
      }
      pending=null;
      // Re-read the budget and cooldowns before selecting the next attack.
      return true;
    }
    if (casting || readyMoved || countMoved || p.outcome==='accepted') {
      if (p.kind==='card' && s.series && (p.outcome==='accepted' || countMoved)) {
        if(p.count===3 || s.series.rank || s.series.collected===0)seriesRanks.clear();
        else if(p.count===1 && !p.banked)seriesRanks.add(p.rank);
      }
      if (p.kind==='ultimate') {
        retryUlt=null;
        lastUlt=s.time;
        laneDOM=Math.max(laneDOM,p.time+p.castMs+(s.current?.lock??8000));
        // If the receipt preceded the energy update, do not cast again on stale charge.
        if (!casting) waitFor('ult',s.current?.ultCooldown||45000);
      } else {
        if (lastShot && p.time-lastShot>=700 && p.time-lastShot<4000)
          cadence=0.75*cadence+0.25*(p.time-lastShot)/1000;
        lastShot=p.time;
      }
      if (!p.outcome || p.outcome==='unknown') records?.outcome(p.time,'counters',{ownCount:s.ownCount,mine:s.mine,guarding:p.guarding});
      if (p.kind==='card' && countMoved && s.current) lifecycle?.checkpoint(null);
      pending=null;
      return false;
    }
    // The site can consume KeyE without issuing a supply request. Only release
    // an unsent selection with fresh personal counters and no native receipt.
    if(p.award && !p.sent && !p.outcome && age>=1000 && root===transportRoot &&
       p.verifiedAt>p.time+500 && s.ready && !s.safety && !s.badConnection && !s.sending &&
       p.countBefore!=null && s.current.actionCount===p.countBefore && s.series?.rank===p.rank &&
       root.dataset.userId && navigator.onLine!==false){
      let clear=false;
      try{clear=sessionStorage.getItem('clubs-war-battle:'+root.dataset.userId+':'+s.ident)===null}catch{}
      if(clear){
        p.clearRank=true;p.outcome='refused';
        waitFor('handOnly',1200);
        records?.diagnostic(mode,'Серия ×3 '+p.rank.toUpperCase()+' · нет отправки, продолжаю');
        return true;
      }
    }
    if (age>=4000 && s.ready && !s.safety) {
      records?.uncertain(p.time);
      if (p.kind==='ultimate') {
        waitFor('ult',Math.max(8500,45000-age));
        fallback='Исход ульты неизвестен · продолжаю без повторного запуска';
      } else if (p.kind==='card') {
        // Retain the committed cost until reconciled. Other ranks stay playable.
        waitFor('verify-'+p.rank,2000);
        fallback='Проверяю расход '+p.rank.toUpperCase()+' · другие ранги доступны';
      } else {
        fallback='SSS без подтверждения · продолжаю после проверки готовности';
        waitFor('beamNote',2500);
      }
      pending=null;
      // Do not use the decision snapshot taken before the backoff was installed.
      return true;
    }
    note='Жду подтверждения · '+p.reason;
    return true;
  }
  let starting=false, timer=0;
  function stop(reason='Остановлено вручную',suspend=false) {
    team?.close();
    if (running) releaseSeries(arena());
    if (suspend) lifecycle?.leave();
    else if (running || starting || lifecycle?.armed()) lifecycle?.cancel();
    pauseFor('');
    trackUltWait('');
    manualUntil=0;
    if(running)journal?.mark(mode,'stop',{reason});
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
  function start(resume=false) {
    const root=arena(), id=activeID(root);
    if (practice && root?.dataset.astraMeasuring==='true') {note='Идёт замер тренировки';return;}
    if (!root || !id || !saveOptions()) return;
    if (running || starting || checking) return;
    const s=read(root);
    if (s.safety || document.hidden || anyModal()) {
      note=s.safety || 'Вернитесь на арену и закройте окна';
      return render(s);
    }
    const token=++epoch;
    starting=true;
    function begin(requireLease=false) {
      if (token!==epoch) return;
      if (fight!==id) {
        seriesRanks.clear();
        lastSupplyNotice='';nextSupplyNotice=0;
        committed={};
        blockedUntil={};
        nextAction=0;
        retryUlt=null;
        lastUlt=0;
        lastAward=takeoverRank='';lastRange=null;
      }
      const current=arena(), fresh=current && read(current);
      if (!fresh || fresh.ident!==id || fresh.safety || document.hidden || anyModal() ||
          (lifecycle && !lifecycle.claim(current,fresh,resume,requireLease)))
        return stop('Ожидание активной вкладки и готовности арены',true);
      fight=id;
      fightRole=fresh.pvp?fresh.side:'pve';
      lastGuard=fresh.guarding;
      switchAfter=0;
      starting=false;
      running=true;
      journal?.fromDOM(fresh);
      const selected=effective(fresh,cfg);
      const context=fresh.view?.invasion?'Вторжение · '+(fresh.guarding?'Щит':'Удар')+' · ':fresh.pvp?'PvP '+fresh.side+' · '+fresh.view.siege+' · '+(fresh.guarding?'Щит':'Удар')+' · ':'';
      journal?.mark(mode,'start',{combo:selected.ult?selected.combo:'',reason:context+(resume?'Автостарт · ':'')+(selected.ult?'Ульта '+selected.combo.toUpperCase():'Без ульты')});
      history=[];
      cadence=1.25;
      lastShot=issued=0;
      fallback='';
      lastMove='Ещё нет действий';
      note='Проверяю арену';
      // A presentation or connection failure must not tear down the battle lease.
      const initPart=(stage,fn)=>{
        try{fn()}catch(err){
          try{records?.diagnostic(mode,'Ошибка запуска · '+stage+' · '+err?.name)}catch{}
        }
      };
      initPart('координатор',()=>team?.tick(current,fresh));
      initPart('серия',()=>{if(!team?.pending())syncSeries(current,fresh);});
      initPart('панель',()=>render(s));
      schedule(0);
    }
    let entered=false;
    const failed=err=>{
      if(token!==epoch)return;
      if(entered || !lifecycle){
        stop(entered?'Ошибка запуска арены':'Не удалось проверить другие вкладки',true);
        return;
      }
      // A rejected Web Locks operation is different from a held lock. Use
      // the existing shared Tampermonkey lease, requiring a verified owner.
      entered=true;
      try{begin(true)}catch{stop('Ошибка запуска арены',true)}
    };
    try{
      if(!navigator.locks?.request){entered=true;begin();return;}
      navigator.locks.request(configKey+'.battle.'+id,{ifAvailable:true},lock=>{
        if(token!==epoch)return;
        entered=true;
        if(!lock)return stop('Автобой уже запущен в другой вкладке',true);
        return new Promise(resolve=>{releaseLock=resolve;begin()});
      }).catch(failed);
    }catch(err){failed(err)}
  }
  function limitedSeries(opt){
    return ranks.some(r=>opt.limit[r]!=null || opt.keep[r]>0);
  }
  function siteControls(s,opt){
    return s.series?.autoControl && opt.batch && opt.siteSeries && (!s.guarding || s.guardSpend) &&
      s.maxBatch>=3 && !limitedSeries(opt) && s.current?.cardsAllowed!==false;
  }
  let releaseRoot=null,awardSince=0,lastAward='',takeoverRank='',lastRange=null,rangeLoggedAt=0;
  function releaseSeries(root){
    if(!root || !seriesFromDOM(root)?.automatic){releaseRoot=null;return;}
    const one=$(root,'button[data-strike-size="1"]');
    if(enabled(one))one.click();
    releaseRoot=seriesFromDOM(root)?.automatic?root:null;
  }
  function syncSeries(root,s){
    releaseRoot=null;
    if(!s.series?.autoControl)return false;
    if(takeoverRank && (s.series.rank!==takeoverRank || !cfg.siteSeries || !cfg.batch)){
      takeoverRank=lastAward='';
    }
    const routeSeries=s.view?.invasion ? s.guarding || guardTarget(s.view) : team?.active() && s.view?.siege==='pair' && (team.level()>=2 ? !s.guarding || !team.target(s.view) : s.guarding);
    const site=!routeSeries && !takeoverRank && siteControls(s,cfg) && !(s.pvp && guardTarget(s.view) && !s.guardSpend);
    if(site===s.series.automatic)return false;
    if(!s.sending && !anyModal() && !document.hidden){
      const toggle=$(root,site?'button[data-strike-size="3"]':'button[data-strike-size="1"]');
      if(enabled(toggle))toggle.click();
      else if(site){
        // A hidden or unavailable native toggle must not block other actions.
        s.series.ready=false;
        return false;
      }
    }
    note=site?'Включаю авто ×3 сайта':'Выключаю авто ×3 сайта';
    return true;
  }
  function observeSiteSeries(root,args){
    if(!running || pending || activeID(root)!==fight || +args?.quantity!==3 ||
       !seriesFromDOM(root)?.automatic || !ranks.includes(args.rank))return;
    const s=read(root);
    if(!siteControls(s,cfg))return;
    recordAction(s,{kind:'card',award:true,rank:args.rank,count:3,reason:'Серия сайта ×3 '+args.rank.toUpperCase()});
  }
  function step(root,s) {
    if (s.terminal) return stop('Бой завершён');
    if (!s.ident) return pauseFor('Жду данных арены');
    if (fight!==s.ident) return stop('Арена сменилась');
    if (!s.safety && s.view?.invasion && fightRole==='defend' && s.current?.joined)fightRole=s.side;
    if (!s.safety && fightRole!==(s.pvp?s.side:'pve')) return stop('Сменилась сторона боя');
    if (lifecycle && !lifecycle.valid(root,s)) return stop('Сменилась вкладка или учётная запись',true);
    if (s.safety) {
      if (job && s.time-job.start>10000) cancelJob('Подготовка прервана');
      pauseFor(s.safety);
      // The native receipt control checks the previous action. Never replay an attack.
      if (s.badConnection && navigator.onLine!==false && s.time>=checkAt &&
          s.phase==='battle' && !anyModal() && root.dataset.screen!=='loadout') {
        const retry=$(root,'button[data-retry]');
        if (enabled(retry) && /^проверить действие$/i.test(text(retry))) {
          checkAt=s.time+12000;
          retry.click();
        }
      }
      return;
    }
    if(s.inReach!=null && s.inReach!==lastRange && (lastRange==null || s.time-rangeLoggedAt>2500)){
      lastRange=s.inReach;rangeLoggedAt=s.time;
      records?.diagnostic(mode,'Дистанция ×3 · '+(s.inReach?'в зоне':'вне зоны'));
    }
    if(team?.pending()){note='Получаю номер в очереди';return;}
    if(syncSeries(root,s))return;
    if (s.time<manualUntil) return pauseFor('Ручное действие · скоро продолжу');
    if (lastGuard!==s.guarding) {
      lastGuard=s.guarding;
      if (job) closeOurDeck();
      lifecycle?.changed();
      records?.diagnostic(mode,s.guarding?'PvP · Щит':'PvP · Удар');
      history=[];
      return;
    }
    if (s.time<resumeAt) return;
    if (!job && ((root.dataset.screen && root.dataset.screen!=='battle' && !s.browsing) || anyModal()))
      return pauseFor(anyModal()?'Открыто окно игры':'Другой экран арены');
    if (pauseReason) { if(s.time-pauseSince>4000)history=[];pauseFor(''); }
    if (s.sending) { note='Жду ответа арены';return; }
    trackUltWait(s.charge>=100 && effective(s,cfg).ult ? s.ultDelay : '');
    if (pending?.outcome==='refused' && waitForGame(root,s)) return;
    const guard=guardTarget(s.view);
    if (s.pvp && guard!==s.guarding) {
      if(guard && s.series?.automatic && (!s.guardSpend || s.view?.invasion)){releaseSeries(root);return;}
      if (job) { closeOurDeck(); return; }
      if (waitForGame(root,s)) return;
      note=guard?'Умная защита · жду переключения на щит':'Умная защита · возвращаюсь к удару';
      const control=$(root,guard?'button[data-intent="guard"]':'button[data-intent="strike"]');
      if (s.time>=switchAfter && enabled(control) && (!lifecycle || lifecycle.canFire())) {
        switchAfter=s.time+600;
        control.click();
        if (root.dataset.guarding===String(guard)) {
          switchAfter=0;
          lifecycle?.changed();
        }
      }
      // Let the arena re-render all costs, abilities and the selected action.
      return;
    }
    if (job) {
      note='Колода · '+job.reason;
      return advanceJob(root,s);
    }
    if (waitForGame(root,s)) return;
    if (!s.ready || s.time<nextAction) {
      note='Жду готовности · '+(text($(root,'[data-ready]')) || 'откат').slice(0,48);
      return;
    }
    if(!wardRoom(s)){note='Щит заполнен';lastAward='';return;}
    // Auto hides missing ranks. On a mid-cycle start, read the full guide once
    // via the site's non-spending ×1 toggle and restore auto before the hit.
    if(s.series?.automatic && !s.series.rank && s.series.collected>0 &&
       s.series.used?.length!==s.series.collected && !anyModal() && root.dataset.screen==='battle'){
      const one=$(root,'button[data-strike-size="1"]'),three=$(root,'button[data-strike-size="3"]');
      if(enabled(one) && enabled(three)){
        one.click();
        const full=seriesFromDOM(root,s.current);
        if(full?.used && full.collected===s.series.collected){
          seriesRanks.clear();
          for(const r of full.used)seriesRanks.add(r);
          s.series.used=full.used;
          s.series.first=full.first;
        }
        if(!full?.automatic && enabled(three))three.click();
        if(!seriesFromDOM(root)?.automatic)return;
      }
    }
    if(s.seriesVisible && s.series?.automatic && siteControls(s,cfg) && s.series.rank && s.inReach!==false){
      const r=s.series.rank;
      const eligible=!s.cooling?.[r] && !s.handOnly && canSpendSeries(s,cfg,r);
      const attempted=captions($(root,'[data-strike-guide]')).some(x=>/^(повтор )?вручную/i.test(x));
      if(!eligible)lastAward='';
      else {
        if(lastAward!==r){lastAward=r;awardSince=s.time;}
        const elapsed=s.time-awardSince;
        if(!attempted && elapsed<180){note='Серия сайта ×3 '+r.toUpperCase();return;}
        // Disable the native timer first. A new tick checks rank, range, balances
        // and cooldown again before E. Never retry a submitted site action.
        if(s.series.keyboard && (s.guarding || !s.pvp || s.view.siege!=='pair' || s.inReach===true)){
          takeoverRank=r;
          records?.diagnostic(mode,'Серия ×3 '+r.toUpperCase()+' · сайт не запустил, переход к Астре');
          syncSeries(root,s);
          return;
        }
      }
    }else lastAward='';
    // A single during rank cooldown clears the native batch selection. With
    // the field offscreen the game never reselects the same award by itself.
    if(!s.seriesVisible && s.series?.automatic && s.series.rank && !s.series.direct &&
       root.dataset.arenaVisible==='false' && root.dataset.screen==='battle' &&
       siteControls(s,cfg) && !blocked('reselect') && (!s.current?.award || s.current.award===s.series.rank) &&
       decide({...s,series:{...s.series,ready:true}},mode,cfg).award){
      const toggle=$(root,'button[data-strike-size="3"]');
      if(enabled(toggle) && (!lifecycle || lifecycle.canFire())){
        waitFor('reselect',700);
        toggle.click();
        // Re-read all site controls, counters and costs on the next tick.
        note='Выбираю серию ×3 '+s.series.rank.toUpperCase();
        return;
      }
    }
    const light=s.guarding && (s.view?.invasion || team?.active() && team.level()===1);
    const move=s.guarding && s.view?.invasion?raidMove(s):light?decide({...s,maxBatch:1,series:{used:[]},canUlt:false},mode,cfg):decide(s,mode,cfg);
    if(s.quick && s.charge>=100 && s.canUlt && !s.guarding && cfg.quickCombo!=='off'){
      const why=ultShortage(s,effective(s,cfg));
      if(why && why!==lastSupplyNotice && s.time>=nextSupplyNotice){
        records?.diagnostic(mode,'Ульта · '+why);
        lastSupplyNotice=why;nextSupplyNotice=s.time+5000;
      }else if(!why)lastSupplyNotice='';
    }
    // Keep a short opening for an affordable, fully charged ultimate when the
    // competing path is just about to unlock. Never wait on an uncertain clock.
    if (s.teamLeft>0 && s.teamLeft<=180 && s.charge>=100 && s.canUlt && !s.badConnection &&
        decide({...s,ultReady:true},mode,cfg).kind==='ultimate') {
      note='Ульта · до открытия пути '+Math.ceil(s.teamLeft)+' мс';
      return;
    }
    if(waitForRange(s,move)){note='Проверяю дистанцию';return;}
    note=move.reason;
    play(root,s,move);
  }
  function schedule(ms) {
    clearTimeout(timer);
    timer=setTimeout(loop,ms);
  }
  // Wake on native changes without polling the full arena every animation frame.
  let watchedRoot=null;
  const readyObserver=typeof MutationObserver==='function'?new MutationObserver(changes=>{
    if(!document.hidden && (running || prefs.auto && changes.some(e=>e.attributeName==='data-battle-status')))schedule(0);
  }):null;
  function loop() {
    try {
      if (document.hidden) return;
      const root=arena();
      if(root!==watchedRoot && readyObserver){
        readyObserver.disconnect();
        watchedRoot=root;
        if(root)readyObserver.observe(root,{attributes:true,attributeFilter:['data-action-ready','data-screen','data-guarding','data-arena-visible','data-battle-status']});
      }
      if (!root) {
        if (running) pauseFor('Жду возвращения арены');
        return;
      }
      // Before the first game render both legacy and quick-rank controls exist.
      // Wait for the site's choice instead of briefly showing a different setup.
      if(practice && !onRange(root)) {if(running)stop('Полигон закрыт');return;}
      if (!ui && root.dataset.mode==='server' && (!root.dataset.battleMode ||
          !labelsOf(root) || (root.dataset.quickRank==null && $(root,'[data-war-ranks]') &&
          root.dataset.actionReady==null))) return;
      if (!ui) mount();
      else placePanel(root,ui.host);
      const s=read(root);
      if(!running && releaseRoot)releaseSeries(releaseRoot);
      prepareStock(root,s);
      journal?.fromDOM(s);
      autoStart?.tick(root,s);
      try{team?.tick(root,s)}catch(err){if(running)records?.diagnostic(mode,"Сбой панели координатора · "+err?.name)}
      if (running) step(root,s);
      render(s);
    } catch (err) {
      if (running) {
        resumeAt=clock()+1500;
        pauseFor('Жду обновления разметки арены');
        if (ui) setText('[data-status]',note);
      }
      else if (ui) $(ui,'[data-status]').textContent='Не удалось прочитать арену';
    } finally {
      // A timer near the cooldown boundary is useful only if another input is possible.
      const now=clock(), untilReady=Math.max(nextAction-now,
        state && state.id===fight && state.ready ? state.ready-state.at-(now-state.seen) : 0);
      const interval=pauseReason?180:job?55:pending?90:
        untilReady>0?Math.min(350,Math.ceil(untilReady)+2):lastAward?45:80;
      schedule(document.hidden?1500:running?interval:950);
    }
  }
  window.addEventListener('pagehide',()=>{ stop('Вкладка закрыта · ожидаю возврата',true); clearTimeout(timer); });
  window.addEventListener('online',()=>{resumeAt=clock()+500;schedule(50);});
  window.addEventListener('offline',()=>schedule(0));
  window.addEventListener('pageshow',()=>schedule(0));
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden) {
      if (running) {
        releaseSeries(arena());
        pauseFor('Пауза · вкладка скрыта');
        history=[];
        if (job) cancelJob('Колода закрыта при смене вкладки',3500);
      }
    } else {
      tickAt=clock();
      schedule(0);
    }
  });
  function manualPause() {
    // Manual actions can still belong to the open journal after the user pressed Stop.
    records?.manual();
    if (!running) return;
    // Yield the controls briefly, leaving user-opened dialogs alone.
    manualUntil=clock()+650;
    job=null;
    pauseFor('Ручное действие · скоро продолжу');
  }
  document.addEventListener('keydown',event=>{
    if (event.key==='Escape' && (running || starting || lifecycle?.armed())) return stop();
    if (!event.isTrusted || event.ctrlKey || event.altKey || event.metaKey || event.target===ui?.host ||
        event.target.closest?.('input,textarea,select,[contenteditable]')) return;
    if (/^(Key[QWEASD]|Digit[123])$/.test(event.code)) {
      if(event.code==='KeyE')seriesRanks.clear();
      manualPause();
    }
  },true);
  document.addEventListener('click',event=>{
    if(running && event.isTrusted && !prefs.spend && event.target.closest?.('button[data-intent="guard"]') &&
       arena()?.contains(event.target))releaseSeries(arena());
  },true);
  document.addEventListener('pointerdown',event=>{
    if (!event.isTrusted || event.target===ui?.host || !arena()?.contains(event.target)) return;
    if (event.target.closest('[data-screen-button="members"],[data-screen-button="log"],[data-screen-button="battle"],[data-screen-panel="members"],[data-screen-panel="log"]')) return;
    if (event.target.closest('button,input,select,[role=button]')) manualPause();
  },true);

  function setText(selector,value) {
    const el=$(ui,selector);
    if (el.textContent!==value) el.textContent=value;
  }
  function updateOptions() {
    $(ui,'[data-mode-note]').hidden=!!forcedBattle || mode!=='max' || !prefs.notice;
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
  let displayedQuick=null, displayedGuard=false;
  function updateWarning(quick=quickArena(arena())) {
    displayedQuick=quick;
    for (const el of $$(ui,'[data-legacy]')) el.hidden=quick;
    for (const el of $$(ui,'[data-modern]')) el.hidden=!quick;
    for (const el of $$(ui,'[data-b-only]')) el.hidden=!quick;
    setText('[data-opt=quickCombo] option[value=bbb]','B × 3');
    $(ui,'[data-opt=refill]').disabled=!!forcedBattle || !cfg.ult;
    $(ui,'[data-opt=combo]').disabled=!!forcedBattle || !cfg.ult;
    const native=seriesFromDOM(arena())?.autoControl;
    $(ui,'[data-site-series]').hidden=!native || !cfg.batch;
    const info=
      native && cfg.batch && cfg.siteSeries && !limitedSeries(cfg)?'Сайт расходует ×3 в атаке и на щит при разрешении. Серия может опередить ульту.':
      mode==='pace' ? (cfg.minDps?'При отставании клуба или от личной цели добавляет карты.':'При отставании повышает ранг и расход. При опережении бьёт SSS.') :
      !cfg.batch?'До 1 карты за удар.':$(arena(),'[data-strike-size="3"]')?
      (cfg.quickCombo==='off'?'Сначала любая доступная ×3.':'Сначала готовая ульта, затем любая ×3.')+
      ' Для новой серии стараюсь собрать C, D и E.':'Сильнейший удар, до 3 карт за раз.';
    const ult=quick ? (cfg.quickCombo==='off'?' Ульта отключена.':
      ' Для ульты игра выберет 3 случайные свободные карты '+cfg.quickCombo[0].toUpperCase()+'.') :
      cfg.ult ? (cfg.combo==='cde'?' Ульта тратит по 1 C, D и E.':' Ульта тратит 3 C.') :
      ' Ульта выключена.';
    setText('[data-hint]',info+ult);
  }
  function saveOptions() {
    if(forcedBattle){
      const rank=$(ui,'[data-opt=quickCombo]').value;
      if(quickOptions.includes(rank) && rank!=='off' && cfg.quickCombo!==rank){
        cfg.quickCombo=rank;
        storeMode('max',{...loadOptions('max'),quickCombo:rank});
      }
      updateOptions();
      return true;
    }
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
      cfg[key]=el.type==='checkbox'?el.checked:key==='siteSeries'?el.value==='true':key==='margin'?bounded(el.value,0,90,15):
        key==='minDps'?bounded(el.value,0,99999,0):el.value;
    }
    if (cfg.combo!=='ccc') cfg.combo='cde';
    for (const el of $$(ui,'[data-rank]')) {
      cfg[el.dataset.field][el.dataset.rank]=int(el.value)??(el.dataset.field==='limit'?null:0);
    }
    storeMode(mode,cfg);
    updateWarning();
    return true;
  }
  let sampleFight='', samples=[];
  // Native triples advance the range's own counter without an Astra request.
  // Median spacing excludes occasional long casts, already priced in the model.
  let rangeTick=null;
  function rangeInterval(s){
    if(!running || s.safety || s.guarding || s.terminal || s.ownCount==null){
      rangeTick=null;return 0;
    }
    const prev=rangeTick;
    if(!prev || s.ownCount<prev.count || s.time-prev.at>5000 || s.time<prev.at){
      rangeTick={at:s.time,count:s.ownCount,gaps:[]};return 0;
    }
    if(s.ownCount>prev.count){
      const gap=(s.time-prev.at)/1000;
      if(prev.count>0 && s.ownCount===prev.count+1 && gap>=0.5){
        prev.gaps.push(gap);
        if(prev.gaps.length>25)prev.gaps.shift();
      }
      prev.at=s.time;prev.count=s.ownCount;
    }
    const gaps=prev.gaps;
    return gaps.length<5?0:[...gaps].sort((a,b)=>a-b)[Math.floor(gaps.length/2)];
  }
  function showRates(s){
    const forecast=s.practice?{...s,measuredInterval:rangeInterval(s)}:s;
    const projection=estimateDamage(forecast,mode,cfg);
    $(ui,'[data-estimate]').hidden=!projection;
    $(ui,'[data-personal-goal]').hidden=mode!=='pace';
    $(ui,'[data-personal-hint]').hidden=mode!=='pace'||s.terminal;
    if(s.guarding)setText('[data-personal-hint]','Цель действует только в атаке.');
    if(projection){
      const {lo,hi,unknown}=projection;
      const warn=cfg.minDps>Math.round(hi);
      const recent=history.at(-1),firstHit=history[0];
      const actual=running && recent && recent.at-firstHit.at>=2000 &&
        recent.mine!=null && firstHit.mine!=null && recent.mine>=firstHit.mine ?
        (recent.mine-firstHit.mine)*1000/(recent.at-firstHit.at):null;
      setText('[data-personal-hint]','Ориентир '+fmt(lo)+'–'+fmt(hi)+' урона/с. '+
        (!cfg.minDps?'0 — только по темпу клуба.':warn?'Цель выше прогноза. Лимиты сохраняются.':
          actual==null?'Среднее за 20 с. Лимиты сохраняются.':
          'За '+fmt((recent.at-firstHit.at)/1000)+' с · '+fmt(actual)+' из '+fmt(cfg.minDps)+' урона/с.'));
      const range=k=>Math.round(lo*k)===Math.round(hi*k)?fmt(hi*k):fmt(lo*k)+'–'+fmt(hi*k);
      setText('[data-dps]',range(1));
      setText('[data-dpm]',range(60));
      setText('[data-basis]',(mode==='pace' && hi>lo?'От SSS до игры картами · ':'')+
        (s.practice?'среднее за 10 мин · учебные карты возвращаются':projection.field?'оценка по PvE и тренировке':'оценка по тренировке')+
        (forecast.measuredInterval?' · с учётом темпа':'')+
        (s.current?.rush?' · текущий натиск':'')+
        (s.coreRate!=null?' · до щита, по открытому HP ≈ '+range(s.coreRate/100)+'/с':'')+
        (unknown?' · запас карт не подтверждён':''));
    }
    // Use deltas from the personal counter. Never include prior damage on reload.
    const key=s.ident+'-'+s.side+'-'+mode+'-'+s.guarding;
    const last=samples.at(-1);
    if(!running || !projection || s.safety || s.mine==null || key!==sampleFight ||
       last && (s.mine<last.mine || s.time-last.at>4000 || s.time<last.at))samples=[];
    sampleFight=key;
    if(running && projection && !s.safety && s.mine!=null && (!samples.length || s.time-last.at>=950)){
      samples.push({at:s.time,mine:s.mine});
      while(samples.length>1 && s.time-samples[1].at>=60000)samples.shift();
    }
    const end=samples.at(-1), first=samples[0];
    const dt=first?(end.at-first.at)/1000:0;
    setText('[data-actual]',dt>=5?'Факт за '+fmt(dt)+' с · '+fmt(end.mine-first.mine)+' урона · '+fmt((end.mine-first.mine)/dt)+'/с':'');
  }
  function render(s) {
    const busy=running||starting;
    $(ui,'[data-check-stock]').disabled=busy||syncing;
    const panel=$(ui,'section');
    panel.dataset.running=String(busy);
    panel.dataset.paused=String(!!(busy && (s?.safety || pauseReason)));
    setText('[data-toggle]',busy?'Стоп':'Старт');
    setText('[data-title]',practice?'Автобой · тренировка':'Автобой');
    setText('[data-status]',running?(note||'Идёт бой'):starting?'Проверяю вкладки':s?.safety||note||'Ручной запуск · Esc для остановки');
    setText('[data-last]',lastMove==='Ещё нет действий'?'—':lastMove);
    if (!s) return;
    $(ui,'[data-pvp]').hidden=!s.pvp;
    if (s.pvp) {
      const side=s.side==='attack'?'Атака':s.side==='defend'?'Защита':'Ожидание';
      setText('[data-side]',(s.view.invasion?'Вторжение · ':'PvP · '+side+' · ')+(s.guarding?'Щит':'Удар'));
      $(ui,'[data-defense]').hidden=!s.view.home;
      $(ui,'[data-guard-spend]').checked=prefs.spend===true;
      const {shield,shieldMax,estimated,guardAt,strikeAt}=s.view;
      let ratio=shield==null?'':(100*shield/shieldMax).toLocaleString('ru-RU',{maximumFractionDigits:1})+'%';
      if (ratio==='10%' && shield>guardAt) ratio='>10%';
      if (ratio==='60%' && shield<strikeAt) ratio='<60%';
      const value=shield==null?'Жду данные своего щита':
        'Свой щит '+fmt(shield)+' / '+fmt(shieldMax)+' · '+ratio+(estimated?' · лимит из тренировки':'');
      const extra=[s.parryNow?'Парирование сейчас':'',s.current?.shieldBonus?'Щит +'+s.current.shieldBonus+'%':'',
        s.coreRate!=null?'До HP после щита '+s.coreRate+'%':'',s.current?.rush?'Натиск +'+s.current.rush+'%':'',
        s.current?.pierce?'Пробивание '+s.current.pierce+'%':'',s.current?.parry?'Парирование '+s.current.parry+'%':'',
        s.current?.blocked!=null?'Поглощено мной '+fmt(s.current.blocked):'',
        s.charge>=100 && !fitsBBB(s,effective(s,cfg).combo)?'BBB · мало места в щите':''];
      setText('[data-shield]',[value,...extra].filter(Boolean).join(' · '));
      setText('[data-thresholds]',s.view?.invasion?'Вторжение · прогноз по ударам монстров':!practice && smartDefense && !(typeof team!=='undefined' && team?.active())?'Щит ≤ '+fmt(guardAt)+' (10%) · Удар ≥ '+fmt(strikeAt)+' (60%)':'');
      const pair=s.view.siege==='pair';
      setText('[data-balance]',s.view.invasion?'HP кристалла '+fmt(s.view.attackHP)+' · HP монстров '+fmt(s.view.defendHP):s.lead==null?'':(s.lead===0?(s.view.clubArena?'Ничья · замки остаются у клубов':'Равенство в пользу защиты'):
        (s.lead>0?'Впереди на ':'Отстаём на ')+fmt(Math.abs(s.lead))+(pair?' HP':''))+
        (pair && s.view.attackMax && s.view.defendMax?' · Макс. HP атаки / защиты '+fmt(s.view.attackMax)+' / '+fmt(s.view.defendMax):''));
    }
    if (displayedQuick!==s.quick) updateWarning(s.quick);
    const active=effective(s,cfg);
    setText('[data-my-damage]',fmt(s.mine));
    showRates(s);
    setText('[data-my-actions]',fmt(s.ownCount));
    setText('[data-weak]',s.weak?'+'+fmt((s.weakFactor-1)*100)+'% '+s.weak.toUpperCase():'');
    setText('[data-energy-info]',fmt(s.charge)+'%');
    const fill=$(ui,'[data-charge]'), width=Math.max(0,Math.min(100,Math.round(s.charge)))+'%';
    if (fill.style.width!==width) fill.style.width=width;
    const gems=$(ui,'[data-slots-view]');
    if (gems.dataset.value!==s.slots) {
      gems.dataset.value=s.slots;
      gems.setAttribute('aria-label',s.slots?'Слоты ульты '+s.slots.toUpperCase():'Слоты ульты пусты');
      Array.from(gems.children).forEach((gem,i)=>{
        gem.dataset.tone=s.slots[i]||'';
        gem.dataset.letter=gem.dataset.tone.toUpperCase();
      });
    }
    const pace=s.pace;
    setText('[data-rate]',practice?'Полигон · учитывается личный урон':s.pvp?(pace?'Изменение отрыва за секунду · '+fmt(pace.team)+
      (pace.netTarget>0?' · Клубу нужно сокращать отставание на '+fmt(pace.netTarget)+' ед/с':''):'Жду счёта PvP'):
      pace?'Клуб '+fmt(pace.team)+' / нужно '+fmt(pace.goal)+' ед/с':'Жду здоровья и таймера');
    if (s.guarding) setText('[data-hint]',s.guardSpend?'На щит действуют выбранный режим, лимиты и ранг ульты.':
      s.noHero?'Бесплатный щит недоступен без героя SSS. Карты и ульта отключены.':'Только бесплатный щит SSS. Карты и ульта отключены.');
    else if (displayedGuard) updateWarning(s.quick);
    displayedGuard=s.guarding;
    for (const r of stockRanks) {
      const stock=fmt(s.stock[r]);
      const used=r==='b' && s.quick && s.reported.b==null && s.spent.b!=null?'≈'+fmt(s.spent.b):fmt(s.reported[r]);
      setText('[data-available='+r+']',stock);
      setText('[data-count='+r+']',stock+' / '+used);
    }
    const missing=(s.quick?stockRanks:ranks).some(r=>cfg.limit[r]!=null && s.spent[r]==null);
    if (!Object.keys(blockedUntil).some(blocked)) fallback='';
    const shortage=active.ult && s.quick && s.charge>=85?ultShortage(s,active):'';
    const why=shortage || (missing?'Без счётчика расхода ранги с лимитом закрыты.':
      active.ult && !active.refill && active.combo!==s.slots?'Подготовьте '+active.combo.toUpperCase()+' в «Колоде».':
      active.ult && s.quick && s.cooling[active.combo[0]]?'Жду отката ранга '+active.combo[0].toUpperCase()+'.':
      active.ult && s.charge>=85 && !canAffordUlt(s,active)?'На '+active.combo.toUpperCase()+' не хватает доступных карт.':
      active.ult && !s.laneFree?'Линия ульты занята. Обычные удары продолжаются.':'');
    const seriesHint=s.series?.rank && cfg.batch && s.inReach===false?
      'Серия ×3 готова. Подойдите ближе к противнику или его базе.' :
      s.series?.autoControl && cfg.batch && cfg.siteSeries && limitedSeries(cfg)?
      'Лимит или резерв C, D, E · серии под контролем Астры.' :
      s.series?.autoControl && !s.series.keyboard && cfg.batch && !siteControls(s,cfg) ?
      'Для серий ×3 включите горячие клавиши арены. Одиночные удары и ульты доступны.' : '';
    setText('[data-fallback]',[fallback||why,seriesHint].filter(Boolean).join(' · '));
  }
  function placePanel(root,host) {
    // The visible receipt follows the entire hand, SSS and ultimate strip.
    // The similarly worded gesture hint is inside the deck, above the cards.
    const receipt=$(root,'.aw-receipt');
    const stage=receipt?null:$(root,'.aw-stage') || $(root,'[data-combat-dock]');
    host.toggleAttribute('data-embedded',!!(receipt || stage));
    if (receipt) {
      if (receipt.previousElementSibling!==host) receipt.before(host);
    } else {
      const anchor=stage || root;
      if (anchor.nextElementSibling!==host) anchor.after(host);
    }
  }
  function mount() {
    initPrefs(arena());
    const host=document.createElement('div');
    host.id='astra-autobattle';
    ui=host.attachShadow({mode:'open'});
    // Match the arena's imperial toolbar, score strip and rank palette inside the shadow root.
    const panelStyle=`
      [data-rule]{padding:9px 14px;color:#ffe2ac;background:#432637;border-block:1px solid #785066}
      [data-mode]:disabled,[data-opt]:disabled,[data-rank]:disabled{cursor:not-allowed;opacity:.65}
      :host{all:initial;display:block;grid-column:1/-1;clear:both;container-type:inline-size;
        width:100%;min-width:0;margin:12px auto 0;font:500 13px/1.45 var(--arena-font,system-ui,sans-serif);color:#f4edf3;color-scheme:dark;text-align:left}
      *,*::before,*::after{box-sizing:border-box}
      [hidden],small:empty,[data-fallback]:empty,[data-weak]:empty{display:none!important}
      section{--gold:#ffd0ad;--light:#fff0d9;--muted:#c5bdd5;--edge:#b59ec72f;--pad:clamp(12px,2cqi,30px);
        background:#19182a;border:1px solid #85627c80;border-radius:16px;overflow:hidden;box-shadow:0 14px 58px #120c1f6b;
        font-variant-numeric:tabular-nums}
      :host([data-embedded]){margin:0}
      :host([data-embedded]) section{border-radius:0;border-width:1px 0 0;box-shadow:none}
      svg{display:block;width:17px;height:17px;flex:none;stroke:currentColor;fill:none;stroke-width:1.7;
        stroke-linecap:round;stroke-linejoin:round;pointer-events:none}
      h2,p,fieldset,button,input,select{margin:0}
      button,input,select{font:inherit;color:inherit;accent-color:#f8b58d}
      button,summary,select,label:has(input[type=checkbox]){cursor:pointer}
      button,select,input[type=number]{border:1px solid #675675;border-radius:8px;background:#393148;padding:6px 12px;min-height:32px}
      button{display:inline-flex;align-items:center;justify-content:center;gap:7px;font-weight:600}
      button:enabled:hover{background:#4b3a60}
      button:disabled,input:disabled,select:disabled{opacity:.55;cursor:default}
      :focus-visible{outline:2px solid #ffd9ae;outline-offset:2px}
      header,nav,.line,.brand,.actions,.label,.stats,.reserve,.list-ranks,footer,.gems,summary{display:flex;align-items:center}
      header{min-height:50px;gap:clamp(18px,3cqi,46px);padding:0 var(--pad);
        background:linear-gradient(to right,#2d1d30,#1c1b2d 55%,#1f2036);border-bottom:1px solid #ffdec626}
      .brand{gap:9px;color:var(--light);white-space:nowrap}
      .brand svg{width:28px;height:28px;color:#ffca91;filter:drop-shadow(0 0 6px #ff9a5266);stroke-width:1.2}
      h2{font:700 21px/1.15 "Siege Titles",Georgia,serif;letter-spacing:.012em}
      nav{align-self:stretch;gap:4px}
      nav button{position:relative;border:0;border-radius:0;background:none;color:#d2c6d6;align-self:stretch;padding:8px 12px;white-space:nowrap}
      nav button:enabled:hover,nav button[aria-pressed=true]{color:var(--gold);background:linear-gradient(transparent,#ffad7810)}
      nav button[aria-pressed=true]::after{content:"";position:absolute;inset:auto 6px -1px;height:3px;border-radius:3px 3px 0 0;
        background:linear-gradient(90deg,transparent,#ffb497 30%,#ffd9ae 70%,transparent)}
      .actions{margin-left:auto;gap:9px;padding:8px 0}
      [data-toggle]{min-width:100px;min-height:34px;color:#fff0ce;border:1px solid #f2be82bb;
        background:linear-gradient(#844437,#572936);box-shadow:inset 0 0 0 2px #29152680,0 1px 4px #12092666;
        text-shadow:0 1px 3px #261123}
      [data-toggle]:enabled:hover{background:linear-gradient(#a45741,#672f3d)}
      [data-toggle]::before{content:"";border:5px solid transparent;border-left:8px solid currentColor;border-right:0}
      section[data-running=true] [data-toggle]{color:#ffe1e5;border-color:#f4a1a2aa;background:linear-gradient(#84364d,#52243d)}
      section[data-running=true] [data-toggle]::before{border:none;width:9px;height:9px;border-radius:1px;background:currentColor}
      [data-fold]{height:32px;width:32px;padding:0;background:#ffffff06;border-color:#dba7b04a;color:#efe2e4}
      [data-fold]::before,summary::after{content:"";display:block;width:8px;height:8px;flex:none;border:solid currentColor;border-width:0 1.6px 1.6px 0;
        transform:translateY(-2px) rotate(45deg)}
      [data-fold][aria-expanded=true]::before,details[open] summary::after{transform:translateY(2px) rotate(225deg)}
      fieldset{padding:0;border:0;min-width:0}
      .body{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);padding:17px var(--pad);gap:0;
        background:radial-gradient(ellipse 50% 165% at 0 0,#672e3f69,transparent),radial-gradient(ellipse 52% 165% at 100% 10%,#314e8663,transparent),
          linear-gradient(#221e32,#191d34 65%,#141d39)}
      .tactics,.readout{min-width:0;display:flex;flex-direction:column;justify-content:center;gap:10px}
      .tactics{padding-right:var(--pad)}
      .readout{border-left:1px solid #ffdec62f;padding-left:var(--pad);gap:12px}
      .line{justify-content:space-between;gap:12px;min-width:0}
      label,.label{display:flex;align-items:center;gap:8px;min-width:0}
      .label{font-weight:600;color:var(--light)}
      .label svg,summary svg{color:var(--gold)}
      select,input[type=number]{background:#181628bf;border-color:#8c779e88;min-width:0}
      select{flex:1;max-width:275px;padding:6px 9px;font-weight:600}
      option{background:#262138;color:#f5edf9}
      input[type=number]{width:100%;padding:4px;text-align:center}
      .margin input{max-width:70px}
      [data-personal-hint]{color:var(--muted);line-height:1.35}
      input[type=checkbox]{appearance:none;display:grid;place-items:center;width:16px;height:16px;flex:none;border:1px solid #a591a6;
        border-radius:4px;background:#171326aa;cursor:pointer}
      input[type=checkbox]:checked{background:linear-gradient(#ffe0aa,#efa37f);border-color:#ffdfaa}
      input[type=checkbox]:checked::before{content:"";width:5px;height:9px;margin-top:-2px;border:solid #4b2937;border-width:0 2px 2px 0;transform:rotate(45deg)}
      .checks{display:flex;flex-wrap:wrap;gap:8px 20px}
    [data-defense]{display:grid;gap:7px;flex:1 0 100%;min-width:0}
      small,[data-hint],[data-last],[data-rate]{display:block;color:var(--muted);font-size:12px;line-height:1.45;overflow-wrap:anywhere}
      [data-start-hint]:not(:empty){margin-top:5px}
      [data-plan]:empty,[data-plan]:has(label[hidden]+small:empty){display:none}
      [data-plan] label{color:var(--gold);font-weight:600}
    [data-mode-note]{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;padding:8px var(--pad);
      background:#352735;border-bottom:1px solid var(--edge);color:var(--gold);font-size:12px}
    [data-mode-note] span{flex:1 1 290px}
    [data-mode-note] button{min-height:28px;padding:4px 9px}
      .stats{align-items:stretch}
      .stat{flex:none;padding:0 5%;border-left:1px solid var(--edge)}
      .stat:first-child{padding-left:0;border:0}
      .stat:last-child{flex:1;min-width:0;padding-right:0}
      .stat small{color:#d4ccdf;white-space:nowrap}
      .stat b{display:block;font-size:clamp(17px,1.9cqi,23px);line-height:1.28;color:var(--light);white-space:nowrap}
      .stat [data-energy-info]{color:#e9ceff}
    [data-estimate]{display:grid;gap:3px;padding-block:8px;border-block:1px solid var(--edge)}
    .forecast{display:flex;flex-wrap:wrap;align-items:baseline;gap:3px 12px}
    .forecast span{white-space:nowrap;color:var(--muted);font-size:12px}
    .forecast b{font-size:15px;color:var(--gold);font-weight:650}
    [data-actual]{color:#a1e3d0}
      .meter{height:7px;margin-top:7px;background:#131023;border:1px solid #b59bad69;border-radius:8px;padding:1px}
      .meter i{display:block;width:0;height:100%;border-radius:8px;background:linear-gradient(90deg,#8658ed,#d4a1ff 72%,#fff2cb);box-shadow:0 0 7px #b877ff8c}
      .gems{gap:8px;flex:none;padding-inline:4px}
      .gems i{display:grid;place-items:center;height:19px;width:19px;transform:rotate(45deg);border-radius:4px;
        background:#191525;border:1px solid var(--tone,#7b6b91);color:var(--tone,#ad9fc6)}
      .gems i::before{content:attr(data-letter);font:700 11px/1 system-ui;transform:rotate(-45deg)}
      [data-tone=b]{--tone:#87d6c2}[data-tone=c]{--tone:#b5a0ef}[data-tone=d]{--tone:#e5acb2}[data-tone=e]{--tone:#9acfee}
      .recent{min-height:24px;gap:10px;justify-content:flex-start;flex-wrap:wrap}
      [data-last]{color:#eee4f7}
      [data-weak],[data-fallback]{color:#ffd3a3;font-size:12px}
      [data-fallback]:not(:empty){background:#342133;border-top:1px solid #d2946b33;padding:8px var(--pad)}
      details{background:#1f1b2b;border-block:1px solid var(--edge)}
      summary{list-style:none;padding:11px var(--pad);gap:12px;font-weight:600;color:#f5edf9}
      summary::-webkit-details-marker{display:none}
      summary:focus-visible{outline-offset:-3px}
      summary::after{color:#c9bbda;margin:0 9px 0 3px}
      summary:hover{background:#ffffff05}
      .list-ranks{margin-left:auto;gap:clamp(12px,2.4cqi,35px);font-weight:500}
      .list-ranks span{display:flex;align-items:center;gap:7px}
      .badge{display:grid;place-items:center;width:23px;height:25px;background:#302a41;border-radius:6px;
        border:1px solid currentColor;color:var(--tone);font:700 15px/1 system-ui}
      .list-ranks output{color:#eae6f5;font-weight:600;line-height:1.2}
      .limits{display:grid;grid-template-columns:1.15fr 1fr;gap:18px;padding:2px var(--pad) 15px;align-items:center}
      .grid{display:grid;grid-template-columns:25px 1fr 21% 21%;gap:6px 9px;align-items:center;text-align:center}
      .grid>span{font-size:12px;color:#d5cde3}
      .grid [data-count]{color:#f5edf9;font-size:13px}
      .limits aside{display:grid;gap:9px;justify-items:start}
      footer{gap:12px;justify-content:space-between;min-height:40px;padding:6px var(--pad);background:#211d30;color:#cac0d5;font-size:12px}
      [data-status]{display:flex;align-items:center;gap:9px;overflow-wrap:anywhere}
      [data-status]::before{content:"";width:6px;height:6px;flex:none;border-radius:100%;background:#b4a8c3}
      [data-running=true] [data-status]::before{background:#8fd6c8;box-shadow:0 0 7px #80dccc88}
      [data-running=true][data-paused=true] [data-status]::before{background:#ffc793;box-shadow:0 0 7px #ffb36b88}
      [data-update]{color:#b6acc8;flex:none;max-width:100%}
      [data-update] button{min-height:28px;padding:4px 10px;color:#f5edf9}
      @container(max-width:860px){
        header{gap:8px}nav{gap:0}nav button{padding-inline:8px}.actions{gap:6px}
        .stat{padding-inline:3.4%}.gems{gap:6px}
        .gems i{height:16px;width:16px}.gems i::before{font-size:10px}
        .line{gap:7px}.checks{display:grid}
      }
      @container(max-width:690px){
        header{flex-wrap:wrap;gap:0 12px}.brand svg{width:24px;height:24px}h2{font-size:19px}
        nav{order:3;flex-basis:100%;justify-content:space-between}
        nav button{padding:10px 4px;gap:5px;font-size:12px}
        nav button::after{inset-inline:0!important}
        section[data-folded=true] nav{display:none}
        .body{grid-template-columns:1fr;padding-block:13px}
        .tactics{padding:0 0 13px}.readout{padding:12px 0 0;border:0;border-top:1px solid var(--edge);gap:8px}
        .limits{grid-template-columns:minmax(0,1fr);gap:12px}
        summary{display:grid;grid-template-columns:1fr 18px;gap:10px}
        summary::after{grid-row:1;grid-column:2;justify-self:center;margin:0}
        .list-ranks{grid-column:1/-1;margin:0;gap:6px;justify-content:space-between}
        .list-ranks span{gap:5px}.list-ranks output{font-size:12px}
        footer{flex-wrap:wrap;gap:6px;padding-block:9px}
        [data-update]{flex-basis:100%}
        [data-toggle]{min-width:90px}
      }
      @container(max-width:375px){
        nav button{gap:3px;font-size:11.5px;padding-inline:2px}
        nav svg{width:14px;height:14px}
        .list-ranks{gap:8px;flex-wrap:wrap}
        .list-ranks span{gap:4px}.badge{width:20px;height:23px;font-size:13px}
        .stat{padding-inline:3%}.stat small{font-size:11px}
        .stat b{font-size:16px}.gems{gap:6px}
        .gems i{width:14px;height:14px}
        .grid{gap:6px 4px}
      }
      @container(max-width:310px){
        nav svg{display:none}.list-ranks{display:grid;grid-template-columns:1fr 1fr}
        .stats{flex-wrap:wrap;row-gap:8px}.stat:last-child{flex-basis:100%;border-left:0;padding:0}
      }`;
    host.style.setProperty('--arena-font',getComputedStyle(arena()).fontFamily);
    const icon=(path,view=24)=>'<svg aria-hidden="true" viewBox="0 0 '+view+' '+view+'"><path d="'+path+'"/></svg>';
    const crest='<svg viewBox="0 0 32 32" aria-hidden="true">'+
      '<circle cx="16" cy="16" r="11.5" stroke-opacity=".55"/><path d="M8 8l16 16M8 24L24 8"/>'+
      '<path fill="#472035" d="M16 1l3.1 11.9L30 16l-10.9 3.1L16 31l-3.1-11.9L2 16l10.9-3.1Z"/>'+
      '<path fill="#ffe1a9" d="M16 10l2.5 6-2.5 6-2.5-6Z"/></svg>';
    const modeIcons={
      pace:icon('M2 13h5l3-9 4 16 3-10 2 3h3'),
      max:icon('M4 3h4l11 13-3 3L4 7ZM14 20l6-6m-2 4 3 3M20 3h-4l-2.5 3M20 3v4l-3.5 3.5M9 14l-4 3 2 2 4-3M4 14l6 6m-4-2-3 3')
    };
    const crystal=icon('M3 8l4-5h10l4 5-9 13ZM3 8h18M12 3l-4 5 4 13 4-13Z');
    const deck=icon('M4 4h12v16H4ZM9 13l-2-2 3-4 3 4-3 4-1-2ZM19 6l3 1-3 12');
    const rankBadge=r=>'<b class="badge" data-tone="'+r+'">'+r.toUpperCase()+'</b>';
    const rankOrder=stockRanks.slice().reverse();
    const onlyB=r=>r==='b'?' data-b-only':'';
    ui.innerHTML='<style>'+panelStyle+'</style><section aria-label="Автобой">'+
      '<header><div class="brand">'+crest+'<h2 data-title>Автобой</h2></div><nav aria-label="Режим автобоя">'+
      Object.entries(modes).map(([id,name])=>'<button type="button" data-mode="'+id+'">'+modeIcons[id]+name+'</button>').join('')+'</nav>'+
      '<div class="actions"><button type="button" data-toggle>Старт</button>'+
      '<button type="button" data-fold aria-expanded="true" aria-controls="orders" aria-label="Свернуть"></button></div></header>'+
      '<div data-rule hidden role="status">У противника от 5 млн HP. На этот бой включён «Максимум» без лимитов и резервов карт. Можно выбрать ранг ульты.</div>'+
      '<div data-mode-note hidden role="status"><span>Включён «Максимум» с ультой BBB. Лимиты и резервы сброшены. Проверьте автостарт перед боем.</span>'+
      '<button type="button" data-accept>Понятно</button></div>'+
      '<main id="orders"><fieldset><div class="body"><div class="tactics">'+
      '<div data-pvp class="checks" hidden><b data-side></b><small data-balance></small>'+
      '<div data-defense hidden><b>Защита клуба</b><small data-team-info>Автоматическое распределение</small><div><small data-shield></small><small data-thresholds></small></div>'+
      '<label><input type="checkbox" data-guard-spend>Разрешить карты и ульту на щит в PvP</label></div></div>'+
      '<label class="line" data-modern hidden><span class="label">'+crystal+'Ульта</span><select data-opt="quickCombo" aria-label="Ранг ульты">'+
      '<option value="off">Выключена</option><option value="eee">E × 3</option><option value="ddd">D × 3</option>'+
      '<option value="ccc">C × 3</option><option value="bbb">B × 3</option></select></label>'+
      '<div class="line" data-legacy><label><input type="checkbox" data-opt="ult">Ульта</label>'+
      '<select data-opt="combo" data-for="max pace" aria-label="Состав ульты"><option value="cde">CDE · поддержка</option><option value="ccc">CCC · урон</option></select></div>'+
      '<div class="checks"><label data-legacy><input type="checkbox" data-opt="refill">Подбирать и заменять слоты ульты</label>'+
      '<label data-for="pace max"><input type="checkbox" data-opt="batch">Серии до трёх карт</label>'+
      '<label data-site-series hidden>Серии ×3 <select data-opt="siteSeries"><option value="true">Авто сайта</option><option value="false">Автобой Астры</option></select></label>'+
      '<label data-for="max"><input type="checkbox" data-opt="weakFirst">При равном уроне выбрать слабость</label></div>'+
      '<label class="line margin" data-for="pace">Запас времени, сек.<input type="number" data-opt="margin" min="0" max="90" required></label>'+
      '<label class="line margin" data-personal-goal hidden>Мин. урон в секунду<input type="number" data-opt="minDps" min="0" max="99999" step="1" placeholder="0" inputmode="numeric"></label>'+
      '<small data-personal-hint hidden></small>'+
      '<div data-plan></div><p data-hint></p></div>'+
      '<div class="readout"><div class="stats"><div class="stat"><small>Мой урон</small><b data-my-damage>—</b></div>'+
      '<div class="stat"><small>Действия</small><b data-my-actions>—</b></div>'+
      '<div class="stat"><small>Заряд ульты</small><div class="line"><b data-energy-info>—</b>'+
      '<span class="gems" role="img" data-slots-view><i></i><i></i><i></i></span></div>'+
      '<div class="meter" aria-hidden="true"><i data-charge></i></div></div></div>'+
      '<div data-estimate><div class="forecast"><span>Прогноз урона</span><span>≈ <b data-dps>—</b> / с</span>'+
      '<span>≈ <b data-dpm>—</b> / мин</span></div><small data-basis></small><small data-actual></small></div>'+
      '<div class="line recent"><small>Последняя команда</small><span data-last></span><span data-weak></span></div>'+
      '<p data-rate data-for="pace"></p></div></div><p data-fallback></p>'+
      '<details><summary><span class="label">'+deck+'Лимиты и остатки карт</span><span class="list-ranks">'+
      rankOrder.map(r=>'<span'+onlyB(r)+'>'+rankBadge(r)+'<output data-available="'+r+'">—</output></span>').join('')+
      '</span></summary><div class="limits"><div class="grid"><span></span><span>Есть / ушло</span><span>Лимит</span><span>Оставить</span>'+
      rankOrder.map(r=>'<span'+onlyB(r)+'>'+rankBadge(r)+'</span><span'+onlyB(r)+' data-count="'+r+'"></span>'+
        ['limit','keep'].map(f=>'<input'+onlyB(r)+' type="number" aria-label="'+(f==='limit'?'Лимит ':'Оставить ')+r.toUpperCase()+
          '" data-rank="'+r+'" data-field="'+f+'" min="0" placeholder="'+(f==='limit'?'∞':'0')+'">').join('')).join('')+
      '</div><aside><small>Лимит действует весь бой, включая ульты и ручные удары. Пустое поле снимает лимит, 0 запрещает ранг. В поле «Оставить» укажите неприкосновенный запас.</small>'+
      '<button type="button" data-check-stock>Сверить открытые C, D, E</button>'+
        '<small data-verified>За 5 минут до боя Астра сверит запас для игры картами. Для BBB проверяется и ранг B. Приоритет у данных боя.</small></aside></div></details></fieldset></main>'+
      '<footer><div data-status role="status"></div></footer></section>';
    placePanel(arena(),host);
    services?.attach(ui);
    autoStart?.attach();
    updateOptions();
    $(ui,'fieldset').addEventListener('input',event=>{
      const el=event.target;
      if(el.type==='number' && el.validity.valid && (el.value==='' || int(el.value)!=null)){
        saveOptions();
        schedule(0);
      }
    });
    $(ui,'fieldset').addEventListener('change',event=>{
      if (!event.target.matches('[data-opt],[data-rank]') || !saveOptions()) return;
      if (job) closeOurDeck();
      lifecycle?.changed();
      if (running) records?.diagnostic(mode,'Настройки · '+(event.target.dataset.opt || event.target.dataset.field+' '+event.target.dataset.rank)+' · '+(event.target.type==='checkbox'?(event.target.checked?'вкл':'выкл'):(event.target.value||'сброс')));
      schedule(0);
    });
    if(practice){
      setText('[data-team-info]','На полигоне переключайте удар и щит вручную.');
      $(ui,'[data-check-stock]').hidden=true;
      setText('[data-verified]','На полигоне карты возвращаются. Лимиты учитывают действия Астры до перезагрузки.');
      const plan=$(ui,'[data-plan]');
      plan.innerHTML='<label><input type="checkbox" data-autostart>Автовступление и автостарт в настоящих боях</label><small>На полигоне запуск только вручную. Настройки общие. Положение «Удар» или «Щит» выбирайте на арене.</small>';
      const auto=$(plan,'input');
      const extra=document.createElement('label');
      extra.innerHTML='<input type="checkbox" data-arena-auto>Также арена клубов · 20:15 МСК';
      auto.parentNode.after(extra);
      const arenaAuto=extra.firstElementChild;
      arenaAuto.checked=prefs.arenaAuto!==false;
      arenaAuto.disabled=!prefs.auto;
      arenaAuto.onchange=()=>remember({arenaAuto:arenaAuto.checked});
      auto.checked=!!prefs.auto;
      auto.onchange=()=>{arenaAuto.disabled=!auto.checked;remember({auto:auto.checked,skip:null})};
    }else $(ui,'[data-check-stock]').onclick=()=>verifyStock(false);
    $(ui,'[data-guard-spend]').onchange=event=>{
      if(forcedBattle)return;
      remember({spend:event.target.checked});
      if(running && !prefs.spend && arena()?.dataset.guarding==='true')releaseSeries(arena());
      if (job) closeOurDeck();
      lifecycle?.changed();
      schedule(0);
    };
    $(ui,'[data-toggle]').onclick=()=>running||starting?stop():start();
    function fold(value){
      const main=$(ui,'main');
      main.hidden=value;
      $(ui,'section').dataset.folded=String(main.hidden);
      $(ui,'[data-fold]').setAttribute('aria-expanded',String(!main.hidden));
      $(ui,'[data-fold]').setAttribute('aria-label',main.hidden?'Развернуть':'Свернуть');
    }
    fold(!!prefs.folded);
    $(ui,'[data-fold]').onclick=()=>{fold(!$(ui,'main').hidden);remember({folded:$(ui,'main').hidden});};
    const limits=$(ui,'details');
    limits.open=!!prefs.limitsOpen;
    limits.ontoggle=()=>{if(!!prefs.limitsOpen!==limits.open)remember({limitsOpen:limits.open});};
    $(ui,'[data-accept]').onclick=()=>{remember({notice:false,explicit:true});$(ui,'[data-mode-note]').hidden=true;};
    for (const b of $$(ui,'[data-mode]')) b.onclick=()=>{
      if (forcedBattle || starting || checking || mode===b.dataset.mode || !saveOptions()) return;
      if (job) closeOurDeck();
      mode=b.dataset.mode;
      history=[];
      remember({mode,explicit:true,notice:false});
      cfg=loadOptions(mode);
      lifecycle?.changed();
      if (running) records?.diagnostic(mode,'Режим · '+modes[mode]);
      note='';
      updateOptions();
      render(read(arena()));
    };
    render(null);
  }
  if (document.readyState==='loading') document.addEventListener('DOMContentLoaded',()=>schedule(0),{once:true});
  else schedule(0);
})();
