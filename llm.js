/* llm.js — التحليل الذكي عن طريق وسيط على السيرفر.
   الصفحة مش شايفا أي مفتاح: بتبعت معرّف جهاز عشوائي بس، والوسيط هو اللي بيكلم الموديل.
   العميل مش بيكتب ولا بيشوف أي حاجة تقنية. */

import { normalize, VERSION, normVisual } from './spec.js?v=202612122200';
import { pcmToFloat, wavToFloat } from './voice.js?v=202612122200';

/* عنوان الخدمة في ثابت واحد هنا، ومش بيتعرض في أي مكان في الصفحة.
   ملاحظة صريحة: أي موقع ساكن لازم يكون فيه العنوان ده عشان يقدر يكلّم الخدمة،
   فأي حد يفتح الملف ده بيشوفه. اللي بيحمي المفتاح إنه مقفول على السيرفر، مش سرية العنوان. */
const SERVICE = 'https://laqta-proxy.meshokomsan1999.workers.dev';
const LS = 'laqta.device.v1';

/* معرّف جهاز عشوائي بيتعمل مرة واحدة ويتحفظ على المتصفح. مفيش أي بيانات شخصية فيه،
   ومفيش أي حاجة المستخدم بيكتبها. الغرض الوحيد: عدّ الطلبات لكل جهاز. */
export function deviceId(){
  try {
    let id = localStorage.getItem(LS);
    if (id && id.length >= 16) return id;
    const rnd = (crypto && crypto.randomUUID) ? crypto.randomUUID()
      : 'd-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
    id = rnd.replace(/-/g, '');
    localStorage.setItem(LS, id);
    return id;
  } catch (e) {
    return 'nostore-' + Math.random().toString(36).slice(2, 12);
  }
}

export const SCENE_TYPES = ['hook', 'line', 'list', 'stat', 'quote', 'cta'];
export const BG_KINDS = ['grid', 'dots', 'rays', 'solid'];

export function validateSpec(obj){
  if (!obj || typeof obj !== 'object') throw new Error('الرد مش كائن JSON');
  if (!Array.isArray(obj.scenes) || !obj.scenes.length) throw new Error('مفيش مشاهد في الرد');
  if (obj.scenes.length > 60) throw new Error('عدد المشاهد كبير جدًا (' + obj.scenes.length + ')');
  const scenes = [];
  obj.scenes.forEach((sc, i) => {
    const text = typeof sc.text === 'string' ? sc.text.trim() : '';
    if (!text) throw new Error('المشهد ' + (i + 1) + ' من غير نص');
    scenes.push({
      id: 's' + (i + 1),
      t0: Number(sc.t0) || 0,
      t1: Number(sc.t1) || 0,
      type: SCENE_TYPES.includes(sc.type) ? sc.type : 'line',
      bg: BG_KINDS.includes(sc.bg) ? sc.bg : 'grid',
      text,
      emphasis: Array.isArray(sc.emphasis)
        ? sc.emphasis.filter(w => typeof w === 'string' && text.includes(w)).slice(0, 3)
        : [],
      kicker: typeof sc.kicker === 'string' ? sc.kicker.slice(0, 12) : '',
      // لو الموديل رشّح شكل للمشهد بنقبله (اسم مفهوم أو ماركة أو واجهة)
      visual: normVisual(sc.visual),
    });
  });
  const out = JSON.parse(JSON.stringify(obj));
  out.scenes = scenes;
  if (!out.version) out.version = VERSION;
  return normalize(out);
}

/**
 * يبعت السكريبت للوسيط ويرجّع spec متحقق منه.
 * يرمي Error برسالة الخدمة نفسها لو فشل.
 */
export async function analyzeWithModel(script, opts = {}, timeoutMs = 60000){
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const dev = deviceId();
  const payload = JSON.stringify({ script: String(script), mood: opts.mood || 'bold', pace: opts.pace || 2.6 });
  let res, data;
  const post = (url, headers) => fetch(url, { method: 'POST', headers, signal: ctrl.signal, body: payload });
  try {
    // الطريقة الأساسية: معرّف الجهاز في هيدر
    res = await post(SERVICE + '/api/spec', { 'Content-Type': 'application/json', 'x-laqta-device': dev });
    data = await res.json().catch(() => null);
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('الخدمة اتأخرت أكتر من ' + Math.round(timeoutMs / 1000) + ' ثانية');
    // لو الهيدر اترفض في الـ preflight، نعيد مرة واحدة بالمعرّف في العنوان
    try {
      res = await post(SERVICE + '/api/spec?d=' + encodeURIComponent(dev), { 'Content-Type': 'application/json' });
      data = await res.json().catch(() => null);
    } catch (e2) {
      throw new Error('مش قادر أوصل للخدمة: ' + (e2 && e2.message ? e2.message : 'خطأ شبكة'));
    }
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const msg = data && data.error ? data.error : ('HTTP ' + res.status);
    if (res.status === 401) throw new Error('الخدمة مش جاهزة للحساب ده دلوقتي. (' + msg + ')');
    if (res.status === 403) throw new Error('الخدمة مش جاهزة للحساب ده دلوقتي. (' + msg + ')');
    if (res.status === 429) throw new Error(msg);
    throw new Error(msg);
  }
  if (!data || !data.spec) throw new Error('الخدمة رجّعت رد من غير مواصفات');
  const spec = validateSpec(data.spec);
  return { spec, provider: data.provider || 'gemini', model: data.model || '', used: data.used, cap: data.cap };
}

/**
 * يجيب صوت عربي للسكريبت من نفس الوسيط. بيرجّع { pcm: Float32Array, sr }.
 * المفتاح برضه على السيرفر: الصفحة بتبعت النص ومعرّف الجهاز بس.
 */
export async function synthVoice(text, opts = {}, timeoutMs = 60000){
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const dev = deviceId();
  const payload = JSON.stringify({
    text: String(text),
    voice: opts.voice || '',
    style: opts.style || '',
  });
  let res, data;
  const post = (url, headers) => fetch(url, { method: 'POST', headers, signal: ctrl.signal, body: payload });
  try {
    res = await post(SERVICE + '/api/tts', { 'Content-Type': 'application/json', 'x-laqta-device': dev });
    data = await res.json().catch(() => null);
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('الصوت اتأخر أكتر من ' + Math.round(timeoutMs / 1000) + ' ثانية');
    try {
      res = await post(SERVICE + '/api/tts?d=' + encodeURIComponent(dev), { 'Content-Type': 'application/json' });
      data = await res.json().catch(() => null);
    } catch (e2) {
      throw new Error('مش قادر أوصل لخدمة الصوت: ' + (e2 && e2.message ? e2.message : 'خطأ شبكة'));
    }
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new Error(data && data.error ? data.error : ('HTTP ' + res.status));
  if (!data || !data.audio) throw new Error('الخدمة رجّعت صوت فاضي');

  let pcm = null, sr = 24000;
  if (String(data.mime || '').indexOf('wav') > -1) {
    const bin = atob(data.audio);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    pcm = wavToFloat(bytes);
  } else {
    pcm = pcmToFloat(data.audio);
  }
  if (!pcm || !pcm.length) throw new Error('الصوت اللي رجع مش مفهوم');
  return { pcm, sr, model: data.model || '', used: data.used, cap: data.cap };
}

/* رسالة عربية واضحة بدل نص المزوّد الخام (429 / HTTP 502 / إلخ) */
function transcribeErrorText(status, data){
  const raw = String((data && data.error) || '');
  /* حدّنا إحنا اليومي ≠ خدمة مزحومة. لازم نقول الحقيقة عشان مفيش فايدة من إعادة المحاولة. */
  if (/حد التفريغ اليومي للموقع/.test(raw)) return 'حد التفريغ اليومي للموقع خلص. جرّب بكرة، أو اكتب كلامك في خانة «اكتب» ونكمّل عادي.';
  if (/وصلت حد التفريغ اليومي/.test(raw)) return raw.replace(/\.$/, '') + ' — جرّب بكرة، أو اكتب كلامك في خانة «اكتب» ونكمّل عادي.';
  if (status === 429 || /429|quota|rate limit|RESOURCE_EXHAUSTED/i.test(raw)) {
    if (/quota|exceeded|RESOURCE_EXHAUSTED|billing|per day|daily/i.test(raw)) {
      return 'خدمة التفريغ وصلت حدها اليومي. جرّب بكرة، أو اكتب كلامك في خانة «اكتب» ونكمّل عادي.';
    }
    return 'الخدمة مزحومة دلوقتي. جرّبنا كذا مرة والمقطع محفوظ — دوس «حاول تاني» وهو هيكمّل من نفس المكان.';
  }
  if (/مفيش كلام|مسموع/.test(raw)) return 'مفيش كلام مسموع في الفيديو. سجّل تاني بصوت أوضح أو ارفع مقطع أقرب.';
  if (/أطول|طويل/.test(raw)) return 'الفيديو طويل على الخدمة. جرّب مقطع أقصر من دقيقتين.';
  if (status === 413) return 'الفيديو كبير على الخدمة. جرّب مقطع أقصر من دقيقتين.';
  if (status >= 500) return 'الخدمة مش متاحة دلوقتي. جرّب تاني بعد شوية، أو اكتب كلامك بنفسك في خانة «اكتب».';
  if (/[\u0600-\u06FF]/.test(raw) && raw.length < 120) return raw;
  return 'مش قادر أفرّغ الفيديو ده. جرّب تاني، أو اكتب كلامك بنفسك في خانة «اكتب».';
}

/**
 * يبعت الصوت (WAV base64) للوسيط ويرجّع الكلام مقسّم بزمنه.
 */
export async function transcribeAudio(wavB64, opts = {}, timeoutMs = 150000){
  const dev = deviceId();
  /* temperature 0 وtopK 1 عشان نفس الصوت يطلع نفس النص في كل مرة.
     الـ Worker بيمرّرها للموديل لو اتجاهلت، الكاش المحلي بيمنع التغيّر. */
  const payload = JSON.stringify({ audio: wavB64, mime: 'audio/wav', duration: Number(opts.duration) || 0,
    hint: opts.hint || 'ar-EG', temperature: 0, topK: 1, seed: 7 });
  const post = (url, headers, signal) => fetch(url, { method: 'POST', headers, signal, body: payload });
  /* الخدمة المزحومة مش نهاية الطريق: بنحاول تاني بفواصل متزايدة،
     والمقطع بيفضل في مكانه، فالتفريغ بيكمّل لوحده من غير ما يكتب كلامه بإيده. */
  const waits = [2, 5, 11, 20];
  let res = null, data = null, lastErr = null;
  for (let attempt = 0; attempt <= waits.length; attempt++) {
    if (attempt > 0 && typeof opts.onRetry === 'function') {
      try { opts.onRetry(attempt, waits.length + 1, waits[attempt - 1]); } catch (e) {}
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      try {
        res = await post(SERVICE + '/api/transcribe', { 'Content-Type': 'application/json', 'x-laqta-device': dev }, ctrl.signal);
      } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        res = await post(SERVICE + '/api/transcribe?d=' + encodeURIComponent(dev), { 'Content-Type': 'application/json' }, ctrl.signal);
      }
      data = await res.json().catch(() => null);
    } catch (e) {
      lastErr = e;
      if (e && e.name === 'AbortError') { clearTimeout(timer); throw new Error('التحليل اتأخر أكتر من ' + Math.round(timeoutMs / 1000) + ' ثانية'); }
      res = null; data = null;
    } finally { clearTimeout(timer); }
    if (res && res.ok) break;
    const status = res ? res.status : 0;
    const body = String((data && data.error) || '');
    const ourCap = /حد التفريغ اليومي/.test(body);   // حده إحنا خلص: إعادة المحاولة ملهاش فايدة
    const hardQuota = status === 429 && /quota|exceeded|RESOURCE_EXHAUSTED|billing|per day|daily/i.test(body);
    const busy = !ourCap && !hardQuota && (status === 429 || status === 408 || status === 425 || status >= 500 || !res);
    if (!busy || attempt === waits.length) break;      // خطأ مش مؤقت، أو خلصت المحاولات
    await new Promise(r => setTimeout(r, waits[attempt] * 1000));
  }
  if (!res && lastErr) throw new Error('مش قادر أوصل لخدمة الكلام: ' + (lastErr.message || 'خطأ شبكة'));
  if (!res.ok) throw new Error(transcribeErrorText(res.status, data));
  if (!data || !Array.isArray(data.segments) || !data.segments.length) throw new Error('مسمعتش كلام واضح في الفيديو');
  return { text: data.text || '', segments: data.segments, seconds: data.seconds, model: data.model || '', used: data.used, cap: data.cap };
}
