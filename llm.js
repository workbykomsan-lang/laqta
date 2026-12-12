/* llm.js — التحليل بالموديل عن طريق وسيط Cloudflare Worker.
   الموقع مش شايف أي مفتاح: بيبعت توكن العميل للـ Worker، والـ Worker هو اللي بيكلم Gemini. */

import { normalize, VERSION } from './spec.js';

/* عنوان الوسيط — بيتغيّر من الإعدادات لو اتغيّر اسم الـ Worker */
export const DEFAULT_ENDPOINT = 'https://laqta-proxy.meshokomsan1999.workers.dev';
const LS = 'laqta.access.v1';

export function getConfig(){
  try {
    const o = JSON.parse(localStorage.getItem(LS) || '{}');
    return {
      token: String(o.token || ''),
      endpoint: String(o.endpoint || DEFAULT_ENDPOINT).replace(/\/+$/, ''),
    };
  } catch (e) {
    return { token: '', endpoint: DEFAULT_ENDPOINT };
  }
}
export function saveConfig(cfg){
  const clean = {
    token: String(cfg.token || '').trim(),
    endpoint: String(cfg.endpoint || DEFAULT_ENDPOINT).trim().replace(/\/+$/, ''),
  };
  localStorage.setItem(LS, JSON.stringify(clean));
  return clean;
}
export function clearConfig(){ localStorage.removeItem(LS); }
export function hasToken(){ return getConfig().token.length >= 6; }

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
  const cfg = getConfig();
  if (!cfg.token) throw new Error('مفيش توكن وصول محفوظ');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res, data;
  try {
    res = await fetch(cfg.endpoint + '/api/spec', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-laqta-token': cfg.token },
      signal: ctrl.signal,
      body: JSON.stringify({ script: String(script), mood: opts.mood || 'bold', pace: opts.pace || 2.6 }),
    });
    data = await res.json().catch(() => null);
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('الخدمة اتأخرت أكتر من ' + Math.round(timeoutMs / 1000) + ' ثانية');
    throw new Error('مش قادر أوصل للخدمة: ' + (e && e.message ? e.message : 'خطأ شبكة'));
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const msg = data && data.error ? data.error : ('HTTP ' + res.status);
    if (res.status === 401) throw new Error('التوكن ناقص. اكتب توكن الوصول في الإعدادات. (' + msg + ')');
    if (res.status === 403) throw new Error('التوكن مرفوض. راجع التوكن مع صاحب الموقع. (' + msg + ')');
    if (res.status === 429) throw new Error(msg);
    throw new Error(msg);
  }
  if (!data || !data.spec) throw new Error('الخدمة رجّعت رد من غير مواصفات');
  const spec = validateSpec(data.spec);
  return { spec, provider: data.provider || 'gemini', model: data.model || '', used: data.used, cap: data.cap };
}

/** اختبار سريع للخدمة: بيرجّع {ok, model} أو يرمي Error برسالة الخدمة */
export async function testConnection(timeoutMs = 15000){
  const cfg = getConfig();
  if (!cfg.token) throw new Error('مفيش توكن محفوظ');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(cfg.endpoint + '/health', { method: 'GET', signal: ctrl.signal });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data && data.error ? data.error : ('HTTP ' + res.status));
    return { ok: true, model: (data && data.model) || '' };
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('الخدمة مش بترد (اتأخرت أكتر من ' + Math.round(timeoutMs / 1000) + ' ثانية)');
    if (e && e.message && (e.message.startsWith('HTTP') || e.message.includes('مفيش'))) throw e;
    throw new Error('مش قادر أوصل للخدمة: ' + (e && e.message ? e.message : 'خطأ شبكة'));
  } finally {
    clearTimeout(timer);
  }
}
