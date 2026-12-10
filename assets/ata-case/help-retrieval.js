(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ATAHelpRetrieval = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // The first RAG slice is deliberately small and reviewable: short, user-facing
  // product notes are ranked locally, so a single clear answer never spends a token.
  const DOCUMENTS = Object.freeze([
    { id: 'chat-add', title: '记录一件新事项', topics: ['记录', '新增', '记事', '草稿'], keywords: ['记一件事', '新增事项', '添加事件', '新建', '草稿'], content: '在主界面底部的聊天输入条输入事项并发送。ATA 会先生成待确认草稿，点击“确认加入日程”后才写入正式日程。' },
    { id: 'chat-edit-time', title: '修改事项时间', topics: ['修改', '时间', '调整'], keywords: ['改时间', '改到下午', '调整时间', '挪到', '改日期', '拖动'], content: '选中事项后，可以在聊天输入条说明要改到的日期或时间，也可以拖动日程卡的时间边界。对话修改会保留撤销入口。' },
    { id: 'chat-confirm', title: '确认语音和草稿', topics: ['语音', '确认', '草稿'], keywords: ['语音确认', '确认加入日程', '待确认', '草稿'], content: '语音内容先保留原文并生成待确认草稿。核对标题、时间和分类后，点击“确认加入日程”；未确认的草稿不会进入正式日程。' },
    { id: 'chat-multi', title: '一句话记录多件事', topics: ['拆分', '多件', '事件'], keywords: ['几件事', '多件事', '拆分', '分别记录'], content: '一句话包含多个独立动作时，ATA 会按独立动作拆成多张草稿卡。每张卡都可以单独核对和确认，最多一次生成八张。' },
    { id: 'chat-no-time', title: '记录没有具体时间的事项', topics: ['无时间', '待安排'], keywords: ['没有时间', '未定时间', '待安排', '不确定几点'], content: '没有明确日期时，事项默认归到今天；没有说开始时间或时长时，这些字段保持为空，ATA 不会按习惯替你补。' },
    { id: 'chat-category', title: '事项分类和颜色', topics: ['分类', '颜色'], keywords: ['分类', '颜色', '工作', '生活', '健康', '社交', '学习'], content: '事项会按语义归入工作、生活、健康、社交、学习或其他。颜色由本地固定映射，模型不直接决定颜色。' },
    { id: 'chat-query', title: '查询日程和空档', topics: ['查询', '安排', '空闲'], keywords: ['今天有什么安排', '下午有什么', '还有空吗', '空档', '接下来'], content: '直接在聊天输入条询问今天、某天或某个时段的安排和空档。查询只读本地日程，不会修改或新增事项。' },
    { id: 'chat-week', title: '查看一周安排', topics: ['周', '下周', '未完成'], keywords: ['下周', '本周', '没完成', '未完成事项', '一周安排'], content: '可以询问“本周有什么安排”或“下周还有哪些没完成的事”。ATA 会按日期范围和完成状态筛选当前账号的本地日程。' },
    { id: 'chat-reminder', title: '设置提醒', topics: ['提醒', '提前'], keywords: ['提醒', '提前几分钟', '开始提醒', '结束提醒'], content: '在设置中可以开启开始和结束提醒，也可以在聊天中询问提醒设置。提醒只提示，不会自动把事项标记为完成。' },
    { id: 'chat-repeat', title: '设置重复事项', topics: ['重复', '每周', '周期'], keywords: ['每周', '每天', '重复事项', '重复'], content: '在桌面 APP 打开事项详情后使用重复设置，选择每天、每周或指定重复日。重复规则由本地保存，修改后可继续编辑。' },
    { id: 'chat-undo', title: '删除事项与撤销修改', topics: ['删除', '撤销', '恢复'], keywords: ['删除', '取消事项', '撤销', '撤回', 'undo', '恢复修改'], content: '选中事项后，可以在聊天中说明要删除哪件事项。刚完成的对话修改可以在聊天结果或日程页面点击撤销，也可以输入“撤销刚才的修改”。删除事项后可使用删除撤销恢复。' },
    { id: 'chat-sync', title: '账号和同步', topics: ['同步', '账号', '离线'], keywords: ['同步', '登录', '云端', '离线', '另一台设备'], content: '未登录或未配置同步时，日程只保存在本机。登录并配置同步后，日程和事件库可以随账号同步；聊天内容不会同步。' },
    { id: 'chat-ai-fallback', title: 'AI 不可用时怎么办', topics: ['AI', '失败', '网络'], keywords: ['AI不可用', '解析失败', '网络问题', '额度', '重试'], content: '网络或服务问题会自动重试一次，仍失败时保留原文并提示原因。本地规则能处理的新增和修改可继续工作；只读问答仍需通过登录和额度检查，检查失败时会提示原因。' }
  ]);

  const normalize = value => String(value || '').toLowerCase().replace(/[“”‘’、，。！？?！：:；;,（）()\s]+/g, '');

  function search(query, { limit = 3 } = {}) {
    const text = normalize(query);
    if (!text) return [];
    return DOCUMENTS.map(doc => {
      const haystack = normalize(`${doc.title}${doc.topics.join('')}${doc.keywords.join('')}${doc.content}`);
      let score = text.includes(normalize(doc.title)) ? 8 : 0;
      for (const term of doc.keywords) {
        const word = normalize(term);
        if (word && text.includes(word)) score += word.length >= 3 ? 4 : 2;
      }
      for (const topic of doc.topics) if (text.includes(normalize(topic))) score += 1;
      if (score && haystack.includes(text)) score += 2;
      return { ...doc, score };
    }).filter(doc => doc.score > 0).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, Math.max(1, Math.min(3, limit)))
      .map(({ score, ...doc }) => ({ ...doc, score }));
  }

  return Object.freeze({ documents: DOCUMENTS, search });
});
