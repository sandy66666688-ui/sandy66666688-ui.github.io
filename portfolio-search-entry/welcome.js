(() => {
  'use strict';
  const form = document.querySelector('.search-form');
  const question = document.querySelector('#portfolio-question');
  const section = document.querySelector('.recent-projects');
  const title = document.querySelector('#recent-title');
  const status = document.querySelector('.search-status');
  const grid = document.querySelector('.recent-grid');
  const more = document.querySelector('.search-more');
  const submit = form.querySelector('button');
  const portfolioRoot = new URL('../', document.baseURI);
  const aliases = {
    ata: ['ata','日程','跨端','手机','网页','效率','规划'],
    shimmer: ['shimmer','企业','多模态','skill','素材','创作','平台'],
    pictalkoo: ['pictalkoo','ai','儿童','玩具','硬件','ios','家长'],
    nanwang: ['nanwang','南网','南方电网','电力','气象','天气','ip','形象','角色','吉祥物','三视图','表情','巡线'],
    yingzao: ['营造','古画','宋画','建筑','识图','三维','3d'],
    shihai: ['石海','平潭','导览','旅游','文旅','ar','gps','服务'],
    algorithm: ['算法','喜好','抽卡','游戏','实验','评估'],
    junma: ['骏马','盲盒','马年','年俗','包装','品牌'],
    yunhe: ['蕴和','香插','运河','香','礼盒','城市','文创'],
    nanyunhe: ['南运河','景观','运河','滨水','沈阳','公共空间','空间'],
    suxie: ['手绘','速写','手工','模型','观察','绘画'],
  };
  const designTopics = [
    { pattern: /^(产品与)?交互(设计)?(方向|作品|项目|经验)?$/, matches: project => project.category === 'interaction' },
    { pattern: /^ai(产品)?(设计)?(方向|作品|项目|经验)?$/, matches: project => [...project.tags, ...(aliases[project.id] ?? [])].some(tag => /^ai\b/i.test(tag)) },
    { pattern: /^(视觉(设计|文创)?|文创)(方向|作品|项目|经验)?$/, matches: project => project.category === 'visual' },
    { pattern: /^空间(设计)?(方向|作品|项目|经验)?$/, matches: project => project.category === 'drawing' },
  ];
  const catalog = fetch('../assets/home-refresh/projects.json').then(r => {
    if (!r.ok) throw new Error('catalog');
    return r.json();
  });
  // A failed request is handled in the submit flow; static recent links remain available.
  catalog.catch(() => {});
  function link(label, href) {
    const a = document.createElement('a'); a.textContent = label; a.href = href; return a;
  }
  function render(projects) {
    grid.replaceChildren(...projects.map(project => {
      const article = document.createElement('article'); article.className = 'recent-card';
      const a = link('', new URL(project.href, portfolioRoot).href);
      const image = document.createElement('img'); image.src = new URL(project.image, portfolioRoot).href;
      image.alt = project.name + ' 项目封面'; image.width = 403; image.height = 193;
      const caption = document.createElement('div'); caption.className = 'recent-card-caption';
      const heading = document.createElement('h3'); heading.textContent = project.name;
      const tags = document.createElement('div'); tags.className = 'project-tags';
      tags.append(...project.tags.map(text => { const s = document.createElement('span'); s.textContent = text; return s; }));
      caption.append(heading, tags); a.append(image, caption); article.append(a); return article;
    }));
  }
  let sequence = 0;
  async function search(value, updateUrl = true) {
    const q = value.trim().slice(0, 200);
    if (!q) { question.focus(); status.textContent = '请输入项目名称或感兴趣的方向。'; return; }
    const version = ++sequence;
    question.value = q; submit.disabled = true;
    status.textContent = '正在搜索…';
    try {
      const projects = await catalog;
      if (version !== sequence) return;
      if (updateUrl) { const url = new URL(location.href); url.searchParams.set('q',q); history.pushState(null,'',url); }
      section.classList.add('has-results'); more.hidden = true; more.replaceChildren();
      title.textContent = '搜索结果';
      const normalized = q.toLowerCase();
      const compactQuery = normalized.replace(/[\s，。！？?!]/g, '');
      const topicQuery = compactQuery.replace(/^(我想看(看)?|我想了解|看看|查看|搜索|推荐|你的|我的)+/, '');
      if (/^(设计方向|方向|关于你|了解你)$/.test(topicQuery)) {
        status.textContent = '从产品与交互设计，到视觉文创、空间设计与手绘。你可以从下面的项目了解我的实践。';
        more.hidden = false; more.append(link('更多关于我 ↗','/about'));
        render(projects); return;
      }
      if (/^(推荐一个项目|推荐|代表作)$/.test(compactQuery)) {
        status.textContent = '可以从 ATA 开始，查看跨端体验、AI 协作和真实交互。';
        render(projects.filter(p => p.id === 'ata')); return;
      }
      const topic = designTopics.find(({ pattern }) => pattern.test(topicQuery));
      const matches = topic ? projects.filter(topic.matches) : rankProjects(projects, normalized);
      status.textContent = matches.length ? `找到 ${matches.length} 个相关项目。点击封面查看详情。` : '暂未找到相关项目。试试项目名称，或搜索「交互作品」「AI 作品」。';
      render(matches);
      if (!matches.length) {more.hidden = false; more.append(link('查看全部作品 ↗','/#work'));}
    } catch {
      status.textContent = '项目索引暂时未能加载，请重试或直接查看全部作品。';
      more.hidden = false; more.replaceChildren(link('查看全部作品 ↗','/#work'));
    } finally {if (version === sequence) submit.disabled = false;}
  }
  function rankProjects(projects, query) {
    const keywords = [...Object.values(aliases).flat(), ...projects.flatMap(project => project.tags), 'ai', '交互', '设计', '产品', '视觉', '建筑', '文创', '空间', '原型', '测试'];
    const terms = [...new Set(keywords.map(keyword => keyword.toLowerCase()))].filter(keyword => query.includes(keyword));
    const specific = terms.filter(term => term !== '设计' && term !== '产品');
    return projects.map(project => {
      const haystack = [project.name, ...project.tags, project.description, ...(aliases[project.id] ?? [])].join(' ').toLowerCase();
      if (specific.length && !specific.some(term => haystack.includes(term))) return { project, score: 0 };
      let score = haystack.includes(query) ? 30 : 0;
      for (const term of terms) {
        if (haystack.includes(term)) score += specific.includes(term) ? term.length + 1 : 1;
      }
      return { project, score };
    }).filter(({ score }) => score > 0).sort((a, b) => b.score - a.score).map(({ project }) => project);
  }
  form.addEventListener('submit', e => {e.preventDefault(); search(question.value);});
  question.addEventListener('keydown', e => {if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {e.preventDefault(); form.requestSubmit();}});
  document.querySelectorAll('[data-query]').forEach(button => button.addEventListener('click', () => search(button.dataset.query)));
  window.addEventListener('popstate', () => {const q = new URL(location.href).searchParams.get('q'); if(q) search(q,false); else location.reload();});
  const query = new URL(location.href).searchParams.get('q'); if(query) search(query,false);
})();
