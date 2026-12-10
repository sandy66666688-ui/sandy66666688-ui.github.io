(() => {
'use strict';
const header=document.querySelector('.site-header');
const measureHeader=()=>document.body.style.setProperty('--portfolio-header-height',header.getBoundingClientRect().height+'px');
const sizeSlides=()=>document.querySelectorAll('.figma-slide').forEach(box=>{const scene=box.querySelector('.figma-slide-scene');scene.style.transform=`scale(${box.clientWidth/932})`});
const resize=()=>{measureHeader();sizeSlides()};
if('ResizeObserver' in window){const ro=new ResizeObserver(resize);ro.observe(header);ro.observe(document.querySelector('.layout-main'))}else window.addEventListener('resize',resize);
resize();window.addEventListener('load',resize,{once:true});
const links=[...document.querySelectorAll('.layout-nav div a')];
const navObserver=new IntersectionObserver(entries=>{const entry=entries.filter(e=>e.isIntersecting).sort((a,b)=>a.boundingClientRect.top-b.boundingClientRect.top)[0];if(entry)links.forEach(a=>{if(a.hash==='#'+entry.target.id)a.setAttribute('aria-current','location');else a.removeAttribute('aria-current')})},{rootMargin:'-150px 0px -60% 0px'});
links.forEach(a=>{const target=document.querySelector(a.hash);if(target)navObserver.observe(target)});
const legacyAnchors={definition:'responsibility',users:'market',positioning:'market',background:'research',method:'ai-workflow',interaction:'user-flow',experience:'user-flow',system:'architecture',delivery:'ecosystem',connection:'interface',identity:'brand-touchpoints',extension:'ecosystem','logo-process':'brand-touchpoints','brand-architecture':'brand'};
function followLegacyAnchor(){const id=legacyAnchors[location.hash.slice(1)];if(id)document.getElementById(id)?.scrollIntoView({block:'start',behavior:'instant'})}
followLegacyAnchor();window.addEventListener('hashchange',followLegacyAnchor);

const viewer=document.getElementById('case-viewer'),canvas=viewer.querySelector('.case-viewer-canvas'),title=viewer.querySelector('.case-viewer-title'),zoom=viewer.querySelector('[data-viewer-zoom]');
viewer.querySelector('[data-viewer-original]').hidden=true;
let opener,detail,fitScale=1,native=true;
function fitDetail(){const scene=detail.querySelector('.figma-slide-scene');const sourceHeight=Number(scene.dataset.height);fitScale=(canvas.clientWidth-24)/932;const scale=native?Math.max(1,fitScale):fitScale;detail.style.width=932*scale+'px';detail.style.height=sourceHeight*scale+'px';scene.style.transform=`scale(${scale})`;zoom.textContent=native?'适应窗口':'放大阅读';zoom.setAttribute('aria-pressed',String(native))}
document.querySelectorAll('.slide-read').forEach(button=>button.addEventListener('click',()=>{opener=button;const section=button.closest('section');title.textContent=section.getAttribute('aria-label')+' · 可滚动查看细节';canvas.replaceChildren();detail=document.createElement('div');detail.className='section-detail';detail.append(section.querySelector('.figma-slide-scene').cloneNode(true));canvas.append(detail);canvas.classList.add('detail-mode');native=true;viewer.showModal();document.body.classList.add('case-viewer-open');fitDetail();canvas.scrollTop=0;canvas.scrollLeft=0}));
zoom.addEventListener('click',()=>{native=!native;fitDetail()});viewer.querySelector('[data-viewer-close]').addEventListener('click',()=>viewer.close());viewer.addEventListener('click',e=>{if(e.target===viewer)viewer.close()});viewer.addEventListener('close',()=>{document.body.classList.remove('case-viewer-open');opener?.focus({preventScroll:true})});
window.addEventListener('resize',()=>{if(viewer.open)fitDetail()});
})();
