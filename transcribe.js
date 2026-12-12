/* transcribe.js — نسمع الفيديو جوه المتصفح ونطلع منه صوت جاهز للإرسال. */

export const MAX_SECONDS = 120;

/* الملف ← Float32 أحادي عند 16kHz */
export async function audioFromFile(file, onProgress){
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) throw new Error('المتصفح ده مش بيدعم قراءة الصوت');
  const ac = new AC();
  let buf = null;
  try {
    const ab = await file.arrayBuffer();
    buf = await ac.decodeAudioData(ab.slice(0));
  } catch (e) { buf = null; }
  if (!buf) buf = await captureRealtime(file, ac, onProgress);
  if (!buf || !buf.length) throw new Error('مش لاقي صوت في الفيديو ده');
  if (buf.duration > MAX_SECONDS + 0.5) throw new Error('الفيديو طويل، جرّب مقطع أقصر من دقيقتين');
  const mono = toMono16k(buf);
  try { ac.close(); } catch (e) {}
  return mono;
}

/* لو المتصفح مش عارف يفك الملف مباشرة: نسمعه بالزمن الحقيقي وناخد الصوت */
async function captureRealtime(file, ac, onProgress){
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.src = url; v.playsInline = true; v.preload = 'auto'; v.muted = false; v.volume = 0;
  try {
    await new Promise((res, rej) => {
      v.onloadedmetadata = res;
      v.onerror = () => rej(new Error('صيغة الفيديو مش مدعومة في المتصفح ده'));
      setTimeout(() => rej(new Error('الفيديو واخد وقت طويل في التحميل')), 20000);
    });
    if (v.duration > MAX_SECONDS + 0.5) throw new Error('الفيديو طويل، جرّب مقطع أقصر من دقيقتين');
    const src = ac.createMediaElementSource(v);
    const sp = ac.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    sp.onaudioprocess = e => {
      chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      if (onProgress) onProgress(Math.min(1, (v.currentTime || 0) / Math.max(0.1, v.duration || 1)));
    };
    const mute = ac.createGain();
    mute.gain.value = 0;
    src.connect(sp); sp.connect(mute); mute.connect(ac.destination);
    await ac.resume();
    await v.play();
    await new Promise(res => { v.onended = res; });
    sp.disconnect(); src.disconnect();
    let n = 0;
    for (const c of chunks) n += c.length;
    if (!n) return null;
    const out = new Float32Array(n);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    const ab = ac.createBuffer(1, n, ac.sampleRate);
    ab.copyToChannel(out, 0);
    return ab;
  } finally {
    try { v.pause(); } catch (e) {}
    URL.revokeObjectURL(url);
  }
}

function toMono16k(buf){
  const ch = buf.numberOfChannels;
  const src = buf.getChannelData(0);
  let mono = src;
  if (ch > 1) {
    mono = new Float32Array(src.length);
    for (let c = 0; c < ch; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < d.length; i++) mono[i] += d[i] / ch;
    }
  }
  const target = 16000;
  if (buf.sampleRate === target) return mono;
  const ratio = buf.sampleRate / target;
  const n = Math.floor(mono.length / ratio);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * ratio, i0 = Math.floor(p), i1 = Math.min(mono.length - 1, i0 + 1), w = p - i0;
    out[i] = mono[i0] * (1 - w) + mono[i1] * w;
  }
  return out;
}

export function wavBase64(f32, sr = 16000){
  const n = f32.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const dv = new DataView(buf);
  const ws = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); ws(8, 'WAVE');
  ws(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, sr, true); dv.setUint32(28, sr * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  ws(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, f32[i]));
    dv.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  const bytes = new Uint8Array(buf);
  let s = '';
  const C = 0x8000;
  for (let i = 0; i < bytes.length; i += C) s += String.fromCharCode.apply(null, bytes.subarray(i, i + C));
  return btoa(s);
}
