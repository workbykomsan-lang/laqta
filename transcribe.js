/* transcribe.js — نسمع الفيديو جوه المتصفح ونطلع منه صوت جاهز للإرسال. */

export const MAX_SECONDS = 150;      // أقصى طول فيديو نقبله
export const CHUNK_SECONDS = 45;     // كل طلب تفريغ بياخد 45 ثانية صوت

/* بنسجّل أي مسار نجح، عشان نقدر نقوله للعميل وللتشخيص */
export const trace = { path: '' };

/* الملف ← Float32 أحادي عند 16kHz */
export async function audioFromFile(file, onProgress, onStage){
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) throw new Error('المتصفح ده مش بيدعم قراءة الصوت');
  const ac = new AC();
  let buf = null;
  // الملفات الكبيرة على الموبايل بتبقى تقيلة في الذاكرة، فبنسمعها بالزمن الحقيقي بدل ما نقراها كلها
  const big = file.size > 45 * 1048576;
  if (!big) {
    try {
      trace.path = 'decode';
      const ab = await file.arrayBuffer();
      buf = await Promise.race([
        ac.decodeAudioData(ab.slice(0)),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 15000)),
      ]);
    } catch (e) { buf = null; }
  }
  // المسار ٢: نسجّل الصوت من عنصر الفيديو بـ MediaRecorder (بيفك بصيغة الجهاز نفسه)
  if (!buf) {
    try {
      trace.path = 'recorder';
      const rec = await captureWithRecorder(file, onStage);
      if (rec && rec.length) buf = rec; else trace.path = '';
    } catch (e) { buf = null; }
  }
  // المسار ٣: نسمعه بالزمن الحقيقي عبر WebAudio
  if (!buf) { trace.path = 'realtime'; buf = await captureRealtime(file, ac, onProgress, onStage); }
  if (!buf || !buf.length) throw new Error('مش لاقي صوت في الفيديو ده. جرّب مقطع تاني فيه كلام واضح.');
  if (buf.duration > MAX_SECONDS + 0.5) throw new Error('الفيديو طويل، جرّب مقطع أقصر من دقيقتين ونص');
  const mono = toMono16k(buf);
  try { ac.close(); } catch (e) {}
  return mono;
}

/* بفك صوت الملف كامل ونرجّعه كـ AudioBuffer — بنستخدمه في التصدير
   عشان الصوت يبقى من نفس الملف بالظبط، من غير أي تأخير تشغيل. */
export async function decodeClipAudio(file, onProgress){
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC || !file) return null;
  const ac = new AC();
  try {
    // قراية حقيقية للبايتات: بنقيس اللي اتقرا فعلاً بدل ما نفترض
    const ab = await new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onprogress = e => { if (onProgress && e.lengthComputable) onProgress(Math.min(1, e.loaded / e.total)); };
      fr.onload = () => res(fr.result);
      fr.onerror = () => rej(fr.error || new Error('read failed'));
      fr.readAsArrayBuffer(file);
    });
    const buf = await ac.decodeAudioData(ab.slice(0));
    return { buf, sr: buf.sampleRate };
  } catch (e) { return null; }
  finally { try { ac.close(); } catch (e) {} }
}

/* المسار ٢: MediaRecorder بياخد مسار الصوت من الفيديو اللي بيتشغّل،
   وبيفك بصيغة الجهاز (بيدعم أكتر من WebAudio في الموبايلات). */
async function captureWithRecorder(file, onStage){
  if (typeof MediaRecorder === 'undefined') return null;
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.src = url; v.playsInline = true; v.preload = 'auto'; v.muted = false;
  v.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0.01';
  document.body.appendChild(v);
  let rec = null;
  try {
    if (onStage) onStage('load');
    await new Promise((res, rej) => {
      let done = false;
      const finish = (fn, arg) => { if (!done) { done = true; clearTimeout(t); fn(arg); } };
      v.onloadedmetadata = () => finish(res);
      v.onerror = () => finish(rej, new Error('مش قادر أفتح الفيديو'));
      const t = setTimeout(() => finish(rej, new Error('الملف واخد وقت طويل')), 60000);
    });
    if (!isFinite(v.duration) || !v.duration) return null;
    const stream = (v.captureStream ? v.captureStream() : (v.mozCaptureStream ? v.mozCaptureStream() : null));
    if (!stream) return null;
    const at = stream.getAudioTracks()[0];
    if (!at) return null;
    const only = new MediaStream([at]);
    const mimes = ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
    const mime = mimes.find(m => { try { return MediaRecorder.isTypeSupported(m); } catch (e) { return false; } });
    if (!mime) return null;
    const chunks = [];
    rec = new MediaRecorder(only, { mimeType: mime, audioBitsPerSecond: 96000 });
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    const stopped = new Promise(r => { rec.onstop = r; });
    rec.start(250);
    if (onStage) onStage('listen', v.duration);
    await v.play();
    await Promise.race([
      new Promise(res => { v.onended = res; }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('وقفنا التسجيل')), (v.duration + 25) * 1000)),
    ]).catch(() => {});
    try { if (rec.state !== 'inactive') rec.stop(); } catch (e) {}
    await stopped;
    if (!chunks.length) return null;
    const blob = new Blob(chunks, { type: mime });
    const AC = window.AudioContext || window.webkitAudioContext;
    const ac2 = new AC();
    const ab = await blob.arrayBuffer();
    const buf = await ac2.decodeAudioData(ab);
    try { ac2.close(); } catch (e) {}
    return buf;
  } finally {
    try { if (rec && rec.state !== 'inactive') rec.stop(); } catch (e) {}
    try { v.pause(); } catch (e) {}
    try { v.remove(); } catch (e) {}
    URL.revokeObjectURL(url);
  }
}

/* لو المتصفح مش عارف يفك الملف مباشرة: نسمعه بالزمن الحقيقي وناخد الصوت.
   الموبايلات بطيئة في تحميل فيديو الكاميرا، فالانتظار هنا طويل ومتناسب مع طول المقطع. */
async function captureRealtime(file, ac, onProgress, onStage){
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.src = url; v.playsInline = true; v.preload = 'auto'; v.muted = false;
  try {
    if (onStage) onStage('load');
    await new Promise((res, rej) => {
      let done = false;
      const finish = (fn, arg) => { if (!done) { done = true; clearInterval(tick); fn(arg); } };
      v.onloadedmetadata = () => finish(res);
      v.onerror = () => finish(rej, new Error('المتصفح مش قادر يقرا الفيديو ده. جرّب صيغة MP4، أو صوّر مقطع أقصر.'));
      let waited = 0;
      const tick = setInterval(() => {
        waited += 1;
        if (onProgress) onProgress(0, 'load', waited);
        if (waited >= 90) finish(rej, new Error('الملف واخد وقت طويل في التحميل ومقدرناش نقراه. جرّب مقطع أصغر أو صيغة MP4.'));
      }, 1000);
    });

    if (!isFinite(v.duration) || !v.duration) throw new Error('مش قادر أقرا مدة الفيديو ده. جرّب صيغة MP4.');
    if (v.duration > MAX_SECONDS + 0.5) throw new Error('الفيديو طويل (' + Math.round(v.duration) + ' ثانية). جرّب مقطع أقصر من دقيقتين ونص.');
    if (onStage) onStage('listen', v.duration);

    const src = ac.createMediaElementSource(v);
    const sp = ac.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    sp.onaudioprocess = e => {
      chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      if (onProgress) onProgress(Math.min(1, (v.currentTime || 0) / Math.max(0.1, v.duration || 1)), 'listen');
    };
    const mute = ac.createGain();
    mute.gain.value = 0;
    src.connect(sp); sp.connect(mute); mute.connect(ac.destination);
    try { await ac.resume(); } catch (e) {}
    await v.play();

    const ceiling = (v.duration + 20) * 1000;
    await Promise.race([
      new Promise(res => { v.onended = res; }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('وقفنا السمع بعد ' + Math.round(ceiling / 1000) + ' ثانية. جرّب مقطع أقصر أو صيغة MP4.')), ceiling)),
    ]);
    sp.disconnect(); src.disconnect();

    let n = 0;
    for (const c of chunks) n += c.length;
    if (!n) throw new Error('الفيديو ده مفيهوش مسار صوت. صوّر مقطع فيه كلام.');
    const out = new Float32Array(n);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    // لو الصوت كله ساكت تقريبًا، يبقى مفيش كلام يتسمع
    let peak = 0;
    for (let i = 0; i < out.length; i += 97) { const a = Math.abs(out[i]); if (a > peak) peak = a; }
    if (peak < 0.01) throw new Error('الصوت في الفيديو ده ضعيف أو ساكت. اتكلم أقرب للموبايل وجرّب تاني.');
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

/* يسجّل صوت فيديو موجود في الصفحة (الفيديو اللي اتحمّل خلاص) */
export async function captureFromVideoElement(v, onProgress, startAt = 0){
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC || !v) return null;
  // بنسجّل من نسخة من العنصر: لو ربطنا الـ WebAudio بالعنصر الأصلي،
  // الفيديو بيفضل واقف بعدها ومبيترسمش في التصدير.
  let el = v;
  try {
    const c = v.cloneNode(true);
    c.muted = false; c.volume = 1; c.playsInline = true; c.preload = 'auto';
    c.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
    document.body.appendChild(c);
    el = c;
  } catch (e) { el = v; }
  const ac = new AC();
  try {
    const src = ac.createMediaElementSource(el);
    const sp = ac.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    sp.onaudioprocess = e => {
      chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      if (onProgress) onProgress(Math.min(1, (el.currentTime || 0) / Math.max(0.1, el.duration || 1)));
    };
    const mute = ac.createGain();
    mute.gain.value = 0;
    src.connect(sp); sp.connect(mute); mute.connect(ac.destination);
    // عنصر الفيديو في الصفحة مكتوم، والمكتوم بيطلع سكوت للـ WebAudio — بنفكّه لحظة التسجيل
    const wasMuted = el.muted;
    const wasVol = el.volume;
    try { el.muted = false; el.volume = 1; } catch (e) {}
    try { await ac.resume(); } catch (e) {}
    try { el.currentTime = Math.max(0, Number(startAt) || 0); } catch (e) {}
    await el.play();
    await Promise.race([
      new Promise(res => { el.onended = res; }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ((el.duration || 30) + 20) * 1000)),
    ]).catch(() => {});
    sp.disconnect(); src.disconnect();
    try { el.muted = wasMuted; el.volume = wasVol; } catch (e) {}
    let n = 0;
    for (const c of chunks) n += c.length;
    if (!n) return null;
    const out = new Float32Array(n);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    return { pcm: out, sr: ac.sampleRate };
  } finally {
    try { el.pause(); } catch (e) {}
    if (el !== v) { try { el.remove(); } catch (e) {} }
    try { await ac.close(); } catch (e) {}
  }
}

/* فيديو المتصفح مش قادر يرسمه (زي HEVC) لكنه بيعرف يشغّله؟
   بنعيد تسجيله من الستريم لصيغة المتصفح يقدر يرسمها. */
export async function reencodeClip(v, onProgress){
  if (!v || typeof v.captureStream !== 'function' || typeof MediaRecorder === 'undefined') return null;
  let stream = null;
  try { stream = v.captureStream(30); } catch (e) { return null; }
  if (!stream || !stream.getVideoTracks().length) return null;

  let ac = null;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) {
      ac = new AC();
      const src = ac.createMediaElementSource(v);
      const dest = ac.createMediaStreamDestination();
      src.connect(dest);
      const at = dest.stream.getAudioTracks()[0];
      if (at) stream.addTrack(at);
      v.muted = false;
      try { v.volume = 1; } catch (e) {}
      await ac.resume();
    }
  } catch (e) { ac = null; }

  const mimes = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];
  const mime = mimes.find(m => { try { return MediaRecorder.isTypeSupported(m); } catch (e) { return false; } }) || '';
  if (!mime) { try { ac && ac.close(); } catch (e) {} return null; }

  const chunks = [];
  let rec;
  try {
    rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6000000 });
  } catch (e) { try { ac && ac.close(); } catch (e2) {} return null; }
  rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
  const stopped = new Promise(r => { rec.onstop = r; });
  rec.start(250);
  try {
    try { v.currentTime = 0; } catch (e) {}
    await v.play();
    await Promise.race([
      new Promise(r => { v.onended = r; }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ((v.duration || 30) + 25) * 1000)),
    ]).catch(() => {});
  } finally {
    try { rec.stop(); } catch (e) {}
    await stopped;
    try { ac && ac.close(); } catch (e) {}
  }
  if (!chunks.length) return null;
  if (onProgress) onProgress(1);
  return new Blob(chunks, { type: mime.indexOf('mp4') > -1 ? 'video/mp4' : 'video/webm' });
}
