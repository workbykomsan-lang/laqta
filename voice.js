/* voice.js — الصوت: من PCM خام لكلام مقسّم على المشاهد، وبعده مسار صوت جاهز للـ MP4. */

/* base64 → Float32 عند 24kHz (الموديل بيرجّع 16-bit little-endian mono) */
export function pcmToFloat(b64){
  const bin = atob(b64);
  const n = bin.length >> 1;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++){
    let v = (bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8));
    if (v >= 0x8000) v -= 0x10000;
    out[i] = v / 32768;
  }
  return out;
}

/* لو رجع WAV بترويسة، نقصّها ونقرا الـ data chunk */
export function wavToFloat(bytes){
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (tag !== 'RIFF') return null;
  let off = 12, dataOff = -1, dataLen = 0, channels = 1;
  while (off + 8 <= bytes.length){
    const id = String.fromCharCode(bytes[off], bytes[off+1], bytes[off+2], bytes[off+3]);
    const len = dv.getUint32(off + 4, true);
    if (id === 'fmt '){ channels = dv.getUint16(off + 10, true); }
    if (id === 'data'){ dataOff = off + 8; dataLen = len; break; }
    off += 8 + len + (len & 1);
  }
  if (dataOff < 0) return null;
  const n = Math.floor(Math.min(dataLen, bytes.length - dataOff) / 2);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++){
    let v = dv.getInt16(dataOff + i * 2, true);
    out[i] = v / 32768;
  }
  return channels > 1 ? out.filter((_, i) => i % channels === 0) : out;
}

/* إزالة السكوت من الأول والآخر */
export function trimEdges(f32, sr, thresh = 0.012){
  const step = Math.max(1, Math.round(sr * 0.01));
  let a = 0, b = f32.length;
  for (let i = 0; i + step < f32.length; i += step){
    let s = 0;
    for (let j = 0; j < step; j++) s += f32[i + j] * f32[i + j];
    if (Math.sqrt(s / step) > thresh){ a = i; break; }
  }
  for (let i = f32.length - step; i > 0; i -= step){
    let s = 0;
    for (let j = 0; j < step && i + j < f32.length; j++) s += f32[i + j] * f32[i + j];
    if (Math.sqrt(s / step) > thresh){ b = Math.min(f32.length, i + step); break; }
  }
  return (b - a) > sr * 0.1 ? f32.subarray(a, b) : f32;
}

/* تقسيم الكلام على عدد المشاهد: بنلاقي أطول فترات السكوت ونقطّع عندها.
   لو مفيش سكوت كفاية، بنقسّم بالنسبة لطول نص كل مشهد. */
export function splitBySilence(f32, sr, n, weights){
  if (n <= 1) return [f32];
  const step = Math.max(1, Math.round(sr * 0.02));
  const frames = Math.floor(f32.length / step);
  const rms = new Float32Array(frames);
  let max = 0;
  for (let i = 0; i < frames; i++){
    let s = 0;
    for (let j = 0; j < step; j++){ const v = f32[i * step + j]; s += v * v; }
    rms[i] = Math.sqrt(s / step);
    if (rms[i] > max) max = rms[i];
  }
  const quiet = Math.max(0.006, max * 0.07);
  const minGap = Math.round(0.12 / 0.02);
  const runs = [];
  let i = 0;
  while (i < frames){
    if (rms[i] < quiet){
      let j = i;
      while (j < frames && rms[j] < quiet) j++;
      if (j - i >= minGap && i > 0 && j < frames) runs.push({ a: i, b: j, len: j - i });
      i = j;
    } else i++;
  }
  const fallback = () => {
    const total = f32.length;
    const w = (weights && weights.length === n) ? weights.map(x => Math.max(1, x)) : new Array(n).fill(1);
    const sum = w.reduce((x, y) => x + y, 0);
    const cuts = []; let acc = 0;
    for (let k = 0; k < n - 1; k++){ acc += w[k]; cuts.push(Math.round(total * acc / sum)); }
    return sliceAt(f32, cuts);
  };
  if (runs.length < n - 1) return fallback();
  const picked = runs.slice().sort((x, y) => y.len - x.len).slice(0, n - 1).sort((x, y) => x.a - y.a);
  const cuts = picked.map(r => Math.round((r.a + r.b) / 2 * step));
  for (let k = 1; k < cuts.length; k++) if (cuts[k] - cuts[k - 1] < sr * 0.25) return fallback();
  return sliceAt(f32, cuts);
}

function sliceAt(f32, cuts){
  const out = [];
  let prev = 0;
  for (const c of cuts){ out.push(f32.subarray(prev, c)); prev = c; }
  out.push(f32.subarray(prev));
  return out.map(seg => trimEdges(seg, 24000));
}

/* إعادة توقيت المشاهد على الكلام: كل مشهد يبدأ مع جملته، ومدة الريل = مدة الكلام */
export function retimeToVoice(spec, segs, lead = 0.35, tail = 0.3){
  const out = JSON.parse(JSON.stringify(spec));
  let t = 0;
  out.scenes.forEach((sc, i) => {
    const d = Math.max(0.9, (segs[i] ? segs[i].length / 24000 : 1.2) + tail);
    sc.t0 = t;
    sc.t1 = t + d;
    t += d;
  });
  out.meta.duration = Math.round(t * 1000) / 1000;
  return out;
}

/* بناء المسار الصوتي الكامل: صمت في الأول، وكل جملة في ميعاد مشهدها */
export function buildTrack(spec, segs, sr = 24000, lead = 0.35){
  const total = Math.ceil(spec.meta.duration * sr) + sr * 0.2;
  const buf = new Float32Array(total);
  spec.scenes.forEach((sc, i) => {
    const seg = segs[i];
    if (!seg) return;
    const at = Math.round((sc.t0 + lead) * sr);
    for (let j = 0; j < seg.length && at + j < total; j++) buf[at + j] = seg[j];
  });
  return buf;
}

/* ترميز المسار لـ AAC (الأنسب لـ MP4)، ولو مش متاح: Opus */
export async function encodeTrack(f32, sr = 24000){
  if (typeof window.AudioEncoder !== 'function') return null;
  const tryCfg = async (codec, rate, ch) => {
    try {
      const r = await window.AudioEncoder.isConfigSupported({ codec, sampleRate: rate, numberOfChannels: ch, bitrate: 64000 });
      return !!(r && r.supported);
    } catch (e) { return false; }
  };
  // AAC الأول (بيشتغل في كل المشغلات على الموبايل)، وأي معدل تشغيل يدعمه المتصفح
  const cands = [];
  for (const r of [48000, sr, 44100, 24000]) {
    if (cands.some(c => c.rate === r)) continue;
    cands.push({ codec: 'mp4a.40.2', rate: r, mux: 'aac' });
  }
  cands.push({ codec: 'opus', rate: 48000, mux: 'opus' });
  let codec = null, rate = null, muxCodec = null;
  for (const c of cands) {
    if (await tryCfg(c.codec, c.rate, 1)) { codec = c.codec; rate = c.rate; muxCodec = c.mux; break; }
  }
  if (!codec) return null;

  let pcm = f32;
  if (rate !== sr){
    const ratio = rate / sr;
    const n = Math.floor(f32.length * ratio);
    const rs = new Float32Array(n);
    for (let i = 0; i < n; i++){
      const p = i / ratio, i0 = Math.floor(p), i1 = Math.min(f32.length - 1, i0 + 1), w = p - i0;
      rs[i] = f32[i0] * (1 - w) + f32[i1] * w;
    }
    pcm = rs;
  }

  const chunks = [];
  let failure = null;
  const enc = new window.AudioEncoder({
    output: (chunk, meta) => chunks.push({ chunk, meta }),
    error: e => { failure = e; },
  });
  enc.configure({ codec, sampleRate: rate, numberOfChannels: 1, bitrate: 64000 });
  const CH = 2048;
  for (let off = 0; off < pcm.length; off += CH){
    const slice = pcm.subarray(off, Math.min(off + CH, pcm.length));
    const data = new Float32Array(slice.length);
    data.set(slice);
    const ad = new AudioData({
      format: 'f32-planar', sampleRate: rate, numberOfFrames: data.length, numberOfChannels: 1,
      timestamp: Math.round(off / rate * 1e6), data,
    });
    enc.encode(ad);
    ad.close();
    if (enc.encodeQueueSize > 20) await new Promise(r => setTimeout(r, 4));
  }
  await enc.flush();
  try { enc.close(); } catch (e) {}
  if (failure || !chunks.length) return null;
  return { codec: muxCodec, sampleRate: rate, numberOfChannels: 1, chunks };
}

/* WAV بسيط للاستماع السريع في المتصفح */
export function toWav(f32, sr = 24000){
  const n = f32.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const dv = new DataView(buf);
  const ws = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); ws(8, 'WAVE');
  ws(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, sr, true); dv.setUint32(28, sr * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  ws(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++){
    const v = Math.max(-1, Math.min(1, f32[i]));
    dv.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}
