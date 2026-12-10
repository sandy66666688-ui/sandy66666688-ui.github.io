/* Web translation of PicTalkoo's SwiftUI interaction patterns. All operations are local demos. */
(() => {
'use strict';
const N='assets/pictalkoo-native/';
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const svg=(paths)=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">${paths}</svg>`;
const arrow=svg('<path d="m9 5 7 7-7 7"/>');
const back=svg('<path d="m14 5-7 7 7 7"/>');
const icon={style:svg('<rect x="4" y="4" width="16" height="16" rx="4"/><path d="m7 15 4-5 3 3 3-5"/>'),history:svg('<path d="M3 11a9 9 0 1 1 3 8M3 4v7h7m2-5v7l4 2"/>'),home:svg('<path d="m3 10 9-7 9 7v11H3Zm6 11v-8h6v8"/>'),settings:svg('<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="9" cy="18" r="2" fill="currentColor"/>')};
const styles=[['简笔画','Simple Line','StyleSimpleLine.png'],['动漫','Comic','StyleComic.png'],['卡通','Cartoon','StyleCartoon.png'],['线条画','Line Art','StyleLineArt.png']];
const works=[['小猫的奇妙旅行','CardCat.png'],['一只会唱歌的小鸟','CardBird.png'],['森林里的小伙伴','CardMonkey.png'],['恐龙的一天','CardDino.png']];
const img=(file,alt,cls='')=>`<img src="${N+file}" alt="${alt}" class="${cls}">`;
const nav=(title)=>`<div class="app-nav"><button data-route="home" aria-label="返回创作首页">${back}</button><h3>${title}</h3><span></span></div>`;
const footer=()=>`<div class="app-tabs"><button data-route="home">${icon.home}<span>创作</span></button><button data-route="settings">${icon.settings}<span>设备设置</span></button></div>`;
function schedule(phone, callback, ms){ const generation=phone._generation; setTimeout(()=>{if(phone._generation===generation)callback();},ms); }
function render(phone,route){
 phone._generation=(phone._generation||0)+1;
 const state=phone._state||(phone._state={style:0,work:0,connected:false,volume:65,brightness:80,density:50});
 clearInterval(phone._timer);phone._timer=null;
 phone.dataset.phone=route;
 const screen=phone.querySelector('.phone-content');
 let html='';
 if(route==='home')html=`<div class="app-home"><div class="app-header"><div><h3>你好，探索家</h3><button class="device-link" data-route="connect"><i class="${state.connected?'online':''}"></i>${state.connected?'设备在线':'添加你的打印机'} ${arrow}</button></div>${img('Avatar.png','用户头像','app-avatar')}</div>${img('BrandHeader.png','欢迎来到 PicTalkoo 创作世界','app-brand')}<div class="app-actions"><button data-route="style">${icon.style}<span>图片风格<small>让想象换个样子</small></span>${arrow}</button><button data-route="history">${icon.history}<span>创作历史<small>收藏每一次灵感</small></span>${arrow}</button></div><h4>最近创作 <button data-route="history">查看全部</button></h4><div class="work-grid">${works.map((w,i)=>`<button data-work="${i}">${img(w[1],w[0])}<span>${w[0]}</span></button>`).join('')}</div></div>${footer()}`;
 if(route==='style')html=nav('图片风格')+`<div class="app-style-list">${styles.map((s,i)=>`<button data-style="${i}" aria-pressed="${state.style===i}">${img(s[2],s[0]+'原始风格预览')}<span>${s[0]}<small>${s[1]}</small></span><i class="radio-mark"></i></button>`).join('')}</div><p class="app-hint" role="status">已选「${styles[state.style][0]}」。返回首页可继续浏览作品示例。</p>`;
 if(route==='history')html=nav('创作历史')+`<div class="app-history">${works.map((w,i)=>`<button data-work="${i}">${img(w[1],w[0])}<span>${w[0]}<small>创作示例 · 点击查看</small></span>${arrow}</button>`).join('')}</div>`;
 if(route==='detail')html=nav('我的创作')+`<div class="app-detail">${img(works[state.work][1],works[state.work][0],'detail-work')}<h4>${works[state.work][0]}</h4><p>每一个小小的想法，都值得被留住。</p><dl><div><dt>演示画风选择</dt><dd>${styles[state.style][0]}</dd></div><div><dt>创作内容</dt><dd>作品集演示素材</dd></div></dl><button class="app-primary" data-action="print">打印这份想象</button><p class="app-feedback" role="status">演示打印，不连接真实硬件。</p></div>`;
 if(route==='connect')html=nav('添加打印机')+`<div class="app-connect"><h4>轻轻一触，<br>开启创作之旅。</h4><button class="egg-button" data-action="pair" aria-label="按下蛋形按钮开始连接演示"><svg class="egg-base" viewBox="0 0 200 232" aria-hidden="true"><defs><radialGradient id="egg-${phone._id}" cx="48%" cy="65%" r="75%"><stop stop-color="#ffc49f"/><stop offset="1" stop-color="#fff0dc"/></radialGradient></defs><path d="M200 132.34C200 190.3 154.82 232 96.66 232S0 190.3 0 132.34 61.96 0 120.1 0 200 74.4 200 132.34Z" fill="url(#egg-${phone._id})"/></svg><span class="egg-content">${img('AddDeviceFingerprintIcon.png','指纹触碰图标')}<span>添加打印机</span></span><span class="egg-ripple"></span></button><p class="pair-message" role="status">按住，再松开。</p><button class="text-button" data-route="wifi">体验 Wi-Fi 配网</button></div>`;
 if(route==='confirm')html=nav('更换 Wi-Fi')+`<div class="app-confirm"><h4>切换到其他网络？</h4><p>当前连接将中断，重新配网后可继续使用设备。</p><button class="app-primary" data-route="wifi">确认切换</button><button class="text-button" data-route="settings">取消，保留当前连接</button></div>`;
 if(route==='wifi')html=nav('Wi-Fi 设置')+`<div class="app-wifi">${img('WiFiConnectingSmallBg.png','Wi-Fi 配网品牌插画','wifi-art')}<h4>连接到家的网络</h4><div class="wifi-toggle" role="group" aria-label="网络输入方式"><button data-network="current" aria-pressed="true">当前网络</button><button data-network="manual" aria-pressed="false">手动输入</button></div><label>网络名称<input class="network-name" value="PicTalkoo Demo" aria-label="演示网络名称"></label><p class="app-hint">使用演示网络即可体验，无需填写真实密码。</p><button class="app-primary" data-action="wifi">连接演示网络</button><p class="app-feedback" role="status"></p><button class="text-button" data-action="wifi-fail">查看失败后的引导</button></div>`;
 if(route==='settings')html=nav('设备设置')+`<div class="app-settings"><div class="device-summary">${img('WiFiConnectedBg.png','已连接的设备')}<div><h4>我的 PicTalkoo</h4><p>演示设备 · 连接就绪</p></div></div>${[['volume','音量',state.volume],['brightness','屏幕亮度',state.brightness],['density','打印浓度',state.density]].map(([id,label,value])=>`<label class="app-slider">${label}<output>${value}%</output><input data-setting="${id}" type="range" min="0" max="100" value="${value}" aria-label="调整${label}"></label>`).join('')}<button class="app-list-row" data-route="wifi">更换 Wi-Fi ${arrow}</button><button class="app-list-row" data-route="update">固件更新 ${arrow}</button><p class="app-hint">这些设置只作用于当前演示。</p></div>`;
 if(route==='update')html=nav('固件更新')+`<div class="app-update">${img('PrintSuccessIcon.png','更新提示图标','update-icon')}<h4>让创作，常用常新。</h4><p>下载与更新过程演示</p><div class="download-progress" role="progressbar" aria-label="更新下载进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span></span></div><div class="download-meta"><strong>0%</strong><span>0 / 32 MB</span></div><p class="download-time">预计约 5 秒 · 演示时长</p><p class="app-feedback" role="status">准备好了，随时开始。</p><button class="app-primary" data-action="download">开始更新演示</button><button class="text-button" data-action="reset-update">重新开始</button></div>`;
 screen.innerHTML=html;screen.scrollTop=0;
 const lab=phone.closest('.interaction-lab');
 if(lab){lab.querySelectorAll('[data-scene]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.scene===route));const captions={home:'点击屏幕中的「图片风格」试一试。',style:'点击任意画风，选择会保留到创作详情。',connect:'触碰蛋形按钮，体验按压、波纹与摇摆反馈。',settings:'拖动滑杆，实时调整演示设备参数。',update:'开始更新，体验进度、暂停与完成状态。',wifi:'在当前网络与手动输入之间切换。',history:'点开一张作品，体验从浏览到打印的路径。',detail:'点击打印，观察从准备到完成的反馈。'};lab.querySelector('.lab-caption').textContent=captions[route]||'';}
}
let nextId=0;
document.querySelectorAll('.live-phone').forEach(phone=>{
 phone._id=++nextId;render(phone,phone.dataset.phone);
 phone.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.route){render(phone,b.dataset.route==='wifi'&&phone.dataset.phone==='settings'?'confirm':b.dataset.route);return;}
  if(b.dataset.style!==undefined){phone._state.style=+b.dataset.style;render(phone,'style');phone.querySelector('[data-style="'+phone._state.style+'"]').focus({preventScroll:true});return;}
  if(b.dataset.work!==undefined){phone._state.work=+b.dataset.work;render(phone,'detail');return;}
  if(b.dataset.network){phone.querySelectorAll('[data-network]').forEach(x=>x.setAttribute('aria-pressed',x===b));const n=phone.querySelector('.network-name');n.readOnly=b.dataset.network==='current';n.value=b.dataset.network==='current'?'PicTalkoo Demo':'';n.placeholder='输入演示网络名称';return;}
  const action=b.dataset.action;
  if(action==='pair'){
   if(b.disabled)return;b.disabled=true;b.classList.add('touched');phone.querySelector('.pair-message').textContent='正在寻找你的创作伙伴…';
   schedule(phone,()=>{if(!phone.querySelector('.pair-message'))return;phone._state.connected=true;phone.querySelector('.pair-message').textContent='已找到 PicTalkoo，连接成功。';b.disabled=false;b.classList.remove('touched');},reduced.matches?200:1800);
  }
  if(action==='print'){b.disabled=true;b.textContent='正在打印…';phone.querySelector('.app-feedback').textContent='正在把屏幕里的想象送到纸上。';schedule(phone,()=>{if(!phone.querySelector('.app-feedback'))return;b.disabled=false;b.textContent='再打印一次';phone.querySelector('.app-feedback').textContent='演示打印完成，可以开始新的故事了。';},1200);}
  if(action==='wifi'){
   const name=phone.querySelector('.network-name').value.trim();const feedback=phone.querySelector('.app-feedback');
   if(!name){feedback.textContent='请先填写演示网络名称。';phone.querySelector('.network-name').focus();return;}
   b.disabled=true;feedback.textContent='正在建立连接…';schedule(phone,()=>{if(phone.dataset.phone!=='wifi')return;b.disabled=false;phone._state.connected=true;feedback.textContent='演示网络连接成功，可以继续创作。';},1000);
  }
  if(action==='wifi-fail')phone.querySelector('.app-feedback').textContent='未找到网络。请确认设备已开机、靠近路由器，并使用 2.4 GHz 网络，然后重试。';
  if(action==='download'){
   if(phone._timer){clearInterval(phone._timer);phone._timer=null;b.textContent='继续更新';phone.querySelector('.app-feedback').textContent='已暂停，可以随时继续。';return;}
   b.textContent='暂停更新';phone.querySelector('.app-feedback').textContent='下载中，请保持设备连接。';const bar=phone.querySelector('[role="progressbar"]');let p=+bar.getAttribute('aria-valuenow');
   if(p>=100)p=0;
   phone._timer=setInterval(()=>{p=Math.min(100,p+4);bar.setAttribute('aria-valuenow',p);bar.firstElementChild.style.width=p+'%';phone.querySelector('.download-meta strong').textContent=p+'%';phone.querySelector('.download-time').textContent=p<100?'预计剩余 '+Math.ceil((100-p)/4*.18)+' 秒':'演示更新已完成';phone.querySelector('.download-meta span').textContent=(32*p/100).toFixed(1)+' / 32 MB';phone.querySelector('.app-feedback').textContent=p<100?'下载中，请保持设备连接。':'更新完成，准备好迎接新的创作。';if(p===100){clearInterval(phone._timer);phone._timer=null;b.textContent='再次体验更新';}},180);
  }
  if(action==='reset-update')render(phone,'update');
 });
 phone.addEventListener('input',e=>{if(e.target.dataset.setting){phone._state[e.target.dataset.setting]=+e.target.value;e.target.closest('label').querySelector('output').textContent=e.target.value+'%';}});
});
document.querySelectorAll('[data-scene]').forEach(b=>b.addEventListener('click',()=>render(b.closest('.interaction-lab').querySelector('.live-phone'),b.dataset.scene)));
const painting=document.querySelector('.painting-slider');if(painting)painting.addEventListener('input',()=>painting.closest('.painting-theatre').style.setProperty('--reveal',painting.value+'%'));
const stops=[['石海的起点','从海岸的地貌开始，让地方故事与眼前的风景相遇。','308-2756-c621b.png'],['宗祠里的记忆','从屋脊、门楣与院落，读出地方建筑背后的生活。','308-2756-37786.png'],['凤凰山的线索','沿着巨石与岩缝，继续探索凤凰山的地方传说。','72c3c.png']];
document.querySelectorAll('[data-stop]').forEach(b=>b.addEventListener('click',()=>{const root=b.closest('.coast-theatre'),d=stops[+b.dataset.stop];root.querySelectorAll('[data-stop]').forEach(x=>x.setAttribute('aria-pressed',x===b));root.querySelector('.coast-story h3').textContent=d[0];root.querySelector('.coast-story p').textContent=d[1];root.querySelector('.coast-ground').src='assets/originals/'+d[2];root.querySelector('.coast-ground').alt=d[0]+'原始素材';}));
let choices=0;const weights=[0,0,0,0];
const glasses=[...document.querySelectorAll('[data-glasses]')];
glasses.forEach(b=>b.addEventListener('click',()=>{
 choices++;const chosen=+b.dataset.glasses;weights[chosen]+=3;weights[(chosen+1)%4]+=1;
 glasses.forEach(x=>{x.setAttribute('aria-pressed',x===b);x.style.order=String(4-weights[+x.dataset.glasses]);});
 document.querySelector('.recommendation').textContent=`你选择了「${b.innerText}」。候选已按这次偏好重新排序；选择越集中，排序越靠前。已选择 ${choices} 次。`;
}));
document.querySelector('.reset-choice')?.addEventListener('click',()=>{choices=0;weights.fill(0);glasses.forEach((x,i)=>{x.setAttribute('aria-pressed','false');x.style.order='0';});document.querySelector('.recommendation').textContent='偏好已清空，候选恢复初始顺序。';});
const notes=['繁荣昌盛 · 喜庆与生长','平步青云 · 轻盈与向上','桃花夭夭 · 相遇与美好','马上有钱 · 好运与收获'];document.querySelectorAll('[data-horse]').forEach(b=>b.addEventListener('click',()=>{document.querySelectorAll('[data-horse]').forEach(x=>x.setAttribute('aria-pressed',x===b));document.querySelector('.horse-note').textContent=notes[+b.dataset.horse];}));
const drawing=document.querySelector('.drawing-control input');if(drawing)drawing.addEventListener('input',()=>document.querySelector('.drawing-window img').style.transform=`scale(${drawing.value})`);
document.querySelector('.drawing-window')?.addEventListener('pointermove',e=>{const r=e.currentTarget.getBoundingClientRect();e.currentTarget.querySelector('img').style.transformOrigin=`${(e.clientX-r.left)/r.width*100}% ${(e.clientY-r.top)/r.height*100}%`;});
})();
