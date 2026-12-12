/* laqta-worker.js — وسيط Cloudflare Worker بين الموقع والموديل.
 المفتاح هنا بس (سر في الـ Worker). الموقع بيبعت معرّف جهاز عشوائي في هيدر
 x-laqta-device (أو في ?d= كخطة بديلة)، والـ Worker يعدّ الطلبات لكل جهاز ولكل الموقع
 ويستدعي Gemini ويرجّع spec JSON. مفيش مفتاح في الصفحة ولا في الريبو.

 المتغيرات على الـ Worker:
 GEMINI_KEY (Secret) مفتاح Gemini
 DAILY_CAP (Text) أقصى عدد طلبات لكل الموقع في اليوم (افتراضي 200)
 DEVICE_CAP (Text) أقصى عدد طلبات لكل جهاز في اليوم (افتراضي 5)
 ALLOWED_DEVICES (Text) معرّفات أجهزة مفصولة بفواصل بتتخطى حد الجهاز (جهاز صاحب الموقع)
 ALLOWED_ORIGIN (Text) https://workbykomsan-lang.github.io
 MODEL (Text) gemini-3.5-flash-lite
 TTS_MODEL (Text، اختياري) gemini-3.8-flash-lite-tts
 TTS_DEVICE_CAP (Text، اختياري) أقصى عدد مقاطع صوت لكل جهاز في اليوم (افتراضي 10)
 TTS_SITE_CAP (Text، اختياري) أقصى عدد مقاطع صوت لكل الموقع في اليوم (افتراضي 300)
 ADMIN_TOKEN (Secret، اختياري) بيفتح /api/usage?token=... لعرض العدّادات
 KV مطلوب: namespace باسم USAGE لتخزين العدّادات.
*/

const DEFAULT_ORIGIN = 'https://workbykomsan-lang.github.io';
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_SITE_CAP = 200;
const DEFAULT_DEVICE_CAP = 5;
const DEFAULT_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
const DEFAULT_TTS_DEVICE_CAP = 10;
const DEFAULT_TTS_SITE_CAP = 300;
const DEFAULT_VOICE = 'Kore';

function cors(origin, allowed){
 const ok = origin && (origin === allowed || /^http:\/\/localhost(:\d+)?$/.test(origin) || /^http:\/\/127\.0\.0\.1(:\d+)?$/.test(origin));
 return {
 'Access-Control-Allow-Origin': ok ? origin : allowed,
 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
 'Access-Control-Allow-Headers': 'content-type, x-laqta-device',
 'Access-Control-Max-Age': '86400',
 'Vary': 'Origin',
 };
}

// معرّف الجهاز: الهيدر الأول، وبعده ?d= (الموقع بيجرّبها لو الـ preflight اترفض)
function deviceOf(req, url){
 const h = (req.headers.get('x-laqta-device') || '').trim();
 if (h) return h;
 return (url.searchParams.get('d') || '').trim();
}

function allowedDevices(env){
 return String(env.ALLOWED_DEVICES || '').split(/[,\s]+/).map(s => s.trim()).filter(Boolean);
}

function dayKey(){ return new Date().toISOString().slice(0, 10); }

async function getCount(env, key){
 if (!env.USAGE) return 0;
 const v = await env.USAGE.get(key);
 return v ? Number(v) : 0;
}

async function bumpCount(env, key){
 if (!env.USAGE) return null;
 const n = (await getCount(env, key)) + 1;
 await env.USAGE.put(key, String(n), { expirationTtl: 60 * 60 * 24 * 40 });
 return n;
}

// استخراج أول بلوك صوت من رد Gemini مهما كان شكله (interactions أو generateContent)
function findAudio(node){
 let out = null;
 const walk = (n) => {
  if (!n || typeof n !== 'object' || out) return;
  const mime = n.mime_type || n.mimeType || (n.inlineData && n.inlineData.mimeType) || '';
  const data = typeof n.data === 'string' ? n.data : (n.inlineData && typeof n.inlineData.data === 'string' ? n.inlineData.data : '');
  if (data && data.length > 200 && String(mime).indexOf('audio') === 0) { out = { data, mime: String(mime) }; return; }
  for (const k of Object.keys(n)) walk(n[k]);
 };
 walk(node);
 return out;
}

async function readJSON(req){
 try { return await req.json(); } catch (e) { return null; }
}

const CONTRACT = `المخطط (spec) — JSON واحد بس، من غير أي شرح قبله أو بعده:
{
  "version": "1.0",
  "meta": { "title": "عنوان قصير", "fps": 30, "w": 1080, "h": 1920, "duration": رقم بالثواني },
  "theme": { "bg": "#02462E", "ink": "#FFF6DF", "accent": "#FEC700", "accent2": "#5BE49B", "display": "Changa", "text": "IBM Plex Sans Arabic" },
  "motion": { "mood": "bold", "ease": "outExpo", "inDur": 0.42, "outDur": 0.26, "stagger": 0.06, "scale": 1, "rule": "cut" },
  "scenes": [
    { "id": "s1", "t0": 0, "t1": 2.4, "type": "hook", "text": "نص المشهد", "kicker": "HOOK", "emphasis": ["كلمة"], "bg": "grid" }
  ]
}

قواعد إجبارية:
- type واحد من: hook, line, list, stat, quote, cta.
- bg واحد من: grid, dots, rays, solid.
- emphasis: من 1 لـ 3 كلمات موجودة حرفيًا في نص المشهد.
- المشاهد متتالية: t0 الأول = 0، وt1 كل مشهد = t0 اللي بعده.
- مدة المشهد ≈ عدد كلماته ÷ 2.6 ثانية، وبحد أدنى 1.3 ثانية.
- meta.duration = t1 آخر مشهد.
- أول مشهد hook، وآخر مشهد cta لو السكريبت بيدعو لخطوة.
- list لو فيه تعداد، stat لو فيه رقم مهم، quote لو جملة تُقال كاقتباس.
- النص بالعربي زي ما هو؛ ممنوع تأليف كلام أو حذف فكرة.
- ممنوع أي شيء خارج JSON.`;

const EXAMPLE_OUT = `{"version":"1.0","meta":{"title":"موقع جاهز في دقايق","fps":30,"w":1080,"h":1920,"duration":7.8},"theme":{"bg":"#02462E","ink":"#FFF6DF","accent":"#FEC700","accent2":"#5BE49B","display":"Changa","text":"IBM Plex Sans Arabic"},"motion":{"mood":"bold","ease":"outExpo","inDur":0.42,"outDur":0.26,"stagger":0.06,"scale":1,"rule":"cut"},"scenes":[{"id":"s1","t0":0,"t1":3.3,"type":"hook","text":"محتاج موقع يبقى جاهز في دقايق؟","kicker":"HOOK","emphasis":["جاهز"],"bg":"grid"},{"id":"s2","t0":3.3,"t1":5.2,"type":"line","text":"من غير مبرمج ومن غير كود.","kicker":"","emphasis":[],"bg":"dots"},{"id":"s3","t0":5.2,"t1":7.8,"type":"cta","text":"ببلاش أول 15 يوم.","kicker":"CTA","emphasis":["ببلاش","15"],"bg":"rays"}]}`;

function buildPrompt(script, mood, pace){
  return `أنت مخرج موشن جرافيك بيفهم عربي مصري. حوّل السكريبت لمواصفات مشاهد.

${CONTRACT}

مثال مخرج (JSON صحيح) لسكريبت: "محتاج موقع يبقى جاهز في دقايق؟ من غير مبرمج ومن غير كود. ببلاش أول 15 يوم."
${EXAMPLE_OUT}

الإعدادات: المزاج "${mood || 'bold'}"، سرعة الكلام ${pace || 2.6} كلمة في الثانية.

السكريبت:
"""
${String(script).trim()}
"""

رجّع JSON بس.`;
}

export default {
 async fetch(req, env){
 const url = new URL(req.url);
 const origin = req.headers.get('origin') || '';
 const allowed = env.ALLOWED_ORIGIN || DEFAULT_ORIGIN;
 const H = { 'Content-Type': 'application/json; charset=utf-8', ...cors(origin, allowed) };
 const siteCap = Number(env.DAILY_CAP || DEFAULT_SITE_CAP);
 const deviceCap = Number(env.DEVICE_CAP || DEFAULT_DEVICE_CAP);
 const model = env.MODEL || DEFAULT_MODEL;

 if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: H });

 if (url.pathname === '/' || url.pathname === '/health') {
 return new Response(JSON.stringify({ ok: true, service: 'laqta-proxy', model, device_cap: deviceCap, site_cap: siteCap, tts_model: env.TTS_MODEL || DEFAULT_TTS_MODEL, tts: true }), { status: 200, headers: H });
 }

 // لوحة العدّادات: محتاجة ADMIN_TOKEN (هيدر x-admin-token أو ?token=)
 if (url.pathname === '/api/usage') {
 const admin = String(env.ADMIN_TOKEN || '');
 const given = req.headers.get('x-admin-token') || url.searchParams.get('token') || '';
 if (!admin || given !== admin) return new Response(JSON.stringify({ error: 'محتاج توكن أدمن' }), { status: 401, headers: H });
 const day = dayKey();
 const siteUsed = await getCount(env, 'g:' + day);
 const devices = [];
 if (env.USAGE) {
 const list = await env.USAGE.list({ prefix: 'd:', limit: 1000 });
 for (const k of list.keys) {
 if (!k.name.endsWith(':' + day)) continue;
 const id = k.name.slice(2, k.name.length - (day.length + 1));
 const v = await env.USAGE.get(k.name);
 devices.push({ id, used: Number(v) || 0 });
 }
 }
 devices.sort((a, b) => b.used - a.used);
 return new Response(JSON.stringify({ day, site: { used: siteUsed, cap: siteCap }, device_cap: deviceCap, allowed: allowedDevices(env).length, devices: devices.slice(0, 50) }), { status: 200, headers: H });
 }

 if (url.pathname === '/api/tts') {
 if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'استخدم POST' }), { status: 405, headers: H });

 const device = deviceOf(req, url);
 if (!device) return new Response(JSON.stringify({ error: 'مفيش معرّف جهاز.' }), { status: 400, headers: H });
 if (!/^[A-Za-z0-9._-]{8,128}$/.test(device)) return new Response(JSON.stringify({ error: 'معرّف الجهاز مش صالح.' }), { status: 400, headers: H });

 const ttsModel = env.TTS_MODEL || DEFAULT_TTS_MODEL;
 const ttsDeviceCap = Number(env.TTS_DEVICE_CAP || DEFAULT_TTS_DEVICE_CAP);
 const ttsSiteCap = Number(env.TTS_SITE_CAP || DEFAULT_TTS_SITE_CAP);
 const day = dayKey();

 const siteUsed = await getCount(env, 'tg:' + day);
 if (ttsSiteCap > 0 && siteUsed >= ttsSiteCap) {
 return new Response(JSON.stringify({ error: 'حد الصوت اليومي للموقع خلص. جرّب بكرة.', used: siteUsed, cap: ttsSiteCap }), { status: 429, headers: H });
 }
 const exempt = allowedDevices(env).includes(device);
 const devKey = 'tv:' + device + ':' + day;
 const devUsed = await getCount(env, devKey);
 if (!exempt && ttsDeviceCap > 0 && devUsed >= ttsDeviceCap) {
 return new Response(JSON.stringify({ error: 'وصلت حد الصوت اليومي (' + ttsDeviceCap + '). جرّب بكرة.', used: devUsed, cap: ttsDeviceCap }), { status: 429, headers: H });
 }

 const body = await readJSON(req);
 const text = body && typeof body.text === 'string' ? body.text.trim() : '';
 if (!text) return new Response(JSON.stringify({ error: 'النص فاضي' }), { status: 400, headers: H });
 if (text.length > 1500) return new Response(JSON.stringify({ error: 'النص طويل على الصوت (أقصى 1500 حرف)' }), { status: 400, headers: H });
 if (!env.GEMINI_KEY) return new Response(JSON.stringify({ error: 'المفتاح مش مضبوط على السيرفر' }), { status: 500, headers: H });

 const voice = /^[A-Za-z]{3,24}$/.test(String(body.voice || '')) ? body.voice : DEFAULT_VOICE;
 const style = typeof body.style === 'string' && body.style.trim() ? body.style.trim().slice(0, 200) : 'صوت مصري طبيعي، واثق ومش متكلف';
 const apiBase = 'https://generativelanguage.googleapis.com/v1beta/models/';

 // ١) Interactions API (موديلات TTS الجديدة)
 let audio = null, lastErr = '';
 try {
  const r = await fetch(apiBase.replace('/models/', '/interactions'), {
   method: 'POST',
   headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_KEY },
   body: JSON.stringify({
    model: ttsModel,
    input: [{ type: 'user_input', content: [{ type: 'text', text, annotations: [{ type: 'speech_metadata', style }] }] }],
    response_format: { type: 'audio', mime_type: 'audio/l16', sample_rate: 24000 },
    generation_config: { speech_config: [{ voice }] },
   }),
  });
  const data = await r.json().catch(() => null);
  if (r.status === 200) audio = findAudio(data);
  else lastErr = 'interactions ' + r.status + ': ' + (data && data.error && data.error.message ? data.error.message : '');
 } catch (e) { lastErr = 'interactions: ' + (e && e.message ? e.message : 'شبكة'); }

 // ٢) خطة بديلة: generateContent بموديل TTS أقدم
 if (!audio) {
  try {
   const r = await fetch(apiBase + encodeURIComponent('gemini-2.5-flash-preview-tts') + ':generateContent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_KEY },
    body: JSON.stringify({
     contents: [{ role: 'user', parts: [{ text }] }],
     generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
    }),
   });
   const data = await r.json().catch(() => null);
   if (r.status === 200) audio = findAudio(data);
   else lastErr += ' | generateContent ' + r.status + ': ' + (data && data.error && data.error.message ? data.error.message : '');
  } catch (e) { lastErr += ' | generateContent: ' + (e && e.message ? e.message : 'شبكة'); }
 }

 if (!audio) return new Response(JSON.stringify({ error: 'الصوت مش راضي يتعمل. ' + lastErr }), { status: 502, headers: H });

 const afterDev = await bumpCount(env, devKey);
 const afterSite = await bumpCount(env, 'tg:' + day);
 return new Response(JSON.stringify({ audio: audio.data, mime: audio.mime, model: ttsModel, voice, used: afterDev, cap: exempt ? 0 : ttsDeviceCap, site_used: afterSite, site_cap: ttsSiteCap }), { status: 200, headers: H });
 }

 if (url.pathname !== '/api/spec') {
 return new Response(JSON.stringify({ error: 'مسار غير معروف' }), { status: 404, headers: H });
 }

 if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'استخدم POST' }), { status: 405, headers: H });

 const device = deviceOf(req, url);
 if (!device) return new Response(JSON.stringify({ error: 'مفيش معرّف جهاز. افتح الصفحة من المتصفح تاني وجرّب.' }), { status: 400, headers: H });
 if (!/^[A-Za-z0-9._-]{8,128}$/.test(device)) return new Response(JSON.stringify({ error: 'معرّف الجهاز مش صالح.' }), { status: 400, headers: H });

 const day = dayKey();
 const siteUsed = await getCount(env, 'g:' + day);
 if (siteCap > 0 && siteUsed >= siteCap) {
 return new Response(JSON.stringify({ error: 'الموقع وصل حده اليومي (' + siteCap + ' طلب). جرّب بكرة.', used: siteUsed, cap: siteCap }), { status: 429, headers: H });
 }

 const exempt = allowedDevices(env).includes(device);
 const devKey = 'd:' + device + ':' + day;
 const devUsed = await getCount(env, devKey);
 if (!exempt && deviceCap > 0 && devUsed >= deviceCap) {
 return new Response(JSON.stringify({ error: 'وصلت حدك اليومي (' + deviceCap + ' طلبات). جرّب بكرة.', used: devUsed, cap: deviceCap }), { status: 429, headers: H });
 }

 const body = await readJSON(req);
 const script = body && typeof body.script === 'string' ? body.script.trim() : '';
 if (!script) return new Response(JSON.stringify({ error: 'السكريبت فاضي' }), { status: 400, headers: H });
 if (script.length > 8000) return new Response(JSON.stringify({ error: 'السكريبت طويل جدًا (أقصى 8000 حرف)' }), { status: 400, headers: H });
 if (!env.GEMINI_KEY) return new Response(JSON.stringify({ error: 'المفتاح مش مضبوط على السيرفر' }), { status: 500, headers: H });

 const prompt = buildPrompt(script, body.mood, body.pace);

 let data = null, status = 500;
 try {
 const r = await fetch(
 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent',
 {
 method: 'POST',
 headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_KEY },
 body: JSON.stringify({
 contents: [{ role: 'user', parts: [{ text: prompt }] }],
 generationConfig: { temperature: 0.65, responseMimeType: 'application/json', maxOutputTokens: 4096 },
 }),
 }
 );
 status = r.status;
 data = await r.json().catch(() => null);
 } catch (e) {
 return new Response(JSON.stringify({ error: 'مش قادر أوصل للموديل: ' + (e && e.message ? e.message : 'خطأ شبكة') }), { status: 502, headers: H });
 }

 if (status !== 200) {
 const msg = data && data.error && data.error.message ? data.error.message : ('HTTP ' + status);
 return new Response(JSON.stringify({ error: 'الموديل رفض الطلب: ' + msg }), { status: 502, headers: H });
 }

 const cand = data && data.candidates && data.candidates[0];
 const parts = cand && cand.content && cand.content.parts;
 let text = Array.isArray(parts) ? parts.map(p => p.text || '').join('') : '';
 text = String(text).replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
 const a = text.indexOf('{'), b = text.lastIndexOf('}');
 if (a === -1 || b <= a) {
 const why = (data && data.promptFeedback && data.promptFeedback.blockReason) || (cand && cand.finishReason) || 'رد فاضي';
 return new Response(JSON.stringify({ error: 'رد الموديل مش JSON (' + why + ')' }), { status: 502, headers: H });
 }

 let spec;
 try { spec = JSON.parse(text.slice(a, b + 1)); }
 catch (e) { return new Response(JSON.stringify({ error: 'رد الموديل مش JSON صالح' }), { status: 502, headers: H }); }

 const afterDev = await bumpCount(env, devKey);
 const afterSite = await bumpCount(env, 'g:' + day);
 return new Response(JSON.stringify({ spec, provider: 'gemini', model, used: afterDev, cap: exempt ? 0 : deviceCap, site_used: afterSite, site_cap: siteCap }), { status: 200, headers: H });
 },
};
