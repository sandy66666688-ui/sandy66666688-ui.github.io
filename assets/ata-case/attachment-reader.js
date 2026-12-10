(() => {
  'use strict';
  const MAX_FILE = 10 * 1024 * 1024, MAX_TEXT = 5000;
  const images = /\.(png|jpe?g|webp|gif|bmp|heic|heif|tiff?)$/i;
  const documents = /\.(pdf|docx|txt|md|csv|tsv|json|ics)$/i;
  const loads = new Map();
  const isImage = file => file.type?.startsWith('image/') || images.test(file.name || '');
  function validate(file) {
    if (!file || !Number.isFinite(file.size) || file.size < 1) throw Error('文件为空，换一个文件试试。');
    if (file.size > MAX_FILE) throw Error('文件超过 10 MB，请拆分后重试。');
    if (!isImage(file) && !documents.test(file.name || '')) throw Error('暂不支持这个格式，请使用图片、PDF、DOCX 或文本文件。');
  }
  function checked(text) {
    if (typeof text !== 'string' || !text.trim()) throw Error('没有读到文字，请换一张清晰的图片或含文字的文件。');
    if (text.length > MAX_TEXT) throw Error('文字超过 5000 字，请拆分文件后重试，原附件仍保留。');
    return text.trim();
  }
  function script(name, globalName) {
    if (window[globalName]) return Promise.resolve(window[globalName]);
    if (!loads.has(name)) loads.set(name, new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = `assets/attachment/${name}`;
      el.onload = () => resolve(window[globalName]);
      el.onerror = () => { loads.delete(name); el.remove(); reject(Error('文件读取组件未加载，请刷新后重试。')); };
      document.head.append(el);
    }));
    return loads.get(name);
  }
  const dataURL = file => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(Error('无法读取这个文件，请重新选择。'));
    reader.readAsDataURL(file);
  });
  async function docx(file) {
    const zip = await script('zip.js', 'ATAZip');
    const entries = zip.unzipSync(new Uint8Array(await file.arrayBuffer()), {filter: entry => {
      if (entry.name !== 'word/document.xml') return false;
      if (entry.originalSize > 1024 * 1024) throw Error('文档内容太大，请拆分后重试。');
      return true;
    }});
    const bytes = entries['word/document.xml'];
    if (!bytes || bytes.length > 1024 * 1024) throw Error('DOCX 内容无效，请重新导出文档。');
    const xml = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'application/xml');
    if (xml.querySelector('parsererror')) throw Error('DOCX 内容无法读取。');
    const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    return [...xml.getElementsByTagNameNS(ns, 'p')].map(p => [...p.getElementsByTagNameNS(ns, '*')]
      .map(node => node.localName === 't' ? node.textContent : node.localName === 'tab' ? '\t' : ['br', 'cr'].includes(node.localName) ? '\n' : '').join('')).join('\n');
  }
  async function pdf(file) {
    // A bundled fake worker works offline and under file:// in browsers and WKWebView.
    await script('pdf-worker.js', 'pdfjsWorker');
    const lib = await script('pdf.js', 'ATAPDF');
    const job = lib.getDocument({data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, useSystemFonts: true});
    let document;
    try {
      document = await job.promise;
      if (document.numPages > 20) throw Error('PDF 超过 20 页，请拆分后重试。');
      const pages = [];
      for (let i = 1; i <= document.numPages; i++) {
        const page = await document.getPage(i), content = await page.getTextContent();
        const words = content.items.map(item => item.str + (item.hasEOL ? '\n' : ' ')).join('').trim();
        if (!words) throw Error('这份 PDF 含扫描页，请在 Mac 版读取，或把该页另存为图片上传。');
        pages.push(words);
        if (pages.join('\n\n').length > MAX_TEXT) throw Error('文字超过 5000 字，请拆分 PDF 后重试。');
        page.cleanup();
      }
      return pages.join('\n\n');
    } finally { await job.destroy(); }
  }
  async function extract(file) {
    validate(file);
    let text;
    const image = isImage(file);
    if (window.ATADesktop?.send && (image || /\.pdf$/i.test(file.name))) {
      const base64 = (await dataURL(file)).split(',')[1];
      const result = await window.ATADesktop.send({action: 'readAttachment', kind: image ? 'image' : 'pdf', data: base64});
      if (!result?.ok) throw Error(result?.error || '没有读到附件内容，请重试。');
      text = result.text;
    } else if (image) {
      throw Error('图片识别需要在 ATA Mac 应用中使用。');
    } else if (/\.pdf$/i.test(file.name)) text = await pdf(file);
    else if (/\.docx$/i.test(file.name)) text = await docx(file);
    else {
      const bytes = new Uint8Array(await file.arrayBuffer());
      // Preserve UTF-8 and UTF-16; retry Chinese Windows text as GB18030.
      const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : null;
      try { text = new TextDecoder(utf16 || 'utf-8', {fatal: true}).decode(bytes); }
      catch { text = new TextDecoder('gb18030', {fatal: true}).decode(bytes); }
      if (text.includes('\0')) throw Error('这个文件不是可读取的文本。');
    }
    return checked(text);
  }
  async function read(file) {
    try { return await extract(file); }
    catch (error) {
      if (typeof error?.message === 'string' && /[\u4e00-\u9fff]/.test(error.message)) throw error;
      throw Error('无法读取这个文件，请检查格式，或重新导出后重试。');
    }
  }
  window.ATAAttachmentReader = Object.freeze({read, validate, isImage, checked});
})();
