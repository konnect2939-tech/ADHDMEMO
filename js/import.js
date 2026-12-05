// 가져오기(.md/.txt) · 내보내기(.md, .zip)
const Importer = (() => {
  function unquote(s) {
    if (/^".*"$/.test(s)) { try { return JSON.parse(s); } catch { /* 그대로 사용 */ } }
    if (/^'.*'$/.test(s)) return s.slice(1, -1).replace(/''/g, "'");
    return s;
  }

  // 최소한의 YAML front matter 파서: key: value / key: [a, b] / key: 다음 줄 "- a"
  function parseFrontMatter(text) {
    const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/);
    if (!fm) return { meta: {}, body: text };
    const meta = {};
    let lastKey = null;
    for (const line of fm[1].split(/\r?\n/)) {
      const item = line.match(/^\s*-\s+(.*)$/);
      if (item && lastKey && Array.isArray(meta[lastKey])) { meta[lastKey].push(unquote(item[1].trim())); continue; }
      const kv = line.match(/^([\w-]+):\s*(.*)$/);
      if (!kv) continue;
      let v = kv[2].trim();
      if (v === '') v = [];
      else if (v.startsWith('[') && v.endsWith(']')) v = v.slice(1, -1).split(',').map(s => unquote(s.trim())).filter(Boolean);
      else v = unquote(v);
      meta[kv[1]] = v;
      lastKey = kv[1];
    }
    return { meta, body: text.slice(fm[0].length) };
  }

  const normTags = v => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,\s]+/) : [])
    .map(s => String(s).replace(/^#/, '').trim().replace(/\s+/g, '_')).filter(Boolean);

  const validDate = v => (v && !isNaN(new Date(v)) ? new Date(v).toISOString() : null);

  function toMarkdown(m) {
    return ['---',
      `tags: [${m.tags.map(g => JSON.stringify(g)).join(', ')}]`,
      `created_at: ${m.created_at}`,
      `updated_at: ${m.updated_at}`,
      '---', ''].join('\n') + m.content;
  }

  const fileName = title => (title.replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim().slice(0, 80) || 'memo');

  // 파일 여러 개 → 메모. source+external_id(파일명)로 중복 건너뜀
  // ponytail: 파일명만으로 중복 판단, 같은 이름의 다른 파일도 건너뜀
  async function importFiles(files) {
    let added = 0, skipped = 0;
    for (const f of files) {
      if (!/\.(md|markdown|txt)$/i.test(f.name) || Api.findByExternal('file', f.name)) { skipped++; continue; }
      const { meta, body } = parseFrontMatter(await f.text());
      let content = body;
      // 제목 = 첫 줄 구조라, front matter 제목이나 파일명(Obsidian)을 첫 줄로 올림
      const title = (typeof meta.title === 'string' && meta.title) || f.name.replace(/\.(md|markdown|txt)$/i, '');
      if (Search.titleOf(content) !== title) content = `# ${title}\n\n${content.replace(/^\s+/, '')}`;
      // 태그도 본문에서 뽑는 구조라, front matter에만 있는 태그는 본문 끝에 붙여 보존
      const bodyTags = Search.extractTags(content);
      const extra = normTags(meta.tags).filter(g => !bodyTags.includes(g));
      if (extra.length) content = content.replace(/\s*$/, '') + '\n\n' + extra.map(g => '#' + g).join(' ') + '\n';
      const created = validDate(meta.created_at || meta.created || meta.date) || new Date(f.lastModified || Date.now()).toISOString();
      Api.create({
        title: Search.titleOf(content),
        content,
        tags: Search.extractTags(content),
        source: 'file',
        external_id: f.name,
        created_at: created,
        updated_at: validDate(meta.updated_at || meta.updated) || created,
      });
      added++;
    }
    return { added, skipped };
  }

  function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (const b of bytes) {
      crc ^= b;
      for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1));
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  // 압축 없는(store) zip. 라이브러리 없이 .md 묶음 내보내기용
  function makeZip(files) {
    const enc = new TextEncoder();
    const parts = [], central = [], used = new Set();
    let offset = 0;
    for (const f of files) {
      let name = f.name, n = 1;
      while (used.has(name)) name = f.name.replace(/(\.\w+)?$/, ` (${++n})$1`);
      used.add(name);
      const nameBytes = enc.encode(name), data = enc.encode(f.text), crc = crc32(data);

      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true); // 파일명 UTF-8
      local.setUint16(12, 0x21, true);  // 1980-01-01
      local.setUint32(14, crc, true);
      local.setUint32(18, data.length, true);
      local.setUint32(22, data.length, true);
      local.setUint16(26, nameBytes.length, true);
      parts.push(local, nameBytes, data);

      const cd = new DataView(new ArrayBuffer(46));
      cd.setUint32(0, 0x02014b50, true);
      cd.setUint16(4, 20, true);
      cd.setUint16(6, 20, true);
      cd.setUint16(8, 0x0800, true);
      cd.setUint16(14, 0x21, true);
      cd.setUint32(16, crc, true);
      cd.setUint32(20, data.length, true);
      cd.setUint32(24, data.length, true);
      cd.setUint16(28, nameBytes.length, true);
      cd.setUint32(42, offset, true);
      central.push(cd, nameBytes);

      offset += 30 + nameBytes.length + data.length;
    }
    const cdSize = central.reduce((s, p) => s + p.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, used.size, true);
    end.setUint16(10, used.size, true);
    end.setUint32(12, cdSize, true);
    end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end], { type: 'application/zip' });
  }

  return { parseFrontMatter, toMarkdown, fileName, importFiles, makeZip, crc32 };
})();
