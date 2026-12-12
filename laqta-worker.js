/* laqta-worker.js — وسيط Cloudflare Worker بين الموقع والموديل.
   المفتاح هنا بس (سر في الـ Worker). الموقع بيبعت توكن العميل، والـ Worker يتحقق منه
   ويستدعي Gemini ويرجّع spec JSON. مفيش مفتاح في الصفحة ولا في الريبو.

   النشر: Workers & Pages ← Create Worker ← الصق الملف ده.
   Secrets/Variables:
     GEMINI_KEY     (Secret)  مفتاح Gemini
     TOKENS         (Text)    {"ahmed":"lq_xxx","customer2":"lq_yyy"} أو "lq_xxx,lq_yyy"
     DAILY_CAP      (Text)    أقصى طلب لكل توكن في اليوم (افتراضي 40)
     ALLOWED_ORIGIN (Text)    https://workbykomsan-lang.github.io
     MODEL          (Text)    gemini-3.5-flash-lite
   KV (اختياري لكن مفضل): اربط namespace باسم USAGE لتخزين العدّاد.
*/

const DEFAULT_ORIGIN = 'https://workbykomsan-lang.github.io';
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_CAP = 40;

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

function cors(origin, allowed){
  const ok = origin && (origin === allowed || /^http:\/\/localhost(:\d+)?$/.test(origin) || /^http:\/\/127\.0\.0\.1(:\d+)?$/.test(origin));
  return {
    'Access-Control-Allow-Origin': ok ? origin : allowed,
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, x-laqta-token',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function tokensOf(env){
  const raw = (env.TOKENS || '').trim();
  if (!raw) return [];
  if (raw.startsWith('{')) {
    try {
      const o = JSON.parse(raw);
      return Object.entries(o).map(([name, token]) => ({ name, token: String(token) }));
    } catch (e) { return []; }
  }
  return raw.split(/[,\s]+/).filter(Boolean).map((token, i) => ({ name: 'user' + (i + 1), token }));
}

function dayKey(){ return new Date().toISOString().slice(0, 10); }

async function getCount(env, token){
  if (!env.USAGE) return 0;
  const v = await env.USAGE.get('c:' + token + ':' + dayKey());
  return v ? Number(v) : 0;
}
async function bumpCount(env, token){
  if (!env.USAGE) return null;
  const k = 'c:' + token + ':' + dayKey();
  const n = (await getCount(env, token)) + 1;
  await env.USAGE.put(k, String(n), { expirationTtl: 60 * 60 * 24 * 40 });
  return n;
}

async function readJSON(req){
  try { return await req.json(); } catch (e) { return null; }
}

export default {
  async fetch(req, env){
    const url = new URL(req.url);
    const origin = req.headers.get('origin') || '';
    const allowed = env.ALLOWED_ORIGIN || DEFAULT_ORIGIN;
    const H = { 'Content-Type': 'application/json; charset=utf-8', ...cors(origin, allowed) };

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: H });

    if (url.pathname === '/' || url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true, service: 'laqta-proxy', model: env.MODEL || DEFAULT_MODEL }), { status: 200, headers: H });
    }

    if (url.pathname !== '/api/spec' && url.pathname !== '/api/usage') {
      return new Response(JSON.stringify({ error: 'مسار غير معروف' }), { status: 404, headers: H });
    }

    // لوحة الاستخدام
    if (url.pathname === '/api/usage') {
      if (!env.ADMIN_TOKEN || req.headers.get('x-admin-token') !== env.ADMIN_TOKEN) {
        return new Response(JSON.stringify({ error: 'محتاج توكن أدمن' }), { status: 401, headers: H });
      }
      const out = [];
      for (const t of tokensOf(env)) {
        out.push({ name: t.name, used_today: await getCount(env, t.token), cap: Number(env.DAILY_CAP || DEFAULT_CAP) });
      }
      return new Response(JSON.stringify({ day: dayKey(), tokens: out }), { status: 200, headers: H });
    }

    if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'استخدم POST' }), { status: 405, headers: H });

    const token = (req.headers.get('x-laqta-token') || '').trim();
    if (!token) return new Response(JSON.stringify({ error: 'مفيش توكن. اكتب توكن الوصول في الإعدادات.' }), { status: 401, headers: H });
    const known = tokensOf(env).some(t => t.token === token);
    if (!known) return new Response(JSON.stringify({ error: 'التوكن غير معروف أو متوقف' }), { status: 403, headers: H });

    const cap = Number(env.DAILY_CAP || DEFAULT_CAP);
    const used = await getCount(env, token);
    if (cap > 0 && used >= cap) {
      return new Response(JSON.stringify({ error: 'وصلت الحد اليومي (' + cap + ' طلب). جرّب بكرة أو كلّم صاحب الموقع.', used, cap }), { status: 429, headers: H });
    }

    const body = await readJSON(req);
    const script = body && typeof body.script === 'string' ? body.script.trim() : '';
    if (!script) return new Response(JSON.stringify({ error: 'السكريبت فاضي' }), { status: 400, headers: H });
    if (script.length > 8000) return new Response(JSON.stringify({ error: 'السكريبت طويل جدًا (أقصى 8000 حرف)' }), { status: 400, headers: H });
    if (!env.GEMINI_KEY) return new Response(JSON.stringify({ error: 'المفتاح مش مضبوط على السيرفر' }), { status: 500, headers: H });

    const model = env.MODEL || DEFAULT_MODEL;
    const prompt = buildPrompt(script, body.mood, body.pace);

    let data = null, status = 500, errText = '';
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

    const after = await bumpCount(env, token);
    return new Response(JSON.stringify({ spec, provider: 'gemini', model, used: after, cap }), { status: 200, headers: H });
  },
};
