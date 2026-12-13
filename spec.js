/* spec.js — المواصفات: المخطط، المحلّل الحتمي (بدون أي موديل)، وأوامر الشات.
   نفس السكريبت + نفس الخيارات = نفس المواصفات، كل مرة. */

import { pickVisual, pickMeaningVisual, CONCEPTS, BRANDS, UI_SHAPES } from './visuals.js?v=202612122200';

export const VERSION = '1.0';

export const PALETTE = {
  green:  '#02462E',
  green2: '#06553A',
  yellow: '#FEC700',
  cream:  '#FFF6DF',
  ink:    '#0A0F0C',
};

export const MOODS = {
  bold:  { ease:'outExpo',   inDur:.42, outDur:.26, stagger:.06, scale:1.00, tracking:-.01, rule:'cut',   caps:false },
  clean: { ease:'outCubic',  inDur:.55, outDur:.34, stagger:.10, scale:.94,  tracking:0,    rule:'fade',  caps:false },
  punch: { ease:'outBack',   inDur:.34, outDur:.20, stagger:.045, scale:1.06, tracking:-.015, rule:'snap', caps:true  },
};

export const FONTS = {
  display: '"Changa", "IBM Plex Sans Arabic", sans-serif',
  text:    '"IBM Plex Sans Arabic", "Changa", sans-serif',
};

const BACKGROUNDS = ['grid', 'dots', 'rays', 'solid', 'grid'];

const CTA_WORDS = ['اضغط','اختار','اشترك','نزّل','نزل','اكتب','جرّب','احجز','تواصل','كلمنا','ابعت','سجّل','سجل','ابدأ','اطلب','اللينك','لينك'];
const HOOK_WORDS = ['محتاج','عايز','عندك','فيه','ليه','إزاي','ازاي','هل','وقت','ببلاش','مجان'];

/* ───────── أدوات نصية ───────── */

const AR_DIGITS = /[\u0660-\u0669]/g;
export function toLatinDigits(s){
  return String(s).replace(AR_DIGITS, d => String(d.charCodeAt(0) - 0x0660));
}
export function words(s){
  return toLatinDigits(String(s)).split(/\s+/).filter(Boolean);
}
export function clean(s){
  return String(s).replace(/\s+/g, ' ').trim();
}

/* تقسيم السكريبت لمقاطع منطقية: سطر لكل فكرة، ثم علامات الترقيم.
   الأسطر الطويلة جدًا تُقسَّم على الفواصل. */
export function segment(text){
  const raw = String(text).replace(/\r/g, '');
  const lines = raw.split(/\n+/).map(clean).filter(Boolean);
  const out = [];
  for (const line of lines) {
    const parts = line
      .split(/(?<=[.!؟?…])\s+/)
      .map(clean)
      .filter(Boolean);
    for (let p of parts) {
      if (words(p).length > 18) {
        const chunks = p.split(/\s*[،,؛]\s*/).map(clean).filter(Boolean);
        if (chunks.length > 1) { out.push(...chunks); continue; }
      }
      out.push(p);
    }
  }
  // أي مقطع طويل يتكسّر لمقاطع قصيرة (7 كلمات) عشان المشهد ميبقاش بلوك واحد
  const short = [];
  for (const p of out) {
    const w = words(p);
    if (w.length <= 11) { short.push(p); continue; }
    for (let i = 0; i < w.length; i += 7) {
      const chunk = w.slice(i, i + 7).join(' ').trim();
      if (chunk) short.push(chunk);
    }
  }
  return short.length ? short : [];
}

function detectType(sentence, index, total, wc){
  const s = sentence.trim();
  const hasNum = /[0-9\u0660-\u0669]/.test(s);
  const pct = /[%٪]/.test(s);
  const q = /[؟?]\s*$/.test(s);
  const first = index === 0;
  const last = index === total - 1;
  const startsCta = CTA_WORDS.some(w => s.startsWith(w));
  const commas = (s.match(/[،,]/g) || []).length;

  if (first) return q || HOOK_WORDS.some(w => s.includes(w)) ? 'hook' : 'hook';
  if (last && (startsCta || wc <= 9)) return 'cta';
  if (startsCta && index >= total - 2) return 'cta';
  if (pct || (hasNum && wc <= 7)) return 'stat';
  if (commas >= 2 && wc <= 14) return 'list';
  if (q) return 'quote';
  return 'line';
}

const KEYWORDS = ['ببلاش','مجانا','مجانًا','مجاني','دقايق','دقيقة','ثانية','جديد','أول','اول','بدون','من غير','كامل','جاهز'];

function pickEmphasis(sentence){
  const ws = sentence.split(/\s+/);
  const hits = [];
  ws.forEach(w => {
    const bare = w.replace(/[^\u0621-\u064A\u0660-\u0669A-Za-z0-9%٪]/g, '');
    if (!bare) return;
    if (/[0-9\u0660-\u0669%٪]/.test(bare)) hits.push(bare);
    else if (KEYWORDS.includes(bare)) hits.push(bare);
  });
  return [...new Set(hits)].slice(0, 3);
}

/* ───────── المحلّل: سكريبت ← مواصفات ───────── */

export function parseScript(text, opts = {}){
  const pace = Number(opts.pace) || 2.6;
  const mood = MOODS[opts.mood] ? opts.mood : 'bold';
  const sentences = segment(text);
  if (!sentences.length) throw new Error('السكريبت فاضي');

  const m = MOODS[mood];
  const theme = {
    bg: PALETTE.green,
    ink: PALETTE.cream,
    accent: PALETTE.yellow,
    accent2: '#5BE49B',
    display: 'Changa',
    text: 'IBM Plex Sans Arabic',
  };

  let t = 0;
  const scenes = sentences.map((s, i) => {
    const wc = words(s).length;
    const type = detectType(s, i, sentences.length, wc);
    const hold = Math.min(6, Math.max(2, wc / pace + (type === 'hook' ? 0.35 : 0.15)));
    const t0 = +t.toFixed(3);
    const t1 = +(t + hold).toFixed(3);
    t = t1 + 0.02;
    return {
      id: 's' + (i + 1),
      t0, t1,
      type,
      text: s,
      kicker: type === 'hook' ? 'HOOK' : type === 'cta' ? 'CTA' : '',
      emphasis: pickEmphasis(s),
      bg: BACKGROUNDS[i % BACKGROUNDS.length],
    };
  });

  return normalize({
    version: VERSION,
    meta: {
      title: clean(sentences[0]).slice(0, 48),
      fps: 30, w: 1080, h: 1920,
      duration: +(t - 0.02).toFixed(3),
    },
    theme,
    motion: {
      mood,
      ease: m.ease,
      inDur: m.inDur,
      outDur: m.outDur,
      stagger: m.stagger,
      scale: m.scale,
      tracking: m.tracking,
      rule: m.rule,
    },
    footage: { src: 'none', layout: 'bottom', zoom: 115, start: 0, scope: 'all' },
    scenes,
  });
}


/* بناء المواصفات من كلام مسموع: حدود المشاهد من زمن الكلام نفسه */
/* بنقبل الشكل من الموديل كاسم ('money') أو كائن {kind,id}، وبنتأكد إنه موجود */
export function normVisual(v){
  if (!v) return undefined;
  if (typeof v === 'string') {
    const id = v.trim();
    if (CONCEPTS[id]) return { kind: 'concept', id, label: CONCEPTS[id].label };
    if (BRANDS[id]) return { kind: 'brand', id, label: BRANDS[id].label };
    if (UI_SHAPES[id]) return { kind: 'ui', id, label: UI_SHAPES[id].label };
    return undefined;
  }
  if (typeof v === 'object' && v.id) {
    if (v.kind === 'concept' && CONCEPTS[v.id]) return { kind: 'concept', id: v.id, label: CONCEPTS[v.id].label };
    if (v.kind === 'brand' && BRANDS[v.id]) return { kind: 'brand', id: v.id, label: BRANDS[v.id].label };
    if (v.kind === 'ui' && UI_SHAPES[v.id]) return { kind: 'ui', id: v.id, label: UI_SHAPES[v.id].label };
    return normVisual(String(v.id));
  }
  return undefined;
}

/* ───────── محرك الكابشن الجديد ─────────
   بنقسّم على الجُمل (ترقيم + روابط كلام) مش بعدد كلمات أعمى،
   وبنوزّع الزمن جوه الجملة على طول الكلمات، وبندمج أي مشهد قصير جدًا،
   ومفيش جملة تتقطع في نصّها. */
const AR_DANGLE = /^(في|فى|من|على|علي|عن|مع|بعد|قبل|بين|عند|حتى|خلال|أو|او|و|ثم|لكن|أن|ان|إن|اللي|الذي|التي|زي|زى|عشان|علشان|غير|كل|بعض|أي|اي|دا|ده|دي)$/;
const CONNECT = /^(وبعد|وبعدين|بعد|بعدين|وعشان|عشان|علشان|ولما|لما|وبكده|بكده|وبس|وخلاص|خلاص|طيب|يعني|المهم)$/;
function phraseWords(text){
  // نقاط القطع: ترقيم، أو رابط كلام في أوله
  const words = String(text).replace(/\s+/g,' ').trim().split(' ').filter(Boolean);
  const groups = []; let cur = [];
  const flush = () => { if (cur.length) { groups.push(cur); cur = []; } };
  for (const w of words) {
    const clean = w.replace(/[^\u0621-\u064A\w]/g,'');
    if (cur.length >= 2 && CONNECT.test(clean)) flush();
    cur.push(w);
    if (/[.؟!]$/.test(w)) flush();
  }
  flush();
  return groups;
}
function splitGroup(group, maxWords){
  // مجموعة أطول من المسموح: نقسمها عند أقرب كلمة مكمّلة للمعنى
  const out = [];
  let cur = group.slice();
  while (cur.length > maxWords) {
    let cut = maxWords;
    // نمدّ أو نقصّر لحد ما الكلمة اللي قبل القطع مش معلّقة
    const ok = (i) => {
      const w = String(cur[i] || '').replace(/[^\u0621-\u064A\w]/g,'');
      return w && !AR_DANGLE.test(w);
    };
    while (cut > 2 && !ok(cut - 1)) cut--;
    if (cut <= 2) cut = Math.min(maxWords, cur.length);
    out.push(cur.slice(0, cut));
    cur = cur.slice(cut);
  }
  if (cur.length) out.push(cur);
  return out;
}
export function specFromSpeech(segs, opts = {}){
  const mood = MOODS[opts.mood] ? opts.mood : 'bold';
  const m = MOODS[mood];
  const maxWords = Math.max(3, Math.min(9, Number(opts.maxWords) || 7));
  const minScene = Math.max(0.3, Number(opts.minScene) || 0.6);
  const list = (segs || [])
    .map(x => ({ t0: Number(x && x.t0) || 0, t1: Number(x && x.t1) || 0, text: clean(x && x.text) }))
    .filter(x => x.text && x.t1 > x.t0);
  if (!list.length) throw new Error('مفيش كلام مفهوم في الفيديو');

  // كل مقطع: جُمل → مجموعات كلمات → توزيع زمني بطول الكلمات
  const raw = [];
  for (const seg of list) {
    const dur = Math.max(0.2, seg.t1 - seg.t0);
    const groups = [];
    for (const g of phraseWords(seg.text)) groups.push(...splitGroup(g, maxWords));
    const weights = groups.map(g => g.join(' ').replace(/\s/g,'').length + g.length);
    const totalW = weights.reduce((a,b)=>a+b,0) || 1;
    let t = seg.t0;
    groups.forEach((g, i) => {
      const d = Math.max(0.35, dur * (weights[i] / totalW));
      raw.push({ t0: +t.toFixed(3), t1: +(t + d).toFixed(3), text: g.join(' ') });
      t += d;
    });
  }
  // دمج أي مشهد أقصر من الحد مع اللي قبله (أو اللي بعده لو هو الأول)
  const merged = [];
  for (const r of raw) {
    const prev = merged[merged.length - 1];
    const tooShort = (r.t1 - r.t0) < minScene || words(r.text).length < 2;
    if (prev && tooShort) {
      prev.text = (prev.text + ' ' + r.text).trim();
      prev.t1 = Math.max(prev.t1, r.t1);
    } else merged.push({ ...r });
  }
  // لو الأول قصير جدًا، ندمجه في اللي بعده
  if (merged.length > 1 && (merged[0].t1 - merged[0].t0) < minScene) {
    merged[1].t0 = merged[0].t0;
    merged[1].text = merged[0].text + ' ' + merged[1].text;
    merged.shift();
  }

  const theme = {
    bg: PALETTE.green, ink: PALETTE.cream, accent: PALETTE.yellow, accent2: '#5BE49B',
    display: 'Changa', text: 'IBM Plex Sans Arabic',
  };
  const scenes = merged.map((x, i) => {
    const type = detectType(x.text, i, merged.length, words(x.text).length);
    return {
      id: 's' + (i + 1), t0: x.t0, t1: x.t1, type, text: x.text,
      kicker: type === 'hook' ? 'HOOK' : type === 'cta' ? 'CTA' : '',
      emphasis: pickEmphasis(x.text),
      bg: BACKGROUNDS[i % BACKGROUNDS.length],
    };
  });
  const dur = scenes.length ? scenes[scenes.length - 1].t1 : 0;
  return normalize({
    version: VERSION,
    meta: { title: clean(merged[0].text).slice(0, 48), fps: 30, w: 1080, h: 1920, duration: +dur.toFixed(3) },
    theme,
    motion: { mood, ease: m.ease, inDur: m.inDur, outDur: m.outDur, stagger: m.stagger, scale: m.scale, tracking: m.tracking, rule: m.rule },
    footage: { src: 'none', layout: 'bottom', zoom: 115, start: 0, scope: 'all' },
    scenes,
  });
}

export function specFromSegments(segs, opts = {}){
  const mood = MOODS[opts.mood] ? opts.mood : 'bold';
  const m = MOODS[mood];
  const list = (segs || [])
    .map(x => ({ t0: Number(x && x.t0) || 0, t1: Number(x && x.t1) || 0, text: clean(x && x.text) }))
    .filter(x => x.text);
  if (!list.length) throw new Error('مفيش كلام مفهوم في الفيديو');

  // دمج المقاطع القصيرة جدًا مع اللي قبلها
  const merged = [];
  for (const x of list){
    const prev = merged[merged.length - 1];
    const short = (x.t1 - x.t0) < 0.9 || words(x.text).length < 3;
    if (prev && short && (prev.text.length + x.text.length) < 90){
      prev.text = prev.text + ' ' + x.text;
      prev.t1 = Math.max(prev.t1, x.t1);
    } else merged.push({ ...x });
  }
  // سقف 40 مشهد: ندمج الأقصر
  while (merged.length > 40){
    let idx = 0, best = Infinity;
    for (let i = 0; i < merged.length - 1; i++){
      const d = words(merged[i].text).length + words(merged[i + 1].text).length;
      if (d < best){ best = d; idx = i; }
    }
    merged[idx].text += ' ' + merged[idx + 1].text;
    merged[idx].t1 = merged[idx + 1].t1;
    merged.splice(idx + 1, 1);
  }

  const theme = {
    bg: PALETTE.green, ink: PALETTE.cream, accent: PALETTE.yellow, accent2: '#5BE49B',
    display: 'Changa', text: 'IBM Plex Sans Arabic',
  };
  let t = 0;
  const scenes = merged.map((x, i) => {
    const wc = words(x.text).length;
    const type = detectType(x.text, i, merged.length, wc);
    // لو عندنا زمن كلام حقيقي، الكابشن بيمشي عليه (مش توزيع متساوي)
    const hasReal = Number.isFinite(x.t0) && Number.isFinite(x.t1) && x.t1 > x.t0;
    let t0, t1;
    if (hasReal) {
      t0 = +Math.max(t, x.t0).toFixed(3);
      t1 = +Math.min(t0 + 6, Math.max(t0 + 0.6, x.t1)).toFixed(3);
    } else {
      const real = Math.min(6, Math.max(0.9, x.t1 - x.t0));
      t0 = +t.toFixed(3);
      t1 = +(t0 + real).toFixed(3);
    }
    t = t1 + 0.02;
    return {
      id: 's' + (i + 1), t0, t1, type, text: x.text,
      kicker: type === 'hook' ? 'HOOK' : type === 'cta' ? 'CTA' : '',
      emphasis: pickEmphasis(x.text),
      bg: BACKGROUNDS[i % BACKGROUNDS.length],
    };
  });

  return normalize({
    version: VERSION,
    meta: { title: clean(merged[0].text).slice(0, 48), fps: 30, w: 1080, h: 1920, duration: +(t - 0.02).toFixed(3) },
    theme,
    motion: { mood, ease: m.ease, inDur: m.inDur, outDur: m.outDur, stagger: m.stagger, scale: m.scale, tracking: m.tracking, rule: m.rule },
    footage: { src: 'none', layout: 'bottom', zoom: 115, start: 0, scope: 'all' },
    scenes,
  });
}


/* وصف الموشن بكلام العميل: بنفهم منه الألوان والحركة والخلفية ونطبّقه على المواصفات */
const BRIEF_COLORS = [
  { re: /اسود|أسود|سودة|سودا|black/i, bg: '#0B0F0D', ink: '#FFF6DF', label: 'خلفية سودة' },
  { re: /ابيض|أبيض|بيضا|white/i, bg: '#F5F1E6', ink: '#12211A', label: 'خلفية بيضا' },
  { re: /ازرق|أزرق|blue/i, accent: '#2E6BE2', label: 'لمسة زرقا' },
  { re: /احمر|أحمر|red/i, accent: '#E23B2E', label: 'لمسة حمرا' },
  { re: /برتقالي|orange/i, accent: '#F97316', label: 'لمسة برتقالي' },
  { re: /بنفسجي|موف|purple/i, accent: '#7C3AED', label: 'لمسة بنفسجي' },
  { re: /اخضر|أخضر|green/i, bg: '#02462E', ink: '#FFF6DF', label: 'خلفية خضرا' },
  { re: /اصفر|أصفر|yellow/i, accent: '#FEC700', label: 'لمسة صفرا' },
];
const BRIEF_BG = [
  { re: /شبكة|جريد|grid/i, bg: 'grid', label: 'خلفية شبكة' },
  { re: /نقط|نقاط|dots/i, bg: 'dots', label: 'خلفية نقط' },
  { re: /أشعة|اشعة|شعاع|rays/i, bg: 'rays', label: 'خلفية أشعة' },
  { re: /سادة|ساده|فاضي|بسيطة|solid/i, bg: 'solid', label: 'خلفية سادة' },
];
const BRIEF_UNSUPPORTED = [
  { re: /موسيقى|موسيقي|أغنية|اغنية|music/i, label: 'موسيقى خلفية' },
  { re: /صوت (ست|بنت|راجل|ولد)|فويس اوفر/i, label: 'صوت تاني غير الصوت الحالي' },
  { re: /3d|ثلاثي|مجسم/i, label: 'عناصر ثلاثية الأبعاد' },
  { re: /كرتون|أنيميشن كرتون|انيميشن كرتون/i, label: 'رسوم كرتون' },
  { re: /فيديو تاني|مشاهد حقيقية|لقطات حقيقية/i, label: 'لقطات فيديو جاهزة' },
  { re: /ترجمة|سبتايتل|subtitle/i, label: 'ترجمة مكتوبة' },
];

export function applyMotionBrief(spec, text){
  const brief = clean(String(text || ''));
  const applied = [];
  const unsupported = [];
  if (!brief) return { spec, applied, unsupported };
  const out = JSON.parse(JSON.stringify(spec));
  out.theme = out.theme || {};
  out.motion = out.motion || {};

  for (const c of BRIEF_COLORS) {
    if (!c.re.test(brief)) continue;
    if (c.bg) { out.theme.bg = c.bg; }
    if (c.ink) { out.theme.ink = c.ink; }
    if (c.accent) { out.theme.accent = c.accent; }
    applied.push(c.label);
  }
  for (const b of BRIEF_BG) {
    if (!b.re.test(brief)) continue;
    out.scenes = (out.scenes || []).map(sc => ({ ...sc, bg: b.bg }));
    applied.push(b.label);
    break;
  }
  // الحركة
  if (/سريع|سريعة|سرعة|نشيط|حماسي|punchy|fast/i.test(brief)) {
    Object.assign(out.motion, MOODS.punch, { mood: 'punch' });
    applied.push('حركة سريعة');
  } else if (/هادي|هادية|بسيط|بسيطة|ناعم|ناعمة|slow|calm/i.test(brief)) {
    Object.assign(out.motion, MOODS.clean, { mood: 'clean' });
    applied.push('حركة هادية');
  } else if (/جريء|جريئة|قوي|قوية|bold/i.test(brief)) {
    Object.assign(out.motion, MOODS.bold, { mood: 'bold' });
    applied.push('حركة جريئة');
  }
  // حجم الخط
  if (/خط كبير|خط عريض|نص كبير|كبير/i.test(brief)) { out.motion.scale = Math.max(1.04, Number(out.motion.scale) || 1); applied.push('خط أكبر'); }
  if (/خط صغير|نص صغير|صغير/i.test(brief)) { out.motion.scale = Math.min(0.96, Number(out.motion.scale) || 1); applied.push('خط أصغر'); }
  // كابشن أطول أو أقصر على الشاشة
  if (/كلام اكتر|كلام أكثر|نص اكتر/i.test(brief)) { out.motion.moreText = true; applied.push('كلام أكتر على الشاشة'); }

  for (const u of BRIEF_UNSUPPORTED) if (u.re.test(brief)) unsupported.push(u.label);

  return { spec: normalize(out), applied: [...new Set(applied)], unsupported: [...new Set(unsupported)] };
}

/* ترتيب زمني إجباري + تصحيح قيم، عشان أي مواصفات ملخبطة تفضل تشتغل */
export function normalize(spec){
  const s = JSON.parse(JSON.stringify(spec));
  s.version = s.version || VERSION;
  s.meta = s.meta || {};
  s.meta.fps = Math.min(60, Math.max(12, Number(s.meta.fps) || 30));
  s.meta.w = 1080;
  s.meta.h = 1920;
  s.theme = Object.assign({ bg:'#02462E', ink:'#FFF6DF', accent:'#FEC700', accent2:'#5BE49B',
    display:'Changa', text:'IBM Plex Sans Arabic' }, s.theme || {});
  s.motion = Object.assign({ mood:'bold', ease:'outExpo', inDur:.42, outDur:.26, stagger:.06, scale:1, tracking:0, rule:'cut' }, s.motion || {});
  s.footage = Object.assign({ src:'none', layout:'bottom', zoom:115, start:0, scope:'all', offsetX:0, offsetY:0 }, s.footage || {});

  let t = 0;
  s.scenes = (s.scenes || []).map((sc, i) => {
    // الشكل: الموديل ممكن يحدده، وإلا بنستنتجه من الكلام
    if (sc.visual === undefined) sc.visual = pickMeaningVisual(sc.text) || pickVisual(sc.text) || null;
    const wc = words(sc.text || '').length;
    const dur = Math.max(0.6, (Number(sc.t1) - Number(sc.t0)) || (wc / 2.6 + 0.4));
    const t0 = +t.toFixed(3);
    const t1 = +(t + dur).toFixed(3);
    t = t1 + 0.02;
    return {
      id: sc.id || 's' + (i + 1),
      t0, t1,
      type: sc.type || 'line',
      text: clean(sc.text || ''),
      kicker: sc.kicker || '',
      emphasis: Array.isArray(sc.emphasis) ? sc.emphasis : [],
      bg: sc.bg || BACKGROUNDS[i % BACKGROUNDS.length],
      visual: sc.visual !== undefined ? sc.visual : (pickMeaningVisual(sc.text) || pickVisual(sc.text) || null),
    };
  });
  // مشهد طويل يتقسّم لمشاهد قصيرة، وكل واحد ياخد جزء من الزمن بنسبة كلامه
  const expanded = [];
  for (const sc of s.scenes) {
    const w = words(sc.text);
    if (w.length <= 11) { expanded.push(sc); continue; }
    const dur = Math.max(0.6, sc.t1 - sc.t0);
    const size = 7;
    const parts = [];
    for (let i = 0; i < w.length; i += size) parts.push(w.slice(i, i + size).join(' '));
    const totalW = parts.reduce((a, p) => a + words(p).length, 0) || 1;
    let acc = sc.t0;
    parts.forEach((pt, i) => {
      const share = dur * (words(pt).length / totalW);
      const isLast = i === parts.length - 1;
      expanded.push({
        ...sc,
        id: sc.id + '_' + (i + 1),
        text: pt,
        t0: +acc.toFixed(3),
        t1: +((isLast ? sc.t1 : acc + share)).toFixed(3),
        type: i === 0 ? sc.type : 'line',
        kicker: i === 0 ? sc.kicker : '',
        emphasis: [],
        visual: undefined,
      });
      acc += share;
    });
  }
  s.scenes = expanded.map(sc => ({ ...sc, visual: sc.visual !== undefined ? sc.visual : (pickMeaningVisual(sc.text) || pickVisual(sc.text) || null) }));
  s.meta.duration = +(Math.max(0, s.scenes.length ? s.scenes[s.scenes.length - 1].t1 : 0)).toFixed(3);
  s.meta.duration = +(Math.max(0, t - 0.02)).toFixed(3);
  s.meta.duration = +(Math.max(0, s.scenes.length ? s.scenes[s.scenes.length - 1].t1 : 0)).toFixed(3);
  if (!s.meta.title) s.meta.title = (s.scenes[0] && s.scenes[0].text || 'ريل').slice(0, 48);
  return s;
}

/* ───────── أوامر الشات (حتمية، بلا موديل) ───────── */

const COLORS = {
  'أخضر': '#FEC700', 'اخضر': '#FEC700', 'green': '#FEC700',
  'أصفر': '#FEC700', 'اصفر': '#FEC700', 'yellow': '#FEC700',
  'برتقالي': '#FF7A2F', 'orange': '#FF7A2F',
  'أزرق': '#4EA8FF', 'ازرق': '#4EA8FF', 'blue': '#4EA8FF',
  'أحمر': '#FF5C5C', 'احمر': '#FF5C5C', 'red': '#FF5C5C',
  'بنفسجي': '#B28BFF', 'purple': '#B28BFF',
  'أبيض': '#FFFFFF', 'ابيض': '#FFFFFF', 'white': '#FFFFFF',
  'ذهبي': '#E8B84B', 'gold': '#E8B84B',
};
const BGCOLORS = {
  'أخضر': '#02462E', 'اخضر': '#02462E', 'green': '#02462E',
  'أسود': '#0A0F0C', 'اسود': '#0A0F0C', 'black': '#0A0F0C',
  'كحلي': '#101B2E', 'navy': '#101B2E',
  'أبيض': '#F7F3E8', 'ابيض': '#F7F3E8', 'white': '#F7F3E8',
};

/* بيرجّع {spec, reply} — أو {reply} لو الأمر مفهوم كسؤال بس */
export function applyCommand(spec, input, opts = {}){
  const txt = clean(input);
  const low = txt.toLowerCase();
  let s = JSON.parse(JSON.stringify(spec));

  // لون
  const colorHit = Object.keys(COLORS).find(k => txt.includes(k));
  const bgHit = Object.keys(BGCOLORS).find(k => txt.includes(k));
  if (/لون|ألوان|الوان|color/.test(low) && colorHit) {
    s.theme.accent = COLORS[colorHit];
    return { spec: normalize(s), reply: `تمام — خليت لون التمييز ${colorHit} (${COLORS[colorHit]}). عايز الخلفية كمان؟ قول "خلفية سودة".` };
  }
  if (/خلفية|خلفيه|background/.test(low) && bgHit) {
    s.theme.bg = BGCOLORS[bgHit];
    s.theme.ink = ['#F7F3E8'].includes(BGCOLORS[bgHit]) ? '#0A0F0C' : '#FFF6DF';
    return { spec: normalize(s), reply: `خلفية ${bgHit} — وظّبت لون الكلام معاها.` };
  }

  // مزاج
  if (/جريء|جريئ|bold/.test(low)) return withMood(s, 'bold', 'جريء');
  if (/نظيف|هادي|هادئ|clean|calm/.test(low)) return withMood(s, 'clean', 'نظيف');
  if (/حماس|حماسي|punch|طاقة/.test(low)) return withMood(s, 'punch', 'حماسي');

  // سرعة
  if (/أسرع|اسرع|سرّع|سرع|faster/.test(low)) {
    const p = Math.min(4.2, (Number(opts.pace) || 2.6) + 0.5);
    return { repace: p, reply: `خرّيت السرعة شوية (${p.toFixed(1)} كلمة/ث). المدة بقت أقصر.` };
  }
  if (/أبطأ|ابطأ|بطّء|بطء|slower/.test(low)) {
    const p = Math.max(1.6, (Number(opts.pace) || 2.6) - 0.4);
    return { repace: p, reply: `هدّيت السرعة (${p.toFixed(1)} كلمة/ث). المدة بقت أطول.` };
  }

  // مدة
  const durM = low.match(/(\d+(?:\.\d+)?)\s*(?:ث|ثانية|ثواني|sec|s\b)/);
  if (durM && /مدة|خلي|خليه|خليها|اقصر|أقصر|duration|length/.test(low)) {
    const target = Math.max(3, Number(durM[1]));
    const k = target / (s.meta.duration || target);
    s.scenes = s.scenes.map(sc => ({ ...sc, t1: +(sc.t0 + (sc.t1 - sc.t0) * k).toFixed(3) }));
    return { spec: normalize(s), reply: `ظبطت المدة على ${target} ثانية تقريبًا.` };
  }

  // عنوان
  const titleM = txt.match(/(?:العنوان|عنوان|title)\s*[:：]?\s*(.{2,60})/i);
  if (titleM) {
    s.meta.title = clean(titleM[1]);
    return { spec: normalize(s), reply: `العنوان بقى: ${s.meta.title}` };
  }

  // غيّر المشهد N
  const scM = txt.match(/(?:مشهد|scene)\s*(\d+)/i);
  const replM = txt.match(/[:：]\s*(.+)$/);
  if (scM && replM) {
    const i = Number(scM[1]) - 1;
    if (i >= 0 && i < s.scenes.length) {
      s.scenes[i].text = clean(replM[1]);
      s.scenes[i].emphasis = pickEmphasis(s.scenes[i].text);
      return { spec: normalize(s), reply: `عدّلت المشهد ${i + 1}: «${s.scenes[i].text}»` };
    }
    return { reply: `مفيش مشهد رقم ${scM[1]} — عندنا ${s.scenes.length} مشاهد.` };
  }

  // امسح مشهد N
  const delM = txt.match(/(?:امسح|احذف|شيل|delete|remove)\s*(?:مشهد)?\s*(\d+)/i);
  if (delM) {
    const i = Number(delM[1]) - 1;
    if (i >= 0 && i < s.scenes.length && s.scenes.length > 1) {
      const gone = s.scenes.splice(i, 1)[0];
      return { spec: normalize(s), reply: `شلت المشهد ${i + 1} («${gone.text.slice(0, 30)}…»). باقي ${s.scenes.length} مشاهد.` };
    }
    return { reply: 'مش قادر أشيل المشهد ده — رقم غلط أو آخر مشهد فاضل.' };
  }

  // زود مشهد
  const addM = txt.match(/(?:زود|اضف|أضف|add)\s*(?:مشهد)?\s*[:：]?\s*(.{3,120})/i);
  if (addM && /زود|اضف|أضف|add/i.test(txt)) {
    const i = s.scenes.length;
    s.scenes.push({
      id: 's' + (i + 1), t0: 0, t1: 2.5, type: 'line',
      text: clean(addM[1]), kicker: '', emphasis: pickEmphasis(addM[1]), bg: BACKGROUNDS[i % BACKGROUNDS.length],
    });
    return { spec: normalize(s), reply: `زوّدت مشهد في الآخر: «${clean(addM[1])}» — بقى ${s.scenes.length} مشاهد.` };
  }

  // إعادة بناء من سكريبت جديد
  if (words(txt).length >= 6 && !/^(ليه|ازاي|إزاي|ايه|إيه)/.test(txt)) {
    return { rebuilt: true, reply: null };
  }

  return {
    reply: 'مش لاقي أمر واضح في الكلام ده. جرّب:\n• «خلي اللون برتقالي»\n• «خلفية سودة»\n• «خليه أسرع»\n• «المدة 20 ثانية»\n• «غيّر المشهد 2: نص جديد»\n• «زود مشهد: آخر سطر»\n• «امسح مشهد 3»\n• أو الصق سكريبت جديد وأنا أعيد البناء.',
  };
}

function withMood(s, mood, label){
  const m = MOODS[mood];
  s.motion = { ...s.motion, mood, ease: m.ease, inDur: m.inDur, outDur: m.outDur, stagger: m.stagger, scale: m.scale, tracking: m.tracking, rule: m.rule };
  return { spec: normalize(s), reply: `غيّرت المزاج لـ«${label}» — الحركة والإيقاع اتغيّروا معاه.` };
}

export function summarize(spec){
  return {
    title: spec.meta.title,
    duration: spec.meta.duration,
    scenes: spec.scenes.length,
    fps: spec.meta.fps,
    size: spec.meta.w + '×' + spec.meta.h,
    accent: spec.theme.accent,
    bg: spec.theme.bg,
  };
}
