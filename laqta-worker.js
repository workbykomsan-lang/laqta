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
const DEFAULT_TRANSCRIBE_MODEL = 'gemini-3.1-flash-lite';
const DEFAULT_TRANSCRIBE_DEVICE_CAP = 5;
const DEFAULT_TRANSCRIBE_SITE_CAP = 150;
const MAX_AUDIO_B64 = 6 * 1024 * 1024;
const MAX_AUDIO_SECONDS = 60;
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


function b64ToBytes(b64){
 const bin = atob(String(b64));
 const out = new Uint8Array(bin.length);
 for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
 return out;
}

// قراءة ترويسة WAV: الطول بالثواني + المعدل والقنوات. بترجّع null لو الملف مش WAV مفهوم.
function wavInfo(bytes){
 if (!bytes || bytes.length < 44) return null;
 const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
 const tag = (o) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
 if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
 let off = 12, fmt = null, dataLen = 0, dataOff = 0;
 while (off + 8 <= bytes.length) {
 const id = tag(off), sz = dv.getUint32(off + 4, true);
 if (id === 'fmt ' && off + 24 <= bytes.length) {
 fmt = { ch: dv.getUint16(off + 10, true), rate: dv.getUint32(off + 12, true), bits: dv.getUint16(off + 22, true) };
 } else if (id === 'data') {
 dataLen = Math.min(sz, bytes.length - (off + 8));
 dataOff = off + 8;
 break;
 }
 off += 8 + sz + (sz % 2);
 }
 if (!fmt || !dataLen || !fmt.rate || !fmt.ch) return null;
 const perSec = fmt.rate * fmt.ch * ((fmt.bits || 16) / 8);
 return { seconds: dataLen / perSec, rate: fmt.rate, channels: fmt.ch, bits: fmt.bits || 16, offset: dataOff, dataLen };
}

function round2(n){ return Math.round(Number(n) * 100) / 100; }

// متوسط مستوى الصوت: بيكشف التسجيل الفاضي قبل ما نبعت للموديل (عشان ميتألفش كلام).
function pcmRms(bytes, info){
 if (!info || info.bits !== 16 || !info.offset) return -1;
 const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
 const end = Math.min(bytes.length - 1, info.offset + info.dataLen);
 let sum = 0, n = 0;
 for (let i = info.offset; i + 1 < end; i += 2) {
 const v = dv.getInt16(i, true);
 sum += v * v;
 n++;
 }
 return n ? Math.sqrt(sum / n) : -1;
}

// تنضيف مقاطع التفريغ: مرتّبة، مش متداخلة، t0 < t1، نص مش فاضي، وأقصى 40 مقطع.
function normalizeSegments(raw, maxSec){
 const list = Array.isArray(raw) ? raw : [];
 const out = [];
 for (const s of list) {
 const text = String((s && (s.text != null ? s.text : s.content)) || '').trim();
 if (!text) continue;
 let t0 = Number(s.t0 != null ? s.t0 : s.start);
 let t1 = Number(s.t1 != null ? s.t1 : s.end);
 if (!isFinite(t0) || t0 < 0) t0 = out.length ? out[out.length - 1].t1 : 0;
 if (!isFinite(t1) || t1 <= t0) t1 = t0 + Math.max(0.6, Math.min(6, text.split(/\s+/).length / 2.6));
 if (maxSec > 0 && t1 > maxSec) t1 = maxSec;
 if (t1 <= t0) continue;
 out.push({ t0: round2(t0), t1: round2(t1), text });
 }
 out.sort((a, b) => a.t0 - b.t0);
 for (let i = 1; i < out.length; i++) {
 if (out[i].t0 < out[i - 1].t1) out[i].t0 = out[i - 1].t1;
 if (out[i].t1 <= out[i].t0) out[i].t1 = round2(out[i].t0 + 0.4);
 }
 if (out.length > 40) {
 const head = out.slice(0, 39);
 const rest = out.slice(39);
 head.push({ t0: rest[0].t0, t1: rest[rest.length - 1].t1, text: rest.map(x => x.text).join(' ') });
 return head;
 }
 return out;
}

function transcribePrompt(hint){
 return 'فرّغ الكلام اللي في التسجيل ده حرفيًا زي ما اتقال، من غير ترجمة ومن غير إعادة صياغة ومن غير تأليف. '
 + 'قسّمه لمقاطع حسب الجُمل أو الوقفات. '
 + 'رجّع JSON بس بالشكل ده: {"segments":[{"start":0.0,"end":1.5,"text":"..."}]} '
 + 'والأوقات بالثواني من أول التسجيل، وكل مقطع نصه مش فاضي.'
 + (hint ? (' لغة الكلام: ' + String(hint).slice(0, 20) + '.') : '')
 + ' لو التسجيل مافيهوش كلام مفهوم، رجّع {"segments":[]} ومتخترعش كلام.';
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

function geminiKeys(env){
 return [env.GEMINI_KEY, env.GEMINI_KEY_2].map(k => String(k || '').trim()).filter(Boolean);
}

// المفتاح بيتعلّم عليه لليوم بس لو الرفض سببه حصة أو صلاحية، ومش لو الموديل مشغول مؤقتًا.
function keyDead(status, data){
 const msg = String((data && data.error && (data.error.message || data.error.status)) || '').toLowerCase();
 if (status === 401 || status === 403) return true;
 if (/api_key_invalid|api key not valid|permission_denied|service_disabled/.test(msg)) return true;
 if (status === 429) {
 if (/high demand|overloaded|temporar|try again later|unavailable/.test(msg)) return false;
 return /quota|exceeded|resource_exhausted|billing|daily|per day|limit/.test(msg);
 }
 return false;
}

// يجرّب مفاتيح Gemini بالترتيب: لو مفتاح رجّع حصة أو صلاحية لموديل معيّن، يتعلّم عليه
// لليوم لنفس الموديل بس، وينتقل للتاني. الموديل المشغول مؤقتًا بيجرّب المفتاح التاني من غير تعليم.
async function callModel(env, day, tag, makeReq){
 const keys = geminiKeys(env);
 if (!keys.length) return { status: 0, data: null, noKey: true };
 const scope = String(tag || 'any').slice(0, 48);
 let last = { status: 0, data: null };
 let skipped = 0;
 for (let i = 0; i < keys.length; i++) {
 const flag = 'q:' + (i + 1) + ':' + scope + ':' + day;
 if (env.USAGE && (await env.USAGE.get(flag))) { skipped++; continue; }
 let r = null, d = null;
 try {
 r = await makeReq(keys[i]);
 d = await r.json().catch(() => null);
 } catch (e) {
 last = { status: 0, data: null, slot: i + 1 };
 continue;
 }
 if (r.status === 200) return { status: 200, data: d, slot: i + 1 };
 last = { status: r.status, data: d, slot: i + 1 };
 if (keyDead(r.status, d)) {
 if (env.USAGE) await env.USAGE.put(flag, '1', { expirationTtl: 60 * 60 * 48 });
 continue;
 }
 }
 const out = { status: last.status || 429, data: last.data };
 if (skipped && !last.status) out.allKeysOut = true;
 return out;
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
 return new Response(JSON.stringify({ ok: true, service: 'laqta-proxy', model, device_cap: deviceCap, site_cap: siteCap, tts_model: env.TTS_MODEL || DEFAULT_TTS_MODEL, tts: true, transcribe_model: env.TRANSCRIBE_MODEL || DEFAULT_TRANSCRIBE_MODEL, transcribe: true, transcribe_device_cap: Number(env.TRANSCRIBE_DEVICE_CAP || DEFAULT_TRANSCRIBE_DEVICE_CAP), transcribe_site_cap: Number(env.TRANSCRIBE_SITE_CAP || DEFAULT_TRANSCRIBE_SITE_CAP) }), { status: 200, headers: H });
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
 const keyState = [];
 {
 const ks = geminiKeys(env);
 const ms = [env.MODEL || DEFAULT_MODEL, env.TTS_MODEL || DEFAULT_TTS_MODEL, env.TRANSCRIBE_MODEL || DEFAULT_TRANSCRIBE_MODEL];
 for (let i = 0; i < ks.length; i++) {
 const out = [];
 for (const m of ms) {
 if (env.USAGE && (await env.USAGE.get('q:' + (i + 1) + ':' + String(m).slice(0, 48) + ':' + day))) out.push(m);
 }
 keyState.push({ slot: i + 1, out_today_for: out });
 }
 }
 return new Response(JSON.stringify({
 day,
 site: { used: siteUsed, cap: siteCap },
 device_cap: deviceCap,
 allowed: allowedDevices(env).length,
 keys: keyState,
 combined_voice_per_device: Number(env.TTS_DEVICE_CAP || DEFAULT_TTS_DEVICE_CAP),
 combined_voice_per_site: Number(env.TTS_SITE_CAP || DEFAULT_TTS_SITE_CAP),
 devices: devices.slice(0, 50),
 }), { status: 200, headers: H });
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
 if (!geminiKeys(env).length) return new Response(JSON.stringify({ error: 'المفتاح مش مضبوط على السيرفر' }), { status: 500, headers: H });

 const voice = /^[A-Za-z]{3,24}$/.test(String(body.voice || '')) ? body.voice : DEFAULT_VOICE;
 const style = typeof body.style === 'string' && body.style.trim() ? body.style.trim().slice(0, 200) : 'صوت مصري طبيعي، واثق ومش متكلف';
 const apiBase = 'https://generativelanguage.googleapis.com/v1beta/models/';

 // ١) Interactions API (موديلات TTS الجديدة)
 let audio = null, lastErr = '';
 {
  const call = await callModel(env, day, ttsModel, (key) => fetch(apiBase.replace('/models/', '/interactions'), {
   method: 'POST',
   headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
   body: JSON.stringify({
    model: ttsModel,
    input: [{ type: 'user_input', content: [{ type: 'text', text, annotations: [{ type: 'speech_metadata', style }] }] }],
    response_format: { type: 'audio', mime_type: 'audio/l16', sample_rate: 24000 },
    generation_config: { speech_config: [{ voice }] },
   }),
  }));
  if (call.status === 200) audio = findAudio(call.data);
  else lastErr = 'interactions ' + call.status + ': ' + (call.data && call.data.error && call.data.error.message ? call.data.error.message : '');
 }

 // ٢) خطة بديلة: generateContent بموديل TTS أقدم
 if (!audio) {
  const call2 = await callModel(env, day, 'gemini-2.5-flash-preview-tts', (key) => fetch(apiBase + encodeURIComponent('gemini-2.5-flash-preview-tts') + ':generateContent', {
   method: 'POST',
   headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
   body: JSON.stringify({
    contents: [{ role: 'user', parts: [{ text }] }],
    generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
   }),
  }));
  if (call2.status === 200) audio = findAudio(call2.data);
  else lastErr += ' | generateContent ' + call2.status + ': ' + (call2.data && call2.data.error && call2.data.error.message ? call2.data.error.message : '');
 }

 if (!audio) return new Response(JSON.stringify({ error: 'الصوت مش راضي يتعمل. ' + lastErr }), { status: 502, headers: H });

 const afterDev = await bumpCount(env, devKey);
 const afterSite = await bumpCount(env, 'tg:' + day);
 return new Response(JSON.stringify({ audio: audio.data, mime: audio.mime, model: ttsModel, voice, used: afterDev, cap: exempt ? 0 : ttsDeviceCap, site_used: afterSite, site_cap: ttsSiteCap }), { status: 200, headers: H });
 }

 if (url.pathname === '/api/transcribe') {
 if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'استخدم POST' }), { status: 405, headers: H });

 const device = deviceOf(req, url);
 if (!device) return new Response(JSON.stringify({ error: 'مفيش معرّف جهاز.' }), { status: 400, headers: H });
 if (!/^[A-Za-z0-9._-]{8,128}$/.test(device)) return new Response(JSON.stringify({ error: 'معرّف الجهاز مش صالح.' }), { status: 400, headers: H });

 const tModel = env.TRANSCRIBE_MODEL || DEFAULT_TRANSCRIBE_MODEL;
 const tDeviceCap = Number(env.TRANSCRIBE_DEVICE_CAP || DEFAULT_TRANSCRIBE_DEVICE_CAP);
 const tSiteCap = Number(env.TRANSCRIBE_SITE_CAP || DEFAULT_TRANSCRIBE_SITE_CAP);
 const day = dayKey();

 const siteUsed = await getCount(env, 'rg:' + day);
 if (tSiteCap > 0 && siteUsed >= tSiteCap) {
 return new Response(JSON.stringify({ error: 'حد التفريغ اليومي للموقع خلص. جرّب بكرة.', used: siteUsed, cap: tSiteCap }), { status: 429, headers: H });
 }
 const exempt = allowedDevices(env).includes(device);
 const devKey = 'rv:' + device + ':' + day;
 const devUsed = await getCount(env, devKey);
 if (!exempt && tDeviceCap > 0 && devUsed >= tDeviceCap) {
 return new Response(JSON.stringify({ error: 'وصلت حد التفريغ اليومي (' + tDeviceCap + '). جرّب بكرة.', used: devUsed, cap: tDeviceCap }), { status: 429, headers: H });
 }

 const body = await readJSON(req);
 const b64 = body && typeof body.audio === 'string' ? body.audio.trim() : '';
 if (!b64) return new Response(JSON.stringify({ error: 'الصوت فاضي أو مش مقروء.' }), { status: 400, headers: H });
 if (b64.length > MAX_AUDIO_B64) {
 return new Response(JSON.stringify({ error: 'التسجيل كبير جدًا (أقصى 6 ميجا). قصّره وجرّب تاني.' }), { status: 413, headers: H });
 }
 if (!geminiKeys(env).length) return new Response(JSON.stringify({ error: 'المفتاح مش مضبوط على السيرفر' }), { status: 500, headers: H });

 let bytes;
 try { bytes = b64ToBytes(b64); } catch (e) { bytes = null; }
 if (!bytes || !bytes.length) return new Response(JSON.stringify({ error: 'الصوت مش مقروء (base64 غلط).' }), { status: 400, headers: H });

 const mime = String((body && body.mime) || 'audio/wav');
 const info = /wav|wave/i.test(mime) || (bytes[0] === 82 && bytes[1] === 73) ? wavInfo(bytes) : null;
 let seconds = info ? info.seconds : Number(body && body.duration);
 if (!isFinite(seconds) || seconds <= 0) {
 return new Response(JSON.stringify({ error: 'مش قادر أحدد طول التسجيل. ابعت WAV فيه ترويسة سليمة أو ابعت الطول في duration.' }), { status: 400, headers: H });
 }
 if (seconds > MAX_AUDIO_SECONDS) {
 return new Response(JSON.stringify({ error: 'التسجيل أطول من ' + MAX_AUDIO_SECONDS + ' ثانية. قصّره وجرّب تاني.' }), { status: 413, headers: H });
 }

 const gemMime = /wav|wave/i.test(mime) ? 'audio/wav' : mime;
 const rms = pcmRms(bytes, info);
 if (rms >= 0 && rms < 60) {
 return new Response(JSON.stringify({ error: 'مفيش كلام مسموع في التسجيل. سجّل تاني بصوت أوضح.' }), { status: 502, headers: H });
 }
 const call = await callModel(env, day, tModel, (key) => fetch(
 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(tModel) + ':generateContent',
 {
 method: 'POST',
 headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
 body: JSON.stringify(
{
 contents: [{ role: 'user', parts: [{ inline_data: { mime_type: gemMime, data: b64 } }, { text: transcribePrompt(body && body.hint) }] }],
 generationConfig: { temperature: 0.1, responseMimeType: 'application/json', maxOutputTokens: 4096 },
 }
 ),
 }
 ));
 const data = call.data;
 const status = call.status;
 if (status !== 200) {
 const msg = data && data.error && data.error.message ? data.error.message : ('HTTP ' + status);
 return new Response(JSON.stringify({ error: 'موديل التفريغ رفض الطلب: ' + msg }), { status: 502, headers: H });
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
 let parsed;
 try { parsed = JSON.parse(text.slice(a, b + 1)); } catch (e) { parsed = null; }
 if (!parsed || !Array.isArray(parsed.segments)) {
 return new Response(JSON.stringify({ error: 'رد الموديل مش JSON صالح' }), { status: 502, headers: H });
 }

 const segments = normalizeSegments(parsed.segments, info ? info.seconds : seconds);
 if (!segments.length) return new Response(JSON.stringify({ error: 'مفيش كلام مفهوم في التسجيل.' }), { status: 502, headers: H });

 const afterDev = await bumpCount(env, devKey);
 const afterSite = await bumpCount(env, 'rg:' + day);
 const fullText = segments.map(s => s.text).join(' ');
 return new Response(JSON.stringify({
 text: fullText,
 segments,
 model: tModel,
 seconds: round2(info ? info.seconds : seconds),
 used: afterDev,
 cap: exempt ? 0 : tDeviceCap,
 site_used: afterSite,
 site_cap: tSiteCap,
 }), { status: 200, headers: H });
 }

 /* ── صورة الغلاف: Workers AI (حصة مجانية يومية) — لو خلصت، العميل بيرجع للغلاف المرسوم ── */
 if (url.pathname === '/api/cover') {
   if (req.method !== 'POST') return new Response(JSON.stringify({ ok: false, reason: 'method' }), { status: 405, headers: H });
   const dev = deviceOf(req, url);
   const day = dayKey();
   const capC = Number(env.COVER_DEVICE_CAP || 3);
   const siteCapC = Number(env.COVER_SITE_CAP || 120);
   const dKey = 'cv:' + day + ':' + dev;
   const sKey = 'cv:' + day + ':site';
   const used = await getCount(env, dKey);
   const siteUsed = await getCount(env, sKey);
   if (used >= capC || siteUsed >= siteCapC) {
     return new Response(JSON.stringify({ ok: false, reason: 'quota', used, site_used: siteUsed }), { status: 200, headers: H });
   }
   if (!env.AI) {
     return new Response(JSON.stringify({ ok: false, reason: 'no_ai' }), { status: 200, headers: H });
   }
   let body = {};
   try { body = await req.json(); } catch (e) {}
   const topic = String(body.topic || body.prompt || '').slice(0, 240).trim();
   if (!topic) return new Response(JSON.stringify({ ok: false, reason: 'empty' }), { status: 200, headers: H });
   // برومبت ثابت الأسلوب: خلفية سينمائية من غير وشوش ومن غير كتابة
   const prompt = 'vertical social media reel cover background, cinematic, bold graphic design, no text, no letters, no faces, high contrast, ' + topic;
   try {
     const out = await env.AI.run('@cf/black-forest-labs/flux-1-schnell', { prompt, steps: 4 });
     const b64 = out && (out.image || (out.result && out.result.image));
     if (!b64) return new Response(JSON.stringify({ ok: false, reason: 'empty_result' }), { status: 200, headers: H });
     await bumpCount(env, dKey);
     await bumpCount(env, sKey);
     return new Response(JSON.stringify({ ok: true, image: 'data:image/png;base64,' + b64, used: used + 1, cap: capC }), { status: 200, headers: H });
   } catch (e) {
     const msg = String(e && e.message || e || '');
     const quota = /quota|exceed|limit|capacity|neurons/i.test(msg);
     return new Response(JSON.stringify({ ok: false, reason: quota ? 'quota' : 'error', detail: msg.slice(0, 120) }), { status: 200, headers: H });
   }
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
 if (!geminiKeys(env).length) return new Response(JSON.stringify({ error: 'المفتاح مش مضبوط على السيرفر' }), { status: 500, headers: H });

 const prompt = buildPrompt(script, body.mood, body.pace);

 const call = await callModel(env, day, model, (key) => fetch(
 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent',
 {
 method: 'POST',
 headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
 body: JSON.stringify(
{
 contents: [{ role: 'user', parts: [{ text: prompt }] }],
 generationConfig: { temperature: 0.65, responseMimeType: 'application/json', maxOutputTokens: 4096 },
 }
 ),
 }
 ));
 const data = call.data;
 const status = call.status;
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
