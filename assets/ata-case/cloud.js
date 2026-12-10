(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ATACloud = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const copy = x => x === undefined ? undefined : JSON.parse(JSON.stringify(x));
  const canonical = x => JSON.stringify(x, (_, v) => v && !Array.isArray(v) && typeof v === 'object' ? Object.keys(v).sort().reduce((o,k)=>(o[k]=v[k],o),{}) : v);
  const equal = (a,b) => canonical(a) === canonical(b);
  const uuid = () => globalThis.crypto.randomUUID();
  // Same shape rule as ATACore.deletedEntries: one { card, task } record, or a batch { entries }.
  const deletedEntries = undo => !undo || typeof undo !== 'object' ? [] : Array.isArray(undo.entries) ? undo.entries : [undo];
  const undoes = (undo,id) => deletedEntries(undo).some(entry => entry?.card?.id===id);
  const empty = () => ({version:1,tasks:[],cards:[],settings:{font:'standard'},timelineUndo:null});
  // A sync push rejected with one of these statuses is a permanent, per-record rejection (bad payload,
  // too large, unprocessable) — never a transient service issue — so it must not block the rest of the
  // push queue. Keep this in sync with the SQL side's PT413 quota errors (see the account_sync migration).
  const SYNC_REJECT_STATUSES = [400,413,422];
  function config(raw = {}) {
    const environment = raw.environment || 'development';
    if (!['development','production'].includes(environment)) throw Error('云端环境配置无效。');
    if (!raw.url && !raw.anonKey) return {environment,configured:false};
    const url = new URL(raw.url);
    if (url.protocol !== 'https:' || url.port || !/^[a-z0-9-]{1,80}\.supabase\.co$/.test(url.hostname) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw Error('请使用 Supabase 项目的 HTTPS 地址。');
    const key = raw.anonKey || '';
    let publicKey = /^sb_publishable_[A-Za-z0-9_-]+$/.test(key);
    if (key.split('.').length === 3) {
      try { publicKey = JSON.parse(atob(key.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).role === 'anon'; } catch {}
    }
    if (!publicKey) throw Error('只允许公开的 publishable 或 anon 密钥，不能使用管理员密钥。');
    return {environment,configured:true,url:url.origin,anonKey:key,projectRef:url.hostname.split('.')[0]};
  }
  function verificationRequest(settings,email,input,type) {
    if(!['signup','recovery'].includes(type))throw Error('验证码或验证链接的用途无效。');
    const invalid=()=>Error('验证码或验证链接无效，请复制邮件中的完整验证码或原始验证链接。');
    if(typeof input!=='string' || input.length>4096)throw invalid();
    const value=input.trim();
    if(/^[0-9]{6,10}$/.test(value))return {email,token:value,type};
    // Accept only the configured project's original Auth link. Never navigate to its redirect target.
    if(!/^https:\/\/[^/?#]+\/auth\/v1\/verify\?/i.test(value) || /[\u0000-\u0020\u007f\\]/.test(value) || /%(?![0-9a-f]{2})/i.test(value))throw invalid();
    let url;
    try {url=new URL(value);} catch {throw invalid();}
    if(url.protocol!=='https:' || url.origin!==settings.url || url.username || url.password || value.split('/')[2].includes('@') || url.pathname!=='/auth/v1/verify' || url.hash)throw invalid();
    const tokens=url.searchParams.getAll('token'),types=url.searchParams.getAll('type');
    if(tokens.length!==1 || types.length!==1 || !/^[A-Za-z0-9_-]{1,1024}$/.test(tokens[0]))throw invalid();
    const linkType=types[0];
    if(!(type==='signup'?['signup','email'].includes(linkType):linkType==='recovery'))throw Error('这封验证邮件与当前操作不符，请使用对应的注册或找回密码邮件。');
    return {token_hash:tokens[0],type:linkType};
  }
  function records(state) {
    const result = Object.create(null),tasks=new Map(state.tasks.map(task=>[task.cardId,task]));
    for (const card of state.cards) result[card.id] = {id:card.id,kind:'entry',payload:{card:copy(card),task:copy(tasks.get(card.id)||null)},deleted:false};
    for (const event of state.calendar||[]) result[event.id] = {id:event.id,kind:'calendar',payload:copy(event),deleted:false};
    result.settings = {id:'settings',kind:'settings',payload:{font:state.settings.font},deleted:false};
    return result;
  }
  const body = r => r ? {id:r.id,kind:r.kind,payload:r.deleted?null:r.payload,deleted:!!r.deleted} : null;
  const same = (a,b) => equal(body(a),body(b));
  function makeReplica(state = empty()) { return {version:1,state:copy(state),base:{},desired:records(state),pending:{},conflicts:{},migration:null}; }
  function toState(replica) {
    const state=empty();
    for (const r of Object.values(replica.desired)) {
      if(r.deleted)continue;
      if(r.kind==='settings')state.settings=copy(r.payload);
      else if(r.kind==='calendar')(state.calendar??=[]).push(copy(r.payload));
      else {state.cards.push(copy(r.payload.card));if(r.payload.task)state.tasks.push(copy(r.payload.task));}
    }
    // Event colours stay a device preference for now (the sync RPC only accepts the font),
    // so carry them over from the local copy instead of dropping them on every merge.
    if(replica.state?.settings?.categoryColors)state.settings.categoryColors=copy(replica.state.settings.categoryColors);
    state.cards.sort((a,b)=>(a.createdAt||'').localeCompare(b.createdAt||'')||a.id.localeCompare(b.id));
    state.calendar?.sort((a,b)=>a.start.localeCompare(b.start)||a.id.localeCompare(b.id));
    // Rebase local undo onto unchanged entries; never undo another device's newer edits.
    const previous=replica.state,before=records(previous),after=records(state);
    if (Array.isArray(previous.recoveryHistory)) state.recoveryHistory=copy(previous.recoveryHistory.filter(entry=>!after[entry.card?.id] && Date.parse(entry.expiresAt)>Date.now()));
    if (previous.recoveryPlan) state.recoveryPlan=previous.recoveryPlan;
    const unchanged=id=>same(before[id],after[id]) && !Object.hasOwn(replica.conflicts,id);
    const deletion=previous.deletionUndo,entries=deletedEntries(deletion);
    if(entries.length && entries.every(entry=>typeof entry?.card?.id==='string' && unchanged(entry.card.id) && (!previous.recoveryHistory?.find(e=>e.card.id===entry.card.id)?.expiresAt || Date.parse(previous.recoveryHistory.find(e=>e.card.id===entry.card.id).expiresAt)>Date.now()) && !after[entry.card.id] && !state.tasks.some(task=>task.id===entry.task?.id)))state.deletionUndo=copy(deletion);
    const snapshots=new Map((Array.isArray(previous.timelineUndoCards)?previous.timelineUndoCards:[]).map(card=>[card.id,card]));
    const undo=(Array.isArray(previous.timelineUndo)?previous.timelineUndo:[]).filter(task=>{
      const current=before[task.cardId]?.payload,card=snapshots.get(task.cardId);
      return unchanged(task.cardId) && current?.task?.id===task.id &&
        (!equal(task,current.task) || card && (!equal(card.fields,current.card.fields) || card.processedContent!==current.card.processedContent));
    });
    if(undo.length){state.timelineUndo=copy(undo);state.timelineUndoCards=copy([...snapshots.values()].filter(card=>undo.some(task=>task.id===card.taskId && task.cardId===card.id)));}
    return state;
  }
  function schedule(r) {
    for (const [id,desired] of Object.entries(r.desired)) {
      if(!Object.hasOwn(r.pending,id) && !Object.hasOwn(r.conflicts,id) && !same(desired,r.base[id])) r.pending[id]={...copy(desired),expected:r.base[id]?.revision||0,operation:uuid()};
    }
  }
  // Each changed event carries when it was last edited (card.updatedAt; a deletion keeps `at` beside its
  // tombstone), so when two devices changed the same record the later edit wins without asking (see newer).
  // AI progress (aiStatus/aiNotes/aiError) is not the person's edit, so it keeps the card's edit time, as in revisionCardContent.
  const unstamped=r=>{const b=body(r);if(b?.payload?.card){const {updatedAt,aiStatus,aiNotes,aiError,...card}=b.payload.card;b.payload={...b.payload,card};}return b;};
  function edit(r,state,now=new Date().toISOString()) {
    state=copy(state);
    const before=records(state);
    for(const card of state.cards) {
      const old=r.desired[card.id],stamp=old && equal(unstamped(old),unstamped(before[card.id]))?old.payload?.card?.updatedAt:now;
      if(stamp)card.updatedAt=stamp;else delete card.updatedAt;
    }
    const next=records(state), rejectedCreations=new Set(Object.entries(r.pending).filter(([id,op])=>op.rejected && !r.base[id]).map(([id])=>id));
    for (const [id,old] of Object.entries(r.desired)) if(!next[id]) {
      // Only a definite rejection proves an unacknowledged creation never reached the server.
      if(!Object.hasOwn(r.base,id) && r.pending[id]?.rejected){delete r.pending[id];delete r.conflicts[id];}
      else next[id]={id,kind:old.kind,payload:null,deleted:true,...(!old.deleted?{at:now}:old.at?{at:old.at}:{})};
    }
    for(const entry of state.recoveryHistory || [])if(!next[entry.card.id] && !r.base[entry.card.id] && !rejectedCreations.has(entry.card.id)) {
      next[entry.card.id]={id:entry.card.id,kind:'entry',payload:null,deleted:true,at:entry.deletedAt};
    }
    r.state=state;r.desired=next;
    for(const [id,op] of Object.entries(r.pending))if(op.rejected && !same(op,next[id]))delete r.pending[id];
    for(const [id,conflict] of Object.entries(r.conflicts)) conflict.local=copy(next[id]);
    schedule(r);
  }
  function acknowledge(r,id,operation,result) {
    if(r.pending[id]?.operation !== operation)return;
    if(!result || (!result.ok && !result.conflict))throw Error('云端返回了无法识别的同步结果。');
    const remote=result.record;
    if(!result.ok && undoes(r.state.deletionUndo,id) && r.base[id]?.revision!==remote?.revision)r.state.deletionUndo=null;
    if(remote)r.base[id]=copy(remote);else delete r.base[id];
    delete r.pending[id];
    if(!result.ok && !same(r.desired[id],remote))r.conflicts[id]={id,local:copy(r.desired[id]),remote:copy(remote)};
    schedule(r);
  }
  function merge(r,incoming) {
    for(const remote of incoming) {
      const id=remote.id;
      if(Object.hasOwn(r.pending,id))continue;
      if(undoes(r.state.deletionUndo,id) && r.base[id]?.revision!==remote.revision)r.state.deletionUndo=null;
      if(Object.hasOwn(r.conflicts,id)) {r.conflicts[id].remote=copy(remote);r.base[id]=copy(remote);continue;}
      r.base[id]=copy(remote);r.desired[id]=body(copy(remote));
    }
    const incomingState=toState(r);
    if(!equal(records(r.state),records(incomingState)))r.state=incomingState;
    else for(const key of ['deletionUndo','timelineUndo','timelineUndoCards','recoveryHistory','recoveryPlan']) {
      if(Object.hasOwn(r.state,key) || Object.hasOwn(incomingState,key))r.state[key]=copy(incomingState[key]??null);
    }
  }
  // Whether this device's version of a record both devices changed is the later edit.
  // ponytail: device clocks decide, so a clock that runs fast wins; add a server clock if that ever matters.
  function newer(local,remote) {
    if(!remote)return true; // gone from the server: put it back
    if(remote.deleted)return !local?.deleted; // when the other device deleted it is unknown: keep the content
    if(local?.kind==='settings' || local?.kind==='calendar')return true; // no edit time (the font, the 苹果日历 copy): the device syncing now wins
    const at=r=>(r?.deleted?r.at:r?.payload?.card?.updatedAt)||'';
    if(local?.deleted && !at(remote))return false; // content with no edit time (an older app wrote it): keep it rather than delete it
    return at(local)>at(remote);
  }
  function resolve(r,id,choice) {
    const conflict=Object.hasOwn(r.conflicts,id)?r.conflicts[id]:null;
    if(!conflict || !['local','remote','both'].includes(choice))throw Error('请选择要保留的版本。');
    const local=copy(r.desired[id]),remote=copy(conflict.remote);
    if(choice==='both' && local?.kind==='settings')throw Error('字号设置只能选择一个版本。');
    if(choice==='both' && local?.kind==='calendar')throw Error('苹果日历事项只能选择一个版本。');
    if(choice==='remote' || choice==='both') {
      if(remote)r.desired[id]=body(remote);else delete r.desired[id];
    }
    if(choice==='both' && local && !local.deleted) {
      const newId='card-'+uuid(),value=copy(local);value.id=newId;value.payload.card.id=newId;
      if(value.payload.task) {value.payload.task.id='task-'+uuid();value.payload.task.cardId=newId;value.payload.card.taskId=value.payload.task.id;}
      delete value.payload.card.idempotencyKey;
      r.desired[newId]=value;
    }
    delete r.conflicts[id];schedule(r);r.state=toState(r);
  }
  const authMessages = {
    invalid_credentials:'邮箱或 ATA 密码不正确。若尚未注册，请先创建账号。',
    email_not_confirmed:'邮箱尚未验证，请先完成邮箱验证后再登录。',
    otp_expired:'验证码或验证链接无效或已过期，请重新获取并使用最新验证邮件。',
    over_email_send_rate_limit:'验证邮件发送过于频繁或已达到服务限额，请稍后重试；若持续失败，请联系开发者检查邮件服务。',
    email_address_not_authorized:'当前邮件服务限制了收件地址，无法向此邮箱发送验证码；请联系开发者配置发信服务。',
    email_address_invalid:'邮箱地址无效，请检查后重试。',
    signup_disabled:'当前服务尚未开放注册，请联系开发者。',
    email_provider_disabled:'当前服务尚未启用邮箱登录或注册，请联系开发者。',
    weak_password:'密码强度不足，请使用更长且不易猜测的密码。',
    same_password:'新密码不能与原密码相同，请重新设置。',
    over_request_rate_limit:'操作过于频繁，请稍后重试。'
  };
  function responseError(path,status,value,token) {
    const isAuth=path.startsWith('/auth/'),isSync=path.startsWith('/rest/'),isRefresh=path.includes('grant_type=refresh_token');
    const remoteCode=typeof value?.error_code==='string'?value.error_code:typeof value?.code==='string'?value.code:'';
    const remoteMessage=typeof value?.msg==='string'?value.msg:typeof value?.message==='string'?value.message:typeof value?.error_description==='string'?value.error_description:'';
    let code='',message='',authExpired=false;
    // Only fixed, known responses may affect the displayed text. Never retain remote messages or unknown codes.
    const apiKeyRejected=status===401 && ['Invalid API key','No API key found in request'].includes(remoteMessage);
    const mailRequest=/^\/auth\/v1\/(signup|resend|recover)(?:\?|$)/.test(path);
    const mailFailed=mailRequest && status>=500 && ['', 'unknown','unexpected_failure'].includes(remoteCode) && ['Error sending confirmation email','Error sending recovery email'].includes(remoteMessage);
    if(apiKeyRejected) {
      code='cloud_configuration';message='云端服务配置无效，请联系开发者检查项目地址和公开密钥。';
    } else if(mailFailed) {
      code='email_send_failed';message='服务端未能完成验证邮件发送，请稍后重试；若持续失败，请联系开发者检查邮件服务。';
    } else if(status>=500) {
      code='service_unavailable';message='云端服务暂时异常，请稍后重试；本机记录仍保留。';
    } else {
      let knownCode=remoteCode;
      // Older Auth responses use messages instead of structured codes; match complete known messages only.
      if(isAuth && ['', 'unknown'].includes(remoteCode)) {
        const legacyCodes={
          'Invalid login credentials':'invalid_credentials',
          'Email not confirmed':'email_not_confirmed',
          'Token has expired or is invalid':'otp_expired',
          'Email rate limit exceeded':'over_email_send_rate_limit',
          'email rate limit exceeded':'over_email_send_rate_limit'
        };
        knownCode=Object.prototype.hasOwnProperty.call(legacyCodes,remoteMessage)?legacyCodes[remoteMessage]:'';
      }
      if(isAuth && Object.prototype.hasOwnProperty.call(authMessages,knownCode)) {
        code=knownCode;message=authMessages[code];
      } else if((isRefresh && status===400) || ((token || isRefresh) && (status===401 || ['session_not_found','session_expired','refresh_token_not_found','refresh_token_already_used','bad_jwt'].includes(remoteCode)))) {
        code='session_expired';message='登录已过期，请重新登录；本机记录仍保留。';authExpired=true;
      } else if(status===401) {
        code='cloud_configuration';message='云端服务配置无效，请联系开发者检查项目地址和公开密钥。';
      } else if(status===429) {
        code='over_request_rate_limit';message=authMessages.over_request_rate_limit;
      } else if(isSync && SYNC_REJECT_STATUSES.includes(status)) {
        code='sync_record_rejected';message='有记录不符合云端格式或容量限制；请缩短内容或检查云端配置，其他记录会继续同步。';
      } else {
        code=isAuth?'auth_request_failed':'sync_request_failed';
        message=isAuth?'账号操作未完成，请稍后重试；若持续失败，请联系开发者。':'云端同步失败，请检查网络和云端配置后重试。';
      }
    }
    return Object.assign(Error(message),{status,code,authExpired});
  }
  class Client {
    constructor(settings,{fetch:fetcher=globalThis.fetch,session=null,onSession=async()=>{}}={}) {this.config=settings;this.fetch=(...args)=>fetcher(...args);this.session=session;this.onSession=onSession;this.refreshing=null;}
    async request(path,data,token,method='POST') {
      const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),15000);
      let failure;
      try {
        const headers={apikey:this.config.anonKey,'Content-Type':'application/json'};
        if(token)headers.Authorization='Bearer '+token;
        const response=await this.fetch(this.config.url+path,{method,headers,body:data===undefined?undefined:JSON.stringify(data),signal:abort.signal});
        const value=await response.json().catch(()=>({}));
        if(!response.ok) {failure=responseError(path,response.status,value,token);throw failure;}
        return value;
      } catch(error) {
        if(failure && error===failure)throw failure;
        const message=path.startsWith('/rest/')?'暂时无法连接云端，本机记录仍保留；联网后会自动重试。':'暂时无法连接云端，请检查网络后重试；本机记录仍保留。';
        throw Object.assign(Error(message),{code:'network_error',authExpired:false});
      }
      finally {clearTimeout(timer);}
    }
    async setSession(value) {
      if(!value?.access_token || !value?.refresh_token || !value?.user?.id)throw Error('登录未完成，请重试；若持续失败，请联系开发者。');
      const session={access_token:value.access_token,refresh_token:value.refresh_token,expires_at:value.expires_at||Math.floor(Date.now()/1000)+(value.expires_in||3600),user:{id:value.user.id,email:value.user.email,...(typeof value.user.user_metadata?.ai_schedule_consent==='string'?{user_metadata:{ai_schedule_consent:value.user.user_metadata.ai_schedule_consent}}:{})},recoveryPending:!!value.recoveryPending};
      await this.onSession(session);this.session=session;return session;
    }
    async token() {
      if(!this.session)throw Error('请先登录。');
      if(this.session.expires_at*1000 > Date.now()+60000)return this.session.access_token;
      if(!this.refreshing)this.refreshing=this.request('/auth/v1/token?grant_type=refresh_token',{refresh_token:this.session.refresh_token}).then(s=>this.setSession(s)).finally(()=>this.refreshing=null);
      return (await this.refreshing).access_token;
    }
    async rpc(name,args) {return this.request('/rest/v1/rpc/'+name,args,await this.token());}
  }
  function createController(options) {
    const {storage,authStore,adapter}=options;
    let settings,configurationError='';
    try {settings=config(options.config);} catch(e) {settings={configured:false,environment:'development'};configurationError=e.message;}
    const namespace='ata.auth.'+settings.environment+'.'+settings.projectRef;
    let replica=null,prefix=null,session=null,cacheRecovery=null,recoveryPending=false,generation=0,running=null,error=configurationError,status='local',timer=null,attempt=0,authBusy=false;
    const listeners=new Set();
    let client,releaseLock;
    async function lockAccount() {
      if(options.locks===undefined || releaseLock)return;
      if(!options.locks)throw Error('此浏览器无法安全协调多个页面，请使用新版浏览器或 Mac App。');
      await new Promise((resolve,reject)=>{
        const held=options.locks.request(namespace,{ifAvailable:true},lock=>{
          if(!lock){reject(Error('另一个页面正在使用账号日程，请先关闭该页面或退出账号，再重试登录。'));return;}
          return new Promise(unlock=>{releaseLock=()=>{releaseLock=null;unlock();return held;};resolve();});
        });
        held.catch(reject);
      });
    }
    const notify=()=>listeners.forEach(fn=>fn(getStatus()));
    const flush=async()=>{if(options.flush && !(await options.flush())){adapter.localFailure?.();throw Error('本机保存失败，请先重试保存或导出备份。');}};
    function persist(){if(replica)try{storage.setItem(prefix+'.replica',JSON.stringify(replica));}catch(e){adapter.localFailure?.();throw e;}}
    function legacy() {const raw=storage.getItem('ata.notebook.v1');if(!raw)return null;const s=JSON.parse(raw);if(!adapter.validate(s))throw Error('原本机日程无法读取，原文件已保留。');return s.cards.length?s:null;}
    function getStatus() {
      let migrationAvailable=false,migrationDeferred=false;
      try {const hasLegacy=!!session && !!legacy();migrationAvailable=hasLegacy && !replica?.migration;migrationDeferred=hasLegacy && !!replica?.migration?.skipped;} catch {}
      const conflicts=replica?Object.values(replica.conflicts).map(c=>({id:c.id,local:c.local?.payload||null,remote:c.remote?.payload||null,deleted:!!c.local?.deleted,remoteDeleted:!c.remote||c.remote.deleted,kind:c.local?.kind||c.remote?.kind})):[];
      // aiConsent: the version of 允许 AI 读取相关日程 this account agreed to (its Auth metadata), or null.
      return {configured:settings.configured,environment:settings.environment,user:session?.user||null,aiConsent:session?.user?.user_metadata?.ai_schedule_consent||null,cacheRecovery:cacheRecovery?{email:cacheRecovery.value.user.email}:null,recoveryPending,status:status==='expired'||status==='error'?status:conflicts.length?'conflict':status,pending:replica?Object.keys(replica.pending).length:0,conflicts,error,migrationAvailable,migrationDeferred};
    }
    // Both devices changed the same record: the later edit wins, nobody is asked (owner, 2026-10-21). Runs after
    // the pull, so a losing repeat rule's copies are already here for afterResolve to take away. A choice that
    // cannot make a valid notebook falls back to the other version; only a record neither fits stays a conflict.
    function settle(r) {
      for(const id of Object.keys(r.conflicts)) {
        // Read each conflict as it is now: an earlier one's afterResolve may have changed this record.
        if(!Object.hasOwn(r.conflicts,id))continue;
        const conflict=copy(r.conflicts[id]);
        const first=newer(conflict.local,conflict.remote)?'local':'remote';
        for(const choice of [first,first==='local'?'remote':'local']) {
          const next=copy(r);resolve(next,conflict.id,choice);
          if(adapter.afterResolve){const kept=copy(next.state),tidied=adapter.afterResolve(kept,conflict,choice);if(tidied!==kept)edit(next,tidied);}
          if(adapter.validate(next.state)){Object.assign(r,next);break;}
        }
      }
    }
    function plan(delay=1200) {clearTimeout(timer);if(options.autoSync!==false && session && !recoveryPending)timer=setTimeout(()=>sync(),delay);}
    function makeClient(capturedGeneration) {
      return new Client(settings,{fetch:options.fetch,session,onSession:async value=>{
        if(capturedGeneration!==generation)throw Error('账号已切换。');
        value.recoveryPending=recoveryPending;
        await authStore.set(namespace,value);
        if(capturedGeneration!==generation)throw Error('账号已切换。');
        session=value;notify();
      }});
    }
    async function activate(value) {
      const nextPrefix='ata.cloud.'+settings.environment+'.'+settings.projectRef+'.'+value.user.id;
      if(!/^[a-zA-Z0-9_-]{1,80}$/.test(value.user.id))throw Error('账号标识无效。');
      // Hold one browser writer for this project, including offline saves and cache recovery.
      await lockAccount();
      const saved=storage.getItem(nextPrefix+'.replica');
      cacheRecovery=null;
      let next;
      try {
        next=saved===null?makeReplica():JSON.parse(saved);
        if(next.version!==1 || !adapter.validate(next.state) || ![next.base,next.desired,next.pending,next.conflicts].every(x=>x && typeof x==='object' && !Array.isArray(x)))throw Error();
        adapter.sanitize?.(next.state);
        if(next.migration!==null) {
          const m=next.migration;
          if(!m || typeof m!=='object' || Array.isArray(m))throw Error();
          if(m.skipped===true) {if(Object.keys(m).length!==1)throw Error();}
          else {
            if(typeof m.done!=='boolean' || !m.mapping || typeof m.mapping!=='object' || Array.isArray(m.mapping) || Object.keys(m).some(k=>!['mapping','done'].includes(k)))throw Error();
            const ids=Object.values(m.mapping);
            if(new Set(ids).size!==ids.length)throw Error();
            for(const [source,target] of Object.entries(m.mapping)) {
              if(!/^[A-Za-z0-9_-]{1,160}$/.test(source) || ['settings','__proto__','constructor','prototype'].includes(source) || typeof target!=='string' || !/^import-[0-9a-f]{64}$/.test(target))throw Error();
            }
          }
        }
        if(saved!==null){
          for(const [id,row] of Object.entries(next.base)){if(id!==row.id)throw Error();validateRemote(row);}
          for(const [id,row] of Object.entries(next.desired)){if(id!==row.id)throw Error();validateRemote({...row,revision:1});}
          for(const [id,row] of Object.entries(next.pending)){
            if(Object.hasOwn(next.conflicts,id) || !Object.hasOwn(next.desired,id) || row.expected!==(next.base[id]?.revision||0) || id!==row.id || ('rejected' in row && typeof row.rejected!=='boolean') || (row.rejected && !same(row,next.desired[id])) || !Number.isSafeInteger(row.expected) || row.expected<0 || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(row.operation))throw Error();
            validateRemote({...row,revision:1});
          }
          for(const [id,conflict] of Object.entries(next.conflicts)) {
            if(!conflict || Array.isArray(conflict) || conflict.id!==id || !conflict.local || !same(conflict.local,next.desired[id]))throw Error();
            validateRemote({...conflict.local,revision:1});
            if(conflict.local.id!==id)throw Error();
            if(!equal(conflict.remote,Object.hasOwn(next.base,id)?next.base[id]:null))throw Error();
            if(conflict.remote!==null) {
              validateRemote(conflict.remote);
              if(conflict.remote.id!==id)throw Error();
            }
          }
          if(!equal(records(next.state),records(toState(next))))throw Error();
        }
      } catch {
        cacheRecovery={value:copy(value),prefix:nextPrefix,raw:saved};notify();
        throw Error('此账号的本机缓存无法读取，原文件已保留；请在账号界面备份并从云端恢复。');
      }
      // An empty account must pull settings first, rather than overwrite its cloud font with a default.
      if(saved===null){next.desired={};next.state=empty();}
      await authStore.set(namespace,value);
      generation++;session=value;recoveryPending=!!value.recoveryPending;replica=next;prefix=nextPrefix;client=makeClient(generation);error='';status=Object.keys(next.pending).length?'pending':'syncing';
      adapter.switchState(copy(next.state),prefix);notify();plan(0);
    }
    // Signed out or deleted: forget the session and open the guest notebook.
    async function leave() {
      await authStore.remove(namespace);
      generation++;clearTimeout(timer);
      session=null;cacheRecovery=null;recoveryPending=false;client=null;replica=null;prefix=null;status='local';error='';
      adapter.switchState(empty(),null);await releaseLock?.();notify();
    }
    async function authenticate(action) {
      if(!settings.configured)throw Error(configurationError||'请先配置云端服务。');
      if(authBusy)throw Error('账号操作正在进行，请稍候。');
      authBusy=true;
      try {await adapter.beforeSwitch();await flush();if(running)await running;return await action();} finally {authBusy=false;}
    }
    async function sync() {
      if(!session || recoveryPending)return;
      if(running)return running;
      if(authBusy || adapter.canSync && !adapter.canSync()){plan();return;}
      const g=generation,r=replica,c=client;
      running=(async()=>{
        status='syncing';error='';notify();
        try {
          schedule(r);persist();await flush();
          let pushError=null;
          for(const [id,operation] of Object.entries(r.pending)) {
            if(g!==generation || authBusy)return;
            if(operation.rejected){pushError=responseError('/rest/',422,{},true);continue;}
            let result;
            try {result=await c.rpc('ata_sync_push',{p_id:id,p_kind:operation.kind,p_payload:operation.payload,p_deleted:operation.deleted,p_expected_revision:operation.expected,p_operation_id:operation.operation});}
            catch(e){
              if(g!==generation)return;
              if(SYNC_REJECT_STATUSES.includes(e.status) && !e.authExpired){
                operation.rejected=true;pushError=e;
                if(!same(operation,r.desired[id]))edit(r,r.state);
                persist();continue;
              }
              throw e;
            }
            if(g!==generation)return;
            // Validate data before accepting it into the local account.
            if(result.record)validateRemote(result.record);
            acknowledge(r,id,operation.operation,result);persist();await flush();
          }
          if(authBusy)return;
          if ((r.state.recoveryHistory || []).some(e=>r.base[e.card.id]?.deleted && e.serverRevision!==r.base[e.card.id].revision)) { await uploadRecovery(r,g); persist(); }
          const result=await c.rpc('ata_sync_pull',{});
          if(g!==generation)return;
          if(!Array.isArray(result.records))throw Error('云端数据格式无效，本机记录已保留。');
          result.records.forEach(validateRemote);
          // Finish active editor input before rebasing; defer remote changes while editing/dragging.
          if(adapter.canSync && !adapter.canSync()){status='pending';return;}
          const previous=copy(r);merge(r,result.records);settle(r);
          if(!adapter.validate(r.state)){Object.assign(r,previous);throw Error('云端数据关联无效，本机记录已保留。');}
          adapter.applyState(copy(r.state));persist();await flush();
          if(pushError)throw pushError;
          status=Object.keys(r.pending).length?'pending':'synced';attempt=0;
        } catch(e) {if(g===generation){error=e.message;status=e.authExpired?'expired':'error';attempt++;}}
        finally {if(g===generation){notify();plan(status==='synced'?15000:Math.min(60000,1500*2**Math.min(attempt,5)));}}
      })().finally(()=>{running=null;});
      return running;
    }
    function validateRemote(r) {
      if(!r || typeof r.id!=='string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(r.id) || ['__proto__','constructor','prototype'].includes(r.id) || !Number.isSafeInteger(r.revision) || r.revision<1 || !['entry','settings','calendar'].includes(r.kind) || typeof r.deleted!=='boolean')throw Error('云端记录格式无效。');
      if((r.kind==='settings')!==(r.id==='settings'))throw Error('云端记录类型无效。');
      if(r.deleted){if(r.payload!==null)throw Error('云端删除记录格式无效。');return;}
      if(r.kind==='settings'){if(r.id!=='settings' || !['standard','large','xlarge'].includes(r.payload?.font))throw Error('云端设置无效。');}
      else if(r.kind==='calendar'){const state=empty();state.calendar=[r.payload];if(r.payload?.id!==r.id || !adapter.validate(state))throw Error('云端苹果日历事项格式无效。');}
      else {const state=empty();state.cards=[r.payload?.card];state.tasks=r.payload?.task?[r.payload.task]:[];if(r.payload?.card?.id!==r.id || (r.payload.card.createdAt!==undefined && typeof r.payload.card.createdAt!=='string') || !adapter.validate(state))throw Error('云端卡片格式无效。');}
    }
    async function uploadRecovery(r, g) {
      for (const entry of r.state.recoveryHistory || []) {
        const remote=r.base[entry.card.id];
        if (!remote?.deleted || entry.serverRevision===remote.revision || Date.parse(entry.expiresAt)<=Date.now())continue;
        const res=await client.rpc('ata_recovery_upload',{p_id:entry.card.id,p_payload:{card:entry.card,task:entry.task},p_deleted_at:entry.deletedAt,p_revision:remote.revision});
        if(g!==generation)throw Error('账号已切换。');
        if(res?.ok)entry.serverRevision=remote.revision;
      }
    }
    async function readRecovery() {
      if(!session || !replica || recoveryPending || authBusy)throw Error('请先登录后读取删除历史。');
      const g=generation,r=replica;
      await sync();
      if(g!==generation || r!==replica)throw Error('账号已切换。');
      // Old clients retained just one undo without a deletion timestamp. Import
      // that surviving original once; its recovery window starts at migration.
      for(const entry of deletedEntries(r.state.deletionUndo))if(!entry.expiresAt && !(r.state.recoveryHistory || []).some(e=>e.card.id===entry.card.id)) {
        const at=new Date();
        (r.state.recoveryHistory ||= []).push({...copy(entry),deletedAt:at.toISOString(),expiresAt:new Date(at.getTime()+30*86400000).toISOString()});
      }
      await uploadRecovery(r,g);
      const result=await client.rpc('ata_recovery_read',{});
      if(g!==generation || r!==replica)throw Error('账号已切换。');
      if(!['free','pro'].includes(result?.plan) || !Array.isArray(result.entries) || JSON.stringify(result).length>2000000)throw Error('删除历史格式无效。');
      const remote=result.entries.map((e,i)=>({...e,cardIndex:i,taskIndex:e.task?i:-1,serverRevision:e.revision}));
      const pending=(r.state.recoveryHistory || []).filter(e=>r.pending[e.card.id]?.deleted || !r.base[e.card.id]);
      const map=new Map(remote.map(e=>[e.card?.id,e]));
      for(const e of pending)if(!map.has(e.card?.id))map.set(e.card?.id,e);
      const undo=deletedEntries(r.state.deletionUndo).filter(e=>map.has(e.card.id));
      const next={...r.state,recoveryHistory:[...map.values()],recoveryPlan:result.plan,deletionUndo:undo.length?{entries:undo}:null};
      if(!adapter.validate(next))throw Error('删除历史关联无效，保留本机原记录。');
      r.state=next;persist();await flush();
      if(g!==generation || r!==replica)throw Error('账号已切换。');
      adapter.applyState(copy(r.state));
      return copy(r.state);
    }
    async function restoreRecovery(ids, revisions) {
      if(!session || !replica || authBusy)throw Error('请联网并登录后确认恢复。');
      const g=generation,r=replica;
      if(running)await running;
      if(g!==generation || r!==replica)throw Error('账号已切换。');
      const result=await client.rpc('ata_recovery_restore',{p_ids:ids,p_revisions:revisions});
      if(g!==generation || r!==replica)throw Error('账号已切换。');
      if(!result?.ok || !Array.isArray(result.records) || result.records.length!==ids.length)throw Error('恢复结果无效，请重新读取原记录。');
      result.records.forEach(validateRemote);
      const undo=deletedEntries(r.state.deletionUndo).filter(e=>!ids.includes(e.card.id));
      r.state.deletionUndo=undo.length?{entries:undo}:null;
      merge(r,result.records);settle(r);
      if(!adapter.validate(r.state))throw Error('恢复关联无效，请重新同步。');
      persist();await flush();
      if(g!==generation || r!==replica)throw Error('账号已切换。');
      adapter.applyState(copy(r.state));notify();
      return {changed:true,saved:true};
    }
    async function purgeRecovery(ids, revisions) {
      if(!session || !replica || authBusy)throw Error('请先登录后清理删除历史。');
      const g=generation,r=replica;
      await client.rpc('ata_recovery_purge',{p_ids:ids,p_revisions:revisions});
      if(g!==generation)throw Error('账号已切换。');
      replica.state.recoveryHistory=(replica.state.recoveryHistory || []).filter(e=>!ids.includes(e.card.id));
      const kept=deletedEntries(replica.state.deletionUndo).filter(e=>!ids.includes(e.card.id));
      replica.state.deletionUndo=kept.length?{entries:kept}:null;
      persist();await flush();
      if(g!==generation || r!==replica)throw Error('账号已切换。');
      adapter.applyState(copy(r.state));
      return {ok:true};
    }
    const api={
      async organizeCapture(payload) {
        if (!settings.configured || !session || recoveryPending || authBusy || cacheRecovery) throw Error('请先登录 ATA，再使用 AI 整理；原文仍保留在卡包。');
        const g = generation, c = client;
        const token = await c.token();
        if (g !== generation || authBusy) throw Error('账号已切换，请在原账号重试。');
        const abort = new AbortController(), timeout = setTimeout(() => abort.abort(), 35000);
        try {
          const response = await c.fetch(settings.url + '/functions/v1/organize-capture', {
            method:'POST', headers:{'Content-Type':'application/json', apikey:settings.anonKey, Authorization:'Bearer ' + token},
            body:JSON.stringify(payload), signal:abort.signal
          });
          if (g !== generation || authBusy) throw Error('账号已切换，请在原账号重试。');
          if (!response.ok) {
            const messages = {401:'登录已过期，请重新登录后重试。', 429:'今天的 AI 整理额度已用完或请求过于频繁，请稍后重试或手动核对。',
              404:'AI 服务尚未部署，可以先手动核对草稿。', 503:'AI 服务尚未配置或暂时不可用，可以先手动核对草稿。'};
            throw Error(messages[response.status] || 'AI 整理未完成，原文已保留，请重试或手动核对。');
          }
          const reader = response.body?.getReader();
          if(!reader)throw Error('AI 整理结果无效，原文已保留。');
          let text = '', size = 0;
          const decoder = new TextDecoder();
          try {
            while(true) {
              const {done,value}=await reader.read();if(done)break;
              size+=value.byteLength;
              if(size>64000){await reader.cancel();throw Error('AI 整理结果过长，原文已保留。');}
              text+=decoder.decode(value,{stream:true});
            }
            text+=decoder.decode();
          } finally {reader.releaseLock();}
          if (g !== generation || authBusy) throw Error('账号已切换，请在原账号重试。');
          if (text.length > 24000) throw Error('AI 整理结果过长，原文已保留。');
          return JSON.parse(text);
        } catch (error) {
          if (error.name === 'AbortError' || error instanceof TypeError || error instanceof SyntaxError) throw Error('暂时无法完成 AI 整理，原文已保留，请重试或手动核对。');
          throw error;
        } finally {clearTimeout(timeout);}
      },
      // Ordinary chat may silently use local rules; capture keeps status-specific errors so its card can explain the failure.
      async chatIntent(payload) {
        if (!settings.configured || !session || recoveryPending || authBusy || cacheRecovery) throw Object.assign(Error('请先登录 ATA，再重试 AI 整理。'), {status:401, code:'signed_out'});
        const g = generation, c = client;
        const token = await c.token();
        if (g !== generation || authBusy) throw Object.assign(Error('账号已切换，请在原账号重试 AI 整理。'), {status:409, code:'account_changed'});
        // The function may use its full 25-second provider budget; let its response arrive first.
        const abort = new AbortController(), timeout = setTimeout(() => abort.abort(), 35000);
        try {
          const response = await c.fetch(settings.url + '/functions/v1/chat-intent', {
            method:'POST', headers:{'Content-Type':'application/json', apikey:settings.anonKey, Authorization:'Bearer ' + token},
            body:JSON.stringify(payload), signal:abort.signal
          });
          if (g !== generation || authBusy) throw Object.assign(Error('账号已切换，请在原账号重试 AI 整理。'), {status:409, code:'account_changed'});
          if (!response.ok) {
            const messages = {
              401:'登录状态无效或已过期，请重新登录后重试 AI 整理。',
              404:'AI 整理服务尚未部署，请联系开发者检查 Supabase Function。',
              429:'AI 整理额度已用完或请求过于频繁，请稍后重试。',
              503:'AI 整理服务未启用、未配置或暂时不可用，请联系开发者检查服务配置。',
              502:'AI 服务未能返回可用结果，原文已保留，请重试或手动核对。',
              504:'AI 整理服务等待超时，原文已保留；可重试或手动核对。'
            };
            // Keep the function's own tag and what the refused answer tried to do; chat copy is chosen from them.
            // A refused chat form also brings the model's two attempts, for the device's own bad-case record (never shown).
            let detail = {};
            try { const body = await response.text(); if (body.length <= 24000) detail = JSON.parse(body); } catch { /* no tag */ }
            const tag = value => typeof value === 'string' && /^[a-z_]{1,40}$/.test(value) ? value : null;
            throw Object.assign(Error(messages[response.status] || 'AI 整理服务暂时不可用，原文已保留，请稍后重试。'),
              {status:response.status, code:tag(detail.error) || 'chat_unavailable', ...(tag(detail.intent) ? {intent:detail.intent} : {}),
                ...(Array.isArray(detail.attempts) ? {attempts:detail.attempts.slice(0, 2)} : {})});
          }
          const text = await response.text();
          if (text.length > 24000) throw Object.assign(Error('AI 服务返回内容过长，原文已保留，请重试或手动核对。'), {status:502,code:'chat_too_long'});
          return JSON.parse(text);
        } catch (error) {
          if (error.status) throw error;
          if (abort.signal.aborted) throw Object.assign(Error('等待 AI 整理超时，原文已保留；可重试或手动核对。'), {status:408, code:'timeout'});
          if (error instanceof SyntaxError) throw Object.assign(Error('AI 服务返回的数据格式无效，原文已保留，请重试或手动核对。'), {status:502, code:'invalid_result'});
          throw Object.assign(Error('无法连接 AI 整理服务，请检查网络后重试；原文已保留。'), {status:0, code:'chat_unreachable'});
        } finally {clearTimeout(timeout);}
      },
      readRecovery,restoreRecovery,purgeRecovery,getStatus,subscribe(fn){listeners.add(fn);fn(getStatus());return()=>listeners.delete(fn);},prepareUI:()=>adapter.beforeSwitch(),
      async start(){
        if(!settings.configured){notify();return;}
        try {const saved=await authStore.get(namespace);if(saved)await activate(saved);} catch(e){error=e.message;status='error';notify();}
        if(options.autoSync!==false && typeof window!=='undefined') {window.addEventListener('online',()=>plan(0));window.addEventListener('focus',()=>plan(0));}
      },
      cancelCacheRecovery(){cacheRecovery=null;if(!session)releaseLock?.();notify();},
      recoverCache(){return authenticate(async()=>{
        if(!cacheRecovery)throw Error('没有需要恢复的账号缓存。');
        const failed=cacheRecovery,key=failed.prefix+'.replica',backupKey=failed.prefix+'.quarantine';
        if(storage.getItem(key)!==failed.raw)throw Error('缓存已经变化，请重新登录后检查。');
        const backups=JSON.parse(storage.getItem(backupKey)||'[]');
        if(!Array.isArray(backups) || !backups.every(x=>typeof x==='string'))throw Error('恢复备份无法读取，请保留文件。');
        if(!backups.includes(failed.raw))backups.push(failed.raw);
        storage.setItem(backupKey,JSON.stringify(backups));await flush();
        storage.removeItem(key);await flush();
        await activate(failed.value);
      });},
      saveState(state){if(!replica)return;if(!adapter.validate(state))throw Error('日程数据无效，尚未加入同步。');edit(replica,state);persist();status='pending';notify();plan();},
      signIn(email,password){return authenticate(async()=>{const c=new Client(settings,{fetch:options.fetch});const s=await c.request('/auth/v1/token?grant_type=password',{email,password});await activate(await c.setSession(s));});},
      // aiConsent: the version agreed to on the sign-up page (允许 AI 读取相关日程), kept on the new account; omitted when unticked.
      signUp(email,password,aiConsent=null){return authenticate(async()=>{if(password.length<8)throw Error('密码至少需要 8 位。');if(aiConsent!==null && !/^\d{4}-\d{2}-\d{2}$/.test(aiConsent))throw Error('同意版本无效。');const c=new Client(settings,{fetch:options.fetch});const s=await c.request('/auth/v1/signup',{email,password,...(aiConsent?{data:{ai_schedule_consent:aiConsent}}:{})});if(s.access_token)await activate(await c.setSession(s));if(s.access_token)return{signedIn:true};/* With email confirmation on, an address that already has an account gets a 200 with no mail and an empty identities list. */if(Array.isArray(s.identities)&&s.identities.length===0)return{alreadyRegistered:true};return{verificationRequired:true};});},
      verify(email,input,type){return authenticate(async()=>{
        const request=verificationRequest(settings,email,input,type),c=new Client(settings,{fetch:options.fetch});
        const result=await c.request('/auth/v1/verify',request);
        const expected=typeof email==='string'?email.trim().toLowerCase():'';
        if(!expected || typeof result?.user?.email!=='string' || result.user.email.trim().toLowerCase()!==expected)throw Error('验证结果与填写的邮箱不一致，请填写这封验证邮件的收件邮箱后重试。');
        const verified=await c.setSession(result);verified.recoveryPending=type==='recovery';await activate(verified);
      });},
      resendSignup(email){return authenticate(()=>new Client(settings,{fetch:options.fetch}).request('/auth/v1/resend',{type:'signup',email}));},
      recover(email){return authenticate(()=>new Client(settings,{fetch:options.fetch}).request('/auth/v1/recover',{email}));},
      updatePassword(password){return authenticate(async()=>{if(password.length<8)throw Error('密码至少需要 8 位。');if(!client)throw Error('请先验证找回密码的验证码。');await client.request('/auth/v1/user',{password},await client.token(),'PUT');recoveryPending=false;if(session){session.recoveryPending=false;await authStore.set(namespace,session);}status='pending';notify();plan(0);});},
      // 设置 › 隐私与协议 › AI 理解: the agreed version, or null to withdraw. It lives on the account, so every device follows it.
      async setAiConsent(version){
        if(version!==null && !/^\d{4}-\d{2}-\d{2}$/.test(version))throw Error('同意版本无效。');
        if(!session || !client)throw Error('请先登录。');
        const c=client,g=generation,user=await c.request('/auth/v1/user',{data:{ai_schedule_consent:version}},await c.token(),'PUT');
        if(g!==generation || !session)return;
        session.user={...session.user,user_metadata:{...(session.user.user_metadata||{}),ai_schedule_consent:user?.user_metadata?.ai_schedule_consent??version}};
        await authStore.set(namespace,session);notify();
      },
      signOut(){return authenticate(async()=>{
        // Stop accepting old responses, then wait for a refresh to finish before removing its secret.
        const old=client;
        await leave();
        if(old?.session?.access_token)old.request('/auth/v1/logout?scope=local',undefined,old.session.access_token).catch(()=>{});
      });},
      // 删除账号 (supabase/functions/delete-account): the server removes the account and its synced notebook; then
      // this device forgets the session and the account's own copies, and opens the guest notebook as after signing out.
      deleteAccount(){return authenticate(async()=>{
        if(!session || !client)throw Error('请先登录。');
        const c=client,gone=prefix,token=await c.token();
        const response=await c.fetch(settings.url+'/functions/v1/delete-account',{method:'POST',
          headers:{'Content-Type':'application/json',apikey:settings.anonKey,Authorization:'Bearer '+token},body:JSON.stringify({confirm:'delete'})});
        if(!response.ok)throw Error(response.status===404?'删除账号服务尚未部署，账号没有删除。':'账号没有删除，请检查网络后重试。');
        for(const key of ['.replica','.quarantine','.backup','.draft'])storage.removeItem(gone+key);
        await flush();await leave();
      });},
      sync,
      migrateLegacy(){return authenticate(async()=>{
        if(!session)throw Error('请先登录。');await adapter.beforeSwitch();
        const source=legacy();if(!source || replica.migration?.done)return;
        const migration=replica.migration?.mapping?copy(replica.migration):{mapping:{},done:false};
        const tasksByCard=new Map(source.tasks.map(task=>[task.cardId,task]));
        for(const card of source.cards)if(!Object.hasOwn(migration.mapping,card.id)){
          const digest=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode('ata-legacy-v1:'+session.user.id+':'+canonical({card,task:tasksByCard.get(card.id)||null})));
          migration.mapping[card.id]='import-'+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
        }
        const state=copy(replica.state),mapping=migration.mapping,cardIds=new Set(state.cards.map(card=>card.id));
        // Imported tasks get new ids, so a repeated copy is pointed at its event's new id.
        const newTaskIds=new Map(source.tasks.map(task=>[task.id,'task-'+mapping[task.cardId]]));
        for(const card of source.cards) {
          const id=mapping[card.id];if(cardIds.has(id) || Object.hasOwn(replica.base,id) || Object.hasOwn(replica.desired,id))continue;
          const next=copy(card),task=copy(tasksByCard.get(card.id)||null);next.id=id;delete next.idempotencyKey;
          if(task){task.id='task-'+id;task.cardId=id;next.taskId=task.id;if(newTaskIds.has(task.repeatOf))task.repeatOf=newTaskIds.get(task.repeatOf);state.tasks.push(task);}state.cards.push(next);cardIds.add(id);
        }
        if(!adapter.validate(state))throw Error('合并后的日程超出容量限制或数据无效，原记录与账号数据均未更改。');
        // Backup is durable before any imported entry is queued. Original legacy key is untouched.
        if(!storage.getItem(prefix+'.backup'))storage.setItem(prefix+'.backup',JSON.stringify(source));
        await flush();
        replica.migration=migration;edit(replica,state);replica.migration.done=true;adapter.applyState(copy(replica.state));persist();await flush();status='pending';notify();plan(0);
      });},
      skipMigration(){if(replica){replica.migration={skipped:true};persist();notify();}},
      legacyCount(){try{return legacy()?.cards.length||0;}catch{return 0;}},
      // 不需要: the guest notebook is set aside, not destroyed. A copy goes into this account's
      // local quarantine list before the shared guest key is removed; restoreLegacy is the 撤销.
      discardLegacy(){return authenticate(async()=>{
        if(!session || !prefix)throw Error('请先登录。');
        const raw=storage.getItem('ata.notebook.v1');if(!raw)return null;
        const key=prefix+'.quarantine',kept=JSON.parse(storage.getItem(key)||'[]');
        if(!Array.isArray(kept) || !kept.every(x=>typeof x==='string'))throw Error('本机备份无法读取，旧记录没有删除。');
        if(!kept.includes(raw))kept.push(raw);
        storage.setItem(key,JSON.stringify(kept));await flush();
        storage.removeItem('ata.notebook.v1');await flush();notify();
        return raw;
      });},
      restoreLegacy(raw){return authenticate(async()=>{
        if(typeof raw!=='string' || !raw)throw Error('没有可以撤销的旧记录。');
        // A guest notebook written since the delete is newer: an old undo never overwrites it.
        if(storage.getItem('ata.notebook.v1')!==null)throw Error('这台 Mac 上已有新的未登录记录，没有覆盖。');
        let parsed;try{parsed=JSON.parse(raw);}catch{parsed=null;}
        if(!parsed || !adapter.validate(parsed))throw Error('旧记录无法读取，没有恢复。');
        storage.setItem('ata.notebook.v1',raw);await flush();notify();
      });},
      resolveConflict(id,choice){return authenticate(async()=>{
        if(!replica)return;
        const next=copy(replica),conflict=copy(next.conflicts[id]);resolve(next,id,choice);
        // The notebook may tidy what the kept version makes stale (copies a rejected repeat rule wrote).
        if(conflict && adapter.afterResolve){const kept=copy(next.state),tidied=adapter.afterResolve(kept,conflict,choice);if(tidied!==kept)edit(next,tidied);}
        if(!adapter.validate(next.state))throw Error('保留后的日程超出容量限制或数据无效，请选择一个版本；原冲突与记录均已保留。');
        replica=next;adapter.applyState(copy(replica.state));persist();await flush();status='pending';notify();plan(0);
      });},
      stop(){clearTimeout(timer);generation++;}
    };
    return api;
  }
  return {config,Client,createController,makeReplica,records,edit,schedule,acknowledge,merge,resolve,newer,toState};
});
