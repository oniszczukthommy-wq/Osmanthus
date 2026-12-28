// Shared plain-text timeline for the soundtrack editor. Only public times are in seconds.
(() => {
  'use strict';
  const LIMIT = 200,
    MIN_MS = 40;
  const invalid = (message) => {
    throw new Error(message);
  };
  const ms = (time) => Math.round(time * 1000);
  const goodTime = (time) => Number.isFinite(time) && time >= 0 && Number.isSafeInteger(ms(time));
  const badChars =
    /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\ud800-\udfff\u2028\u2029\u202a-\u202e\u2066-\u2069]/u;
  const punctuation = /[，。！？；：、,.!?;:]/u;
  const numeric = /^\d+$/u;
  const lrcMark = /^\[(\d{1,6}):([0-5]\d)(?:[.:](\d{1,3}))?\]/;

  function validate(rows, duration) {
    if (!goodTime(duration) || duration <= 0) invalid('视频时长无效，请重新打开工程。');
    if (!Array.isArray(rows)) invalid('字幕需要按时间排列。');
    if (rows.length > LIMIT) invalid('最多保留 200 句字幕，请先合并或删减。');
    let previous = 0;
    return Array.from(rows, (row, i) => {
      const tag = '第 ' + (i + 1) + ' 句';
      if (!goodTime(row?.start) || !goodTime(row?.end)) invalid(tag + '的时间无效。');
      const start = ms(row.start),
        end = ms(row.end);
      if (end > ms(duration)) invalid(tag + '超出视频时长，请缩短或调整位置。');
      if (end - start < MIN_MS) invalid(tag + '的结束时间应比开始时间至少晚 0.04 秒。');
      if (start < previous) invalid(tag + '与上一句重叠或顺序有误。');
      const raw = typeof row.text === 'string' ? row.text.replace(/\r\n/g, '\n') : row.text;
      if (typeof raw !== 'string' || badChars.test(raw)) invalid(tag + '包含不支持的字符，请使用纯文本。');
      const text = raw.trim();
      if (!text || [...text].length > 120) invalid(tag + '需包含 1 至 120 个字符。');
      if (text.split('\n').length > 2) invalid(tag + '最多显示两行。');
      previous = end;
      return { start: start / 1000, end: end / 1000, text };
    });
  }

  function extension(ext) {
    return String(ext || '')
      .trim()
      .toLowerCase()
      .replace(/^\./, '');
  }
  function seconds(hours, minutes, sec, part = '') {
    return Number(hours) * 3600 + Number(minutes) * 60 + Number(sec) + Number(part.padEnd(3, '0')) / 1000;
  }
  function clock(token, vtt, tag) {
    const m = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)([,.])(\d{1,3})$/.exec(token);
    if (!m || (vtt ? m[4] !== '.' || m[5].length !== 3 : m[1] === undefined)) invalid(tag + '的时间码无效。');
    return seconds(m[1] || 0, m[2], m[3], m[5]);
  }
  function blocks(raw, vtt) {
    const parts = raw.split(/\n(?:[ \t]*\n)+/);
    if (vtt && !/^WEBVTT(?:[ \t][^\n]*)?$/.test(parts.shift()))
      invalid('VTT 文件需以 WEBVTT 开头，标题后空一行。');
    const result = [];
    for (const part of parts) {
      if (vtt && /^NOTE(?:[ \t\n]|$)/.test(part)) continue;
      const lines = part.split('\n');
      const tag = '第 ' + (result.length + 1) + ' 句';
      if (!lines[0].includes('-->') && (vtt || numeric.test(lines[0].trim()))) lines.shift();
      const range = /^(\S+)[ \t]+-->[ \t]+(\S+)$/.exec(lines.shift()?.trim());
      if (!range) invalid(tag + '的时间轴格式无效，请使用纯文本字幕并检查空行。');
      if (lines.some((line) => /^\s*\d+:\S+\s*-->/.test(line))) invalid(tag + '后缺少分隔空行。');
      let text = lines.join('\n');
      if (vtt) text = text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
      result.push({ start: clock(range[1], vtt, tag), end: clock(range[2], vtt, tag), text });
    }
    return result;
  }

  function lyrics(raw, duration) {
    // Multiple timestamps on one lyric are repeats. Expand them before inferring ends.
    const marks = [];
    let previous = -1;
    for (const [index, line] of raw.split('\n').entries()) {
      const tag = 'LRC 第 ' + (index + 1) + ' 行';
      let rest = line.trim();
      if (!rest || /^\[(?:ar|al|ti|au|by|re|ve|length|tool|la|id|artist|title):[^\]]*\]$/i.test(rest))
        continue;
      if (/^\[offset:[+-]?0+\]$/i.test(rest)) continue;
      if (/^\[offset:/i.test(rest)) invalid(tag + '含偏移量，请将偏移量先应用到时间标签。');
      const times = [];
      for (;;) {
        const m = lrcMark.exec(rest);
        if (!m) break;
        const time = ms(seconds(0, m[1], m[2], m[3]));
        if (time < (times.at(-1) ?? previous)) invalid(tag + '时间标签顺序有误。');
        if (time > ms(duration)) invalid(tag + '超出视频时长。');
        times.push(time);
        if (marks.length + times.length > LIMIT * 2) invalid('LRC 时间标签过多，请检查字幕文件。');
        rest = rest.slice(m[0].length);
      }
      if (!times.length) invalid(tag + '缺少有效的时间标签。');
      previous = times[0];
      for (const time of times) marks.push({ time, text: rest });
    }
    marks.sort((a, b) => a.time - b.time);
    const result = [];
    for (const [i, mark] of marks.entries()) {
      // Empty timed lines are explicit lyric-off markers, not missing captions.
      if (!mark.text.trim()) continue;
      const next = marks[i + 1];
      result.push({ start: mark.time / 1000, end: next ? next.time / 1000 : duration, text: mark.text });
    }
    return result;
  }

  function parse(raw, ext, duration) {
    const fmt = extension(ext);
    if (typeof raw !== 'string' || !raw.trim()) invalid('字幕文件为空。');
    if (!['srt', 'vtt', 'lrc'].includes(fmt)) invalid('请导入 SRT、VTT 或 LRC 纯文本文件。');
    if (!goodTime(duration) || duration <= 0) invalid('视频时长无效。');
    if (raw.length > 256 * 1024) invalid('字幕文件过大，最多可保留 200 句。');
    const source = raw
      .replace(/^\uFEFF/, '')
      .replace(/\r\n?/g, '\n')
      .trim();
    if (badChars.test(source.replace(/\t/g, ''))) invalid('字幕文件含有不支持的控制字符。');
    const rows = fmt === 'lrc' ? lyrics(source, duration) : blocks(source, fmt === 'vtt');
    if (!rows.length) invalid('没有找到带时间的字幕。');
    return validate(rows, duration);
  }

  function stamp(time, fmt) {
    const n = ms(time);
    const pad = (value) => String(value).padStart(2, '0');
    const s = pad(Math.floor(n / 1000) % 60),
      f = String(n % 1000).padStart(3, '0');
    const minutes = Math.floor(n / 60000);
    if (fmt === 'lrc') return '[' + pad(minutes) + ':' + s + '.' + f + ']';
    return (
      pad(Math.floor(minutes / 60)) + ':' + pad(minutes % 60) + ':' + s + (fmt === 'srt' ? ',' : '.') + f
    );
  }
  function format(rows, ext) {
    const fmt = extension(ext);
    if (!['srt', 'vtt', 'lrc', 'txt'].includes(fmt)) invalid('请选择 SRT、VTT、LRC 或 TXT 格式。');
    const cues = validate(rows, Array.isArray(rows) && rows.length ? rows.at(-1)?.end : 1);
    if (fmt === 'txt') return cues.map((c) => c.text + '\n').join('');
    if (fmt === 'lrc')
      return cues
        .map((c, i) => {
          const off = cues[i + 1]?.start === c.end ? '' : '\n' + stamp(c.end, fmt);
          // A leading time-like literal must not become a second LRC timestamp.
          const safe = lrcMark.test(c.text) ? ' ' : '';
          return stamp(c.start, fmt) + safe + c.text.replace(/\n/g, ' ') + off + '\n';
        })
        .join('');
    const vtt = fmt === 'vtt';
    return (
      (vtt ? 'WEBVTT\n\n' : '') +
      cues
        .map((c, i) => {
          const text = vtt
            ? c.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            : c.text;
          return (vtt ? '' : i + 1 + '\n') + stamp(c.start, fmt) + ' --> ' + stamp(c.end, fmt) + '\n' + text;
        })
        .join('\n\n') +
      '\n'
    );
  }

  function getRow(cues, index) {
    if (!Number.isInteger(index) || index < 0 || index >= cues.length) invalid('请选择要编辑的字幕。');
    return cues[index];
  }
  const segmenter =
    typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'grapheme' }) : null;
  function glyphs(text) {
    return segmenter ? Array.from(segmenter.segment(text), (v) => v.segment) : Array.from(text);
  }
  function split(rows, index, playhead, caret, duration) {
    const cues = validate(rows, duration);
    const { start, end, text } = getRow(cues, index);
    if (!goodTime(playhead) || ms(playhead) - ms(start) < MIN_MS || ms(end) - ms(playhead) < MIN_MS)
      invalid('请把播放头移到句中，前后各留至少 0.04 秒。');
    const letters = glyphs(text);
    const explicit = caret != null && caret !== 0 && caret !== text.length;
    const position = (playhead - start) / (end - start);
    let cut = -1,
      offset = 0,
      best = Infinity;
    for (let i = 1; i < letters.length; i++) {
      const a = letters[i - 1],
        b = letters[i];
      offset += a.length;
      if (explicit && caret !== offset) continue;
      if (!text.slice(0, offset).trim() || !text.slice(offset).trim()) continue;
      let score = Math.abs(i / letters.length - position);
      if (a === '\n' || b === '\n') score -= 0.28;
      else if (punctuation.test(a)) score -= 0.18;
      else if (/\s/u.test(a + b)) score -= 0.12;
      if (punctuation.test(b) || /^[a-zA-Z0-9]{2}$/.test(a + b)) score += 0.45;
      // Common music terms are ambiguous in the browser's general-purpose Chinese tokenizer.
      if (
        /^(副歌|主歌|鼓声|前奏|尾奏|间奏|和弦|旋律|钢琴|配乐|重唱|音色|伴奏|节拍|歌词|人声|分轨|字幕)$/.test(
          a + b
        )
      )
        score += 0.35;
      if (score < best) {
        cut = offset;
        best = score;
      }
    }
    if (cut < 0) invalid('请把文字光标放在两个完整字符之间。');
    const mid = ms(playhead) / 1000;
    cues.splice(
      index,
      1,
      { start, end: mid, text: text.slice(0, cut) },
      { start: mid, end, text: text.slice(cut) }
    );
    return validate(cues, duration);
  }
  function merge(rows, index, duration) {
    const cues = validate(rows, duration);
    const a = getRow(cues, index),
      b = cues[index + 1];
    if (!b) invalid('当前已是最后一句。');
    const space = /[A-Za-z0-9,.!?]$/.test(a.text) && /^[A-Za-z0-9]/.test(b.text) ? ' ' : '';
    cues.splice(index, 2, { start: a.start, end: b.end, text: a.text + space + b.text });
    return validate(cues, duration);
  }
  // A known script can repair transcription errors without re-timing a repeated chorus.
  function proofread(rows, raw, duration) {
    const original = validate(rows, duration);
    if (typeof raw !== 'string' || !raw.trim()) invalid('请先贴入校对原稿。');
    const lines = raw.replace(/\r\n?/g, '\n').trim().split('\n');
    if (lines.length !== original.length || lines.some((line) => !line.trim()))
      invalid('现有 ' + original.length + ' 句字幕，请按顺序每句填一行，去掉空行。');
    return validate(
      original.map((r, i) => ({ ...r, text: lines[i] })),
      duration
    );
  }
  function warnings(row) {
    const result = [];
    const width = (line) => glyphs(line).reduce((n, c) => n + (/^[\x00-\x7f]$/u.test(c) ? 0.5 : 1), 0);
    const text = String(row?.text || '');
    if (width(text.replace(/\s/g, '')) > 9 * (row.end - row.start))
      result.push('阅读偏快，可延长显示时间或拆句。');
    if (text.split('\n').some((line) => width(line) > 16)) result.push('单行偏长，建议在停顿处换行。');
    return result;
  }
  globalThis.ScoreCaptions = Object.freeze({ parse, validate, format, split, merge, warnings, proofread });
})();
