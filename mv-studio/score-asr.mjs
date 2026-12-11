const MODEL = 'qwen-audio-3.1-asr-flash';
const MAX_SECONDS = 60;
const BYTES_PER_SECOND = 16000 * 2;
const UNKNOWN_SIZE = 0xffffffff; // ffmpeg's non-seekable WAV output

function failure(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

export function inspectWav(wav, duration) {
  function invalid() {
    throw failure(400, 'ASR_INVALID_WAV', '请提供有效的 16 kHz 单声道 PCM16 WAV 音频。');
  }
  function tooLong() {
    throw failure(413, 'ASR_TOO_LONG', '单次语音识别最多支持 60 秒。');
  }
  if (!Number.isFinite(duration) || duration <= 0) invalid();
  if (duration > MAX_SECONDS) tooLong();
  if (!Buffer.isBuffer(wav) || wav.length < 44) invalid();
  if (wav.length > MAX_SECONDS * BYTES_PER_SECOND + 65536) tooLong();
  const id = (offset) => wav.toString('latin1', offset, offset + 4);
  if (id(0) !== 'RIFF' || id(8) !== 'WAVE') invalid();
  const size = wav.readUInt32LE(4);
  if (size !== UNKNOWN_SIZE && size + 8 !== wav.length) invalid();

  let audio,
    format = false;
  for (let i = 12; i < wav.length; ) {
    if (i + 8 > wav.length) invalid();
    const tag = id(i);
    const start = i + 8;
    let length = wav.readUInt32LE(i + 4);
    if (tag === 'data' && length === UNKNOWN_SIZE && size === UNKNOWN_SIZE) length = wav.length - start;
    const end = start + length;
    i = end + (length & 1);
    if (i > wav.length) invalid();
    if (tag === 'fmt ') {
      if (
        format ||
        length < 16 ||
        wav.readUInt16LE(start) !== 1 ||
        wav.readUInt16LE(start + 2) !== 1 ||
        wav.readUInt32LE(start + 4) !== 16000 ||
        wav.readUInt32LE(start + 8) !== BYTES_PER_SECOND ||
        wav.readUInt16LE(start + 12) !== 2 ||
        wav.readUInt16LE(start + 14) !== 16
      )
        invalid();
      format = true;
    }
    if (tag === 'data') {
      if (!format || audio || !length || length % 2) invalid();
      audio = wav.subarray(start, end);
    }
  }
  if (!audio) invalid();
  const seconds = audio.length / BYTES_PER_SECOND;
  if (seconds > MAX_SECONDS) tooLong();
  return { seconds: Math.min(seconds, duration), silent: !audio.some((byte) => byte !== 0) };
}

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function timedSentence(sentence, duration) {
  if (!sentence || sentence.sentence_end === false) return;
  const words = Array.isArray(sentence.words) ? sentence.words.filter((w) => w && w.fixed !== false) : [];
  const text =
    clean(sentence.text) ||
    words
      .map((w) => clean(w.text) + clean(w.punctuation))
      .join('')
      .trim();
  const begin = sentence.begin_time ?? words[0]?.begin_time;
  const finish = sentence.end_time ?? words.at(-1)?.end_time;
  if (!text || !Number.isFinite(begin) || !Number.isFinite(finish)) return;
  const start = Math.max(0, begin / 1000);
  const end = Math.min(duration, finish / 1000);
  if (end > start) return { start, end, text };
}

// A provider "sentence" may span several spoken lines. Keep its exact text
// and only split when fixed word timestamps cover the entire utterance.
function splitCaption(sentence, duration) {
  const full = timedSentence(sentence, duration);
  if (!full) return [];
  const words = sentence.words;
  if (!Array.isArray(words) || words.length < 2) return [full];
  const pieces = [];
  let start = 0,
    offset = 0;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (
      !word ||
      word.fixed === false ||
      !Number.isFinite(word.begin_time) ||
      !Number.isFinite(word.end_time) ||
      word.end_time <= word.begin_time ||
      word.begin_time < 0 ||
      word.begin_time < words[i - 1]?.end_time
    )
      return [full];
    const token = clean(word.text) + clean(word.punctuation);
    if (!token) return [full];
    while (/\s/u.test(full.text.charAt(offset))) offset++;
    if (!full.text.startsWith(token, offset)) return [full];
    offset += token.length;
    const next = words[i + 1];
    const gap = next?.begin_time - word.end_time;
    const longEnough = word.end_time - words[start].begin_time >= 3800;
    if (
      i === words.length - 1 ||
      gap >= 650 ||
      /[。！？!?]$/u.test(token) ||
      (longEnough && /[，,；;]$/u.test(token))
    ) {
      const slice = words.slice(start, i + 1);
      const part = timedSentence(
        { text: full.text.slice(pieces.at(-1)?.offset || 0, offset), words: slice },
        duration
      );
      if (!part) return [full];
      pieces.push({ part, offset });
      start = i + 1;
    }
  }
  if (offset !== full.text.length || pieces.length < 2) return [full];
  return pieces.map((v) => v.part);
}

// A non-streaming response can include only the last sentence. Collect final
// timestamps from SSE events without requesting speaker identification.
function parseEvents(raw) {
  if (typeof raw !== 'string') return [raw];
  if (raw.trimStart().startsWith('{')) return [JSON.parse(raw)];
  const events = [];
  for (const frame of raw.split(/\r?\n\r?\n/)) {
    const data = frame
      .split(/\r?\n/)
      .filter((s) => s.startsWith('data:'))
      .map((s) => s.slice(5).trimStart())
      .join('\n')
      .trim();
    if (data && data !== '[DONE]') events.push(JSON.parse(data));
  }
  return events;
}

function transcript(raw, duration) {
  let full = '',
    valid = false;
  const byTime = new Map();
  for (const event of parseEvents(raw)) {
    if (!event || event.code || event.error || event.output?.code) throw new Error();
    const outer = event.output;
    const inner = outer?.output;
    for (const output of [inner, outer]) {
      if (!output) continue;
      if (output.code || output.error) throw new Error();
      if (typeof output.text === 'string' || Array.isArray(output.sentences) || output.sentence) valid = true;
      const sentences = Array.isArray(output.sentences) ? output.sentences : [];
      for (const sentence of [...sentences, output.sentence]) {
        for (const segment of splitCaption(sentence, duration)) byTime.set(segment.start, segment);
      }
    }
    // This field is cumulative, not a delta. Never concatenate SSE snapshots.
    full = clean(outer?.text) || clean(inner?.text) || full;
  }
  if (!valid) throw new Error();
  const segments = [...byTime.values()].sort((a, b) => a.start - b.start);
  for (let i = 1; i < segments.length; i++) {
    segments[i - 1].end = Math.min(segments[i - 1].end, segments[i].start);
  }
  return { text: full || segments.map((s) => s.text).join(''), segments, model: MODEL };
}

export function createScoreAsr({ key, workspace = '', fetchImpl = fetch }) {
  if (
    typeof workspace !== 'string' ||
    (workspace !== '' && !/^(?:ws|llm)-[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(workspace)) ||
    workspace.length > 63
  ) {
    throw failure(400, 'ASR_WORKSPACE', '百炼业务空间 ID 格式不正确。');
  }
  const host = workspace ? workspace + '.cn-beijing.maas.aliyuncs.com' : 'dashscope.aliyuncs.com';
  const url = 'https://' + host + '/api/v1/services/aigc/multimodal-generation/generation';

  async function transcribe(wavBuffer, durationSeconds) {
    const { seconds, silent } = inspectWav(wavBuffer, durationSeconds);
    if (silent) return { text: '', segments: [], model: MODEL };
    if (typeof key !== 'string' || !key.trim() || /[\r\n]/.test(key)) {
      throw failure(503, 'ASR_NOT_CONFIGURED', '请先配置百炼 API Key。');
    }
    const data = 'data:audio/wav;base64,' + wavBuffer.toString('base64');
    const signal = AbortSignal.timeout(45000);
    let confirmed = false;
    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        redirect: 'error',
        signal,
        headers: {
          Authorization: 'Bearer ' + key.trim(),
          'Content-Type': 'application/json',
          'X-DashScope-SSE': 'enable',
        },
        body: JSON.stringify({
          model: MODEL,
          input: { messages: [{ role: 'user', content: [{ type: 'input_audio', input_audio: { data } }] }] },
          parameters: { format: 'wav', sample_rate: '16000' },
        }),
      });
      confirmed = !response.redirected && response.status < 500;
      if (!response.ok || response.redirected) throw new Error();
      let raw;
      if (response.body) {
        const parts = [];
        let total = 0;
        for await (const part of response.body) {
          total += part.byteLength;
          if (total > 8_000_000) throw new Error();
          parts.push(part);
        }
        raw = Buffer.concat(parts).toString('utf8');
      } else raw = typeof response.text === 'function' ? await response.text() : await response.json();
      return transcript(raw, seconds);
    } catch (err) {
      if (signal.aborted || err?.name === 'TimeoutError' || err?.name === 'AbortError') {
        throw Object.assign(failure(504, 'ASR_TIMEOUT', '转写超时，请先核对本次用量。'), { uncertain: true });
      }
      throw Object.assign(failure(502, 'ASR_UPSTREAM', '语音识别未完成，请核对百炼配置和本次用量。'), {
        uncertain: !confirmed,
      });
    }
  }
  return { transcribe };
}
