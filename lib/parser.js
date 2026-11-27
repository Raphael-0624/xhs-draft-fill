/**
 * 文案解析 + 平台限制处理（标题截断、空行折叠）。
 *
 * 支持两种格式：
 *  1) 文案.md —— `# 标题` / `## 正文` / `## 标签`
 *  2) post.txt —— 首行标题、末行 #标签、中间正文
 */
(function () {
  const MAX_TITLE_LEN = 20;
  const MAX_BODY_LEN = 1000;
  const TITLE_BREAKS = '，。,.！？!?；;';

  function shortenTitle(title, limit = MAX_TITLE_LEN) {
    if ([...title].length <= limit) return title;
    const chars = [...title];
    if (chars.length <= limit) return title;
    let cutAt = -1;
    for (let i = 0; i < Math.min(chars.length, limit); i++) {
      if (TITLE_BREAKS.includes(chars[i])) cutAt = i;
    }
    if (cutAt >= 0) return chars.slice(0, cutAt).join('').trim();
    return chars.slice(0, limit).join('').trim();
  }

  function normalizeBody(lines) {
    const out = lines.slice();
    while (out.length && !out[0].trim()) out.shift();
    while (out.length && !out[out.length - 1].trim()) out.pop();
    // XHS 禁止连续空行，但允许"含空格的行"：段落之间插一个空格行
    return out.join('\n').replace(/\n{2,}/g, '\n \n');
  }

  function parseTagLines(tagLines) {
    const tags = [];
    for (const line of tagLines) {
      for (const part of line.split(/[\s,，、]+/)) {
        const tag = part.trim().replace(/^#+/, '').replace(/[#。.;；]+$/, '');
        if (tag) tags.push(tag);
      }
    }
    return [...new Set(tags)];
  }

  function buildResult(title, body, tags) {
    if (!title) throw new Error('找不到标题');
    if (!body) throw new Error('正文为空');

    const originalTitle = title;
    title = shortenTitle(title);
    const titleShortened = title !== originalTitle;

    const tagLine = tags.length ? tags.map((t) => '#' + t).join(' ') : '';
    const finalBody = tagLine ? `${body}\n \n${tagLine}` : body;

    return {
      title,
      originalTitle,
      titleShortened,
      body,
      tags,
      tagLine,
      finalBody,
      bodyTooLong: finalBody.length > MAX_BODY_LEN
    };
  }

  function parseMarkdown(text) {
    const lines = text.split('\n');
    let title = '';
    let section = null;
    let sawBodyHeading = false;
    const bodyLines = [];
    const tagLines = [];
    const otherLines = [];

    for (const line of lines) {
      const trimmed = line.trim();
      const h1 = trimmed.match(/^#\s+(.+)$/);
      const h2 = trimmed.match(/^##\s+(.+)$/);

      if (h1) {
        if (!title) title = h1[1].replace(/^#+\s*/, '').trim();
        section = null;
        continue;
      }
      if (h2) {
        const name = h2[1].trim();
        if (/^(正文|内容|body|content)$/i.test(name)) {
          section = 'body';
          sawBodyHeading = true;
        } else if (/^(标签|话题|tags?|hashtags?)$/i.test(name)) {
          section = 'tags';
        } else {
          section = null;
        }
        continue;
      }

      if (section === 'body') bodyLines.push(line);
      else if (section === 'tags') tagLines.push(line);
      else if (title) otherLines.push(line);
    }

    // 没有「## 正文」时，标题后的所有非标题行都当正文
    let rawBodyLines = sawBodyHeading ? bodyLines : otherLines;

    // 没有「## 标签」但末行是 #标签 时，同样识别成标签
    if (!tagLines.length && rawBodyLines.length) {
      for (let i = rawBodyLines.length - 1; i >= 0; i--) {
        if (!rawBodyLines[i].trim()) continue;
        if (rawBodyLines[i].trimStart().startsWith('#')) {
          tagLines = [rawBodyLines[i]];
          rawBodyLines = rawBodyLines.slice(0, i);
        }
        break;
      }
    }

    if (!title) {
      const first = lines.find((l) => l.trim());
      title = (first || '').trim();
    }

    return buildResult(title, normalizeBody(rawBodyLines), parseTagLines(tagLines));
  }

  function parsePost(text) {
    const raw = text.replace(/\r\n?/g, '\n').replace(/\s+$/, '');
    const lines = raw.split('\n');

    let title = '';
    let titleIdx = 0;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].trim()) {
        title = lines[i].trim();
        titleIdx = i;
        break;
      }
    }

    let tagLines = [];
    let tagsIdx = lines.length;
    for (let j = lines.length - 1; j > titleIdx; j--) {
      if (lines[j].trim()) {
        if (lines[j].trimStart().startsWith('#')) {
          tagLines = [lines[j]];
          tagsIdx = j;
        }
        break;
      }
    }

    const body = normalizeBody(lines.slice(titleIdx + 1, tagsIdx));
    return buildResult(title, body, parseTagLines(tagLines));
  }

  function parseNote(text) {
    const src = text.replace(/\r\n?/g, '\n');
    return /^#\s+/m.test(src) ? parseMarkdown(src) : parsePost(src);
  }

  window.RBDParser = {
    parseNote,
    parseMarkdown,
    parsePost,
    shortenTitle,
    MAX_TITLE_LEN,
    MAX_BODY_LEN
  };
})();
