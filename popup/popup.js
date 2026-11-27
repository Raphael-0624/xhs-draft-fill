/**
 * Popup 主逻辑：
 *  1. 选一个帖子文件夹（含 文案.md + 图片），或选一个包含多篇笔记的根目录
 *  2. 解析 文案.md（# 标题 / ## 正文 / ## 标签）
 *  3. 读取全部图片（四宫格/封面优先），分批注入当前 XHS 发布页
 */
(async function () {
  const { saveRootHandle, loadRootHandle } = window.RBDDb;
  const { parseNote } = window.RBDParser;

  const PUBLISH_URL = 'https://creator.xiaohongshu.com/publish/publish';
  const PUBLISH_MATCH = /^https?:\/\/creator\.xiaohongshu\.com\/publish/;

  const IMG_RE = /\.(png|jpe?g|webp|gif|bmp)$/i;
  const COVER_RE = /(四宫格|封面|首图|主图|cover|grid)/i;
  const EXT_MIME = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
    webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp'
  };

  const rootLabel = document.getElementById('rootLabel');
  const pickRootBtn = document.getElementById('pickRootBtn');
  const openPublishBtn = document.getElementById('openPublishBtn');
  const grantBtn = document.getElementById('grantBtn');
  const refreshBtn = document.getElementById('refreshBtn');
  const folderList = document.getElementById('folderList');
  const emptyHint = document.getElementById('emptyHint');
  const statusEl = document.getElementById('status');

  let dirHandle = null;

  function setStatus(msg, kind = '') {
    statusEl.textContent = msg;
    statusEl.className = 'status' + (kind ? ' ' + kind : '');
  }

  function queryReadPermission(handle) {
    return handle.queryPermission({ mode: 'read' });
  }

  function requestReadPermission(handle) {
    return handle.requestPermission({ mode: 'read' });
  }

  // ── 目录读取 ──

  async function findNoteFile(handle) {
    let md = null;
    let txt = null;
    for await (const [name, h] of handle.entries()) {
      if (h.kind !== 'file' || name.startsWith('.')) continue;
      if (/^文案\.md$/i.test(name)) return { name, handle: h };
      if (!md && /\.md$/i.test(name)) md = { name, handle: h };
      if (/^post\.txt$/i.test(name)) txt = { name, handle: h };
    }
    return md || txt;
  }

  async function listImages(handle) {
    const pics = [];
    for await (const [name, h] of handle.entries()) {
      if (h.kind !== 'file' || name.startsWith('.')) continue;
      if (!IMG_RE.test(name)) continue;
      pics.push({ name, handle: h });
    }
    pics.sort((a, b) => {
      const ca = COVER_RE.test(a.name) ? 0 : 1;
      const cb = COVER_RE.test(b.name) ? 0 : 1;
      if (ca !== cb) return ca - cb;
      return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });
    });
    return pics;
  }

  async function readNote(handle) {
    const noteFile = await findNoteFile(handle);
    if (!noteFile) throw new Error('缺少 文案.md（或 post.txt）');
    const text = await (await noteFile.handle.getFile()).text();
    const parsed = parseNote(text);
    const pics = await listImages(handle);
    if (!pics.length) throw new Error('没有图片（支持 png/jpg/jpeg/webp/gif）');
    return { ...parsed, noteName: noteFile.name, pics };
  }

  function metaText(parsed, pics) {
    const hasCover = pics.length > 1 && COVER_RE.test(pics[0].name);
    return `${hasCover ? '封面 + ' : ''}${pics.length} 张图 · ${parsed.tags.length} 个标签 · 正文 ${parsed.finalBody.length} 字`;
  }

  // ── 渲染 ──

  function renderItem({ handle, name, parsed, pics }) {
    const li = document.createElement('li');
    li.className = 'folder-item';
    li.innerHTML = `
      <div class="item-main">
        <div class="folder-name"></div>
        <div class="folder-meta"></div>
      </div>
      <button class="btn-sm">填入</button>
    `;
    li.querySelector('.folder-name').textContent = parsed.title;
    li.querySelector('.folder-meta').textContent = metaText(parsed, pics);
    li.addEventListener('click', () => fillNote({ handle, name, parsed, pics }, li));
    folderList.appendChild(li);
  }

  async function renderCurrent() {
    folderList.innerHTML = '';

    if (!dirHandle) {
      emptyHint.style.display = 'block';
      emptyHint.textContent = '点击「选文件夹」选择帖子目录（含 文案.md + 图片）';
      grantBtn.style.display = 'none';
      return;
    }

    const perm = await queryReadPermission(dirHandle);
    if (perm !== 'granted') {
      grantBtn.style.display = 'block';
      grantBtn.textContent = `授权访问「${dirHandle.name}」`;
      emptyHint.style.display = 'block';
      emptyHint.textContent = '点上方橙色按钮授权一次即可';
      return;
    }

    grantBtn.style.display = 'none';
    emptyHint.style.display = 'none';

    // 单篇：目录里直接有 文案.md
    if (await findNoteFile(dirHandle)) {
      let parsed;
      try {
        parsed = await readNote(dirHandle);
      } catch (e) {
        emptyHint.textContent = `❌ ${e.message}`;
        emptyHint.style.display = 'block';
        return;
      }
      renderItem({ handle: dirHandle, name: dirHandle.name, parsed, pics: parsed.pics });
      return;
    }

    // 多篇：目录下每个子目录是一篇笔记
    const folders = [];
    for await (const [name, h] of dirHandle.entries()) {
      if (h.kind === 'directory' && !name.startsWith('.')) folders.push({ name, handle: h });
    }
    folders.sort((a, b) => b.name.localeCompare(a.name, 'zh-Hans-CN', { numeric: true }));

    if (!folders.length) {
      emptyHint.textContent = '该目录下没有 文案.md，也没有子文件夹';
      emptyHint.style.display = 'block';
      return;
    }

    for (const f of folders) {
      try {
        const parsed = await readNote(f.handle);
        renderItem({ handle: f.handle, name: f.name, parsed, pics: parsed.pics });
      } catch (e) {
        const li = document.createElement('li');
        li.className = 'folder-item disabled';
        li.innerHTML = `
          <div class="item-main">
            <div class="folder-name"></div>
            <div class="folder-meta"></div>
          </div>
        `;
        li.querySelector('.folder-name').textContent = f.name;
        li.querySelector('.folder-meta').textContent = e.message;
        folderList.appendChild(li);
      }
    }
  }

  // ── 填充 ──

  function arrayBufferToBase64(buf) {
    const bytes = new Uint8Array(buf);
    let bin = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(bin);
  }

  async function getActivePublishTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && PUBLISH_MATCH.test(tab.url || '')) return tab;
    return null;
  }

  async function fillNote({ handle, name, parsed, pics }, liEl) {
    const tab = await getActivePublishTab();
    if (!tab) {
      setStatus('当前标签不是发布页，先点「打开小红书发布页」', 'error');
      return;
    }

    setStatus(`读取「${name}」图片...`);
    let images;
    try {
      images = [];
      for (const p of pics) {
        const file = await p.handle.getFile();
        const ext = p.name.split('.').pop().toLowerCase();
        images.push({
          name: p.name,
          type: file.type || EXT_MIME[ext] || 'application/octet-stream',
          base64: arrayBufferToBase64(await file.arrayBuffer())
        });
      }
    } catch (e) {
      setStatus(`❌ 读取图片失败：${e.message}`, 'error');
      return;
    }

    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: 'MAIN',
        files: ['injected/fill.js']
      });

      for (let i = 0; i < images.length; i++) {
        setStatus(`上传图片 ${i + 1}/${images.length} ...`);
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          world: 'MAIN',
          func: (img) => window.__rbdAddImage(img),
          args: [images[i]]
        });
      }

      setStatus('填写标题和正文...');
      const [ret] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: 'MAIN',
        func: (p) => window.__rbdFill(p),
        args: [{
          title: parsed.title,
          originalTitle: parsed.originalTitle,
          titleShortened: parsed.titleShortened,
          body: parsed.body,
          finalBody: parsed.finalBody,
          tags: parsed.tags
        }]
      });

      const result = ret?.result;
      if (result?.ok) {
        const note = parsed.titleShortened ? `（标题缩短：${parsed.originalTitle} → ${parsed.title}）` : '';
        setStatus(`✅ 已填入 ${note}`, 'success');
      } else {
        setStatus(`⚠️ 部分字段未填：${result?.message || '未知错误'}`, 'error');
      }
    } catch (e) {
      setStatus(`❌ 注入失败：${e.message}`, 'error');
    }
  }

  // ── 事件 ──

  async function pickFolder() {
    try {
      const handle = await window.showDirectoryPicker({ id: 'xhs-post', mode: 'read' });
      await saveRootHandle(handle);
      dirHandle = handle;
      rootLabel.textContent = handle.name;
      setStatus('已选择，点击条目填入');
      await renderCurrent();

      // 已在发布页就直接填
      if (await getActivePublishTab()) {
        const perm = await queryReadPermission(dirHandle);
        if (perm === 'granted' && (await findNoteFile(dirHandle))) {
          const parsed = await readNote(dirHandle);
          await fillNote({ handle: dirHandle, name: dirHandle.name, parsed, pics: parsed.pics });
        }
      }
    } catch (e) {
      if (e.name !== 'AbortError') setStatus('选文件夹失败：' + e.message, 'error');
    }
  }

  async function tryRestore() {
    const handle = await loadRootHandle();
    if (!handle) return false;
    dirHandle = handle;
    rootLabel.textContent = handle.name;
    return true;
  }

  async function openPublish() {
    if (await getActivePublishTab()) {
      setStatus('当前已经在发布页', 'success');
      return;
    }
    await chrome.tabs.create({ url: PUBLISH_URL });
    window.close();
  }

  async function grantAccess() {
    if (!dirHandle) {
      setStatus('请先选文件夹', 'error');
      return;
    }
    try {
      const result = await requestReadPermission(dirHandle);
      if (result === 'granted') {
        setStatus('已授权', 'success');
        await renderCurrent();
      } else {
        setStatus('授权被拒绝', 'error');
      }
    } catch (e) {
      setStatus('授权失败：' + e.message, 'error');
    }
  }

  pickRootBtn.addEventListener('click', pickFolder);
  openPublishBtn.addEventListener('click', openPublish);
  refreshBtn.addEventListener('click', renderCurrent);
  grantBtn.addEventListener('click', grantAccess);

  if (await tryRestore()) {
    setStatus('点击条目填入草稿');
    await renderCurrent();
  } else {
    setStatus('请先选择帖子文件夹');
  }
})();
