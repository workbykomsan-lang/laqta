/* render.js — محرّك الرسم. كل إطار دالة حتمية في (المواصفات، الزمن).
   مفيش Math.random ولا Date.now ولا أي حالة خارجية: نفس t = نفس البكسل. */

import { FONTS } from './spec.js?v=202612122500';
import { drawVisual, pickVisual, pickMeaningVisual, BRANDS } from './visuals.js?v=202612122500';
import { ICON_PATHS } from './icons-data.js?v=202612122044';

export const W = 1080, H = 1920;

/* ───────── easing ───────── */
const EASE = {
  outExpo:  p => p === 1 ? 1 : 1 - Math.pow(2, -10 * p),
  outCubic: p => 1 - Math.pow(1 - p, 3),
  outBack:  p => { const c = 1.70158; const q = p - 1; return 1 + (c + 1) * q * q * q + c * q * q; },
  outQuint: p => 1 - Math.pow(1 - p, 5),
  inOut:    p => p < .5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2,
};
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = (name, p) => (EASE[name] || EASE.outExpo)(clamp(p));

/* ───────── نص ───────── */
const PUNCT = /^[^\u0621-\u064A\u0660-\u0669A-Za-z0-9%٪#]+|[^\u0621-\u064A\u0660-\u0669A-Za-z0-9%٪#]+$/g;
const norm = s => String(s).replace(PUNCT, '');

function tokensOf(text, emphasis){
  const em = new Set((emphasis || []).map(norm));
  return text.split(/\s+/).filter(Boolean).map(w => ({ w, em: em.has(norm(w)) }));
}

function wrap(ctx, toks, maxW){
  const lines = []; let cur = []; let curW = 0;
  const sp = ctx.measureText(' ').width;
  for (const tk of toks) {
    const w = ctx.measureText(tk.w).width;
    const add = cur.length ? w + sp : w;
    if (cur.length && curW + add > maxW) { lines.push(cur); cur = [tk]; curW = w; }
    else { cur.push(tk); curW += add; }
  }
  if (cur.length) lines.push(cur);
  return balanceLines(ctx, lines, maxW);
}

/* توزيع الأسطر: مفيش سطر بكلمة واحدة لو ينفع غير كده، وبنوازن عدد الكلمات
   والعرض بين السطور (سطرين متوازنين أحسن من تلاتة مكسّرين). */
function lineW(ctx, line){
  const sp = ctx.measureText(' ').width;
  return line.reduce((a, tk, i) => a + ctx.measureText(tk.w).width + (i ? sp : 0), 0);
}
function balanceLines(ctx, lines, maxW){
  if (lines.length < 2) return lines;
  const out = lines.map(l => l.slice());
  const short = (l) => l.length === 1 || (l.length === 2 && l.every(tk => tk.w.length <= 3));
  // سطر أخير فيه كلمة واحدة: نسحب كلمات من اللي قبله لحد ما يبقى سطر حقيقي
  let guard = 0;
  while (out.length > 1 && short(out[out.length - 1]) && guard++ < 8) {
    const prev = out[out.length - 2];
    if (prev.length <= 2) break;
    const moved = prev.pop();
    const cand = [moved, ...out[out.length - 1]];
    if (lineW(ctx, cand) <= maxW) out[out.length - 1] = cand;
    else break;
  }
  // توازن عام: لو فرق عدد الكلمات كبير، ننقل من الأطول للأقصر لو العرض سامح
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (let i = 0; i < out.length - 1; i++) {
      const a = out[i], b = out[i + 1];
      if (a.length - b.length >= 2) {
        const cand = [a[a.length - 1], ...b];
        if (lineW(ctx, cand) <= maxW) { out[i] = a.slice(0, -1); out[i + 1] = cand; moved = true; }
      }
    }
    if (!moved) break;
  }
  return out.filter(l => l.length);
}

function setFont(ctx, size, weight, family){
  ctx.font = `${weight} ${Math.round(size)}px ${family}`;
}

/* يختار أكبر حجم خط يدخل في المساحة، ويرجّع الأسطر */
const _fitCache = new Map();
function fit(ctx, text, emphasis, box, o){
  const { weight = 700, family = FONTS.display, maxSize = 110, minSize = 34, lineH = 1.28 } = o;
  const key = [text, (emphasis||[]).join(','), Math.round(box.w), Math.round(box.h), weight, family, maxSize, minSize, lineH].join('|');
  const hit = _fitCache.get(key);
  if (hit) return hit;
  let size = maxSize;
  while (size >= minSize) {
    setFont(ctx, size, weight, family);
    const lines = wrap(ctx, tokensOf(text, emphasis), box.w);
    const h = lines.length * size * lineH;
    const widest = Math.max(...lines.map(l => l.reduce((a, tk, i) => a + ctx.measureText(tk.w).width + (i ? ctx.measureText(' ').width : 0), 0)));
    if (h <= box.h && widest <= box.w) {
      const res = { size, lines, lineH, family, weight };
      cacheFit(ctx, key, res);
      return res;
    }
    size -= 4;
  }
  setFont(ctx, minSize, weight, family);
  const res2 = { size: minSize, lines: wrap(ctx, tokensOf(text, emphasis), box.w), lineH, family, weight };
  cacheFit(ctx, key, res2);
  return res2;
}
/* بنخزّن عرض كل كلمة مع نتيجة التنسيق: الرسم بعد كده مبيقيسش تاني */
function cacheFit(ctx, key, res){
  if (_fitCache.size > 300) _fitCache.clear();
  _fitCache.set(key, res);
}

function drawLines(ctx, fitRes, cx, cy, color, accent, opts = {}){
  const { size, lines, lineH, family, weight } = fitRes;
  // الخط بيتظبط هنا دايمًا: نتائج التنسيق بقت متخزّنة، وممكن ترجع من غير ما تحط خط
  setFont(ctx, size, weight, family);
  const lh = size * lineH;
  const total = lines.length * lh;
  const sp = ctx.measureText(' ').width;
  ctx.textBaseline = 'middle';
  ctx.direction = 'rtl';
  let bottom = cy;
  lines.forEach((line, li) => {
    const y = cy - total / 2 + lh / 2 + li * lh;
    const widths = line.map(tk => {
      if (tk._w == null) tk._w = ctx.measureText(tk.w).width;
      return tk._w;
    });
    const lineW = widths.reduce((a, b) => a + b, 0) + sp * (line.length - 1);
    // RTL: أول كلمة منطقية = أقصى اليمين. نرسم من الشمال لليمين بترتيب معكوس.
    let x = cx - lineW / 2;
    for (let i = line.length - 1; i >= 0; i--) {
      const tk = line[i];
      ctx.textAlign = 'left';
      ctx.fillStyle = tk.em ? accent : color;
      ctx.fillText(tk.w, x, y);
      x += widths[i] + sp;
    }
    bottom = y + lh / 2;
  });
  return bottom;
}

/* ───────── خلفيات ───────── */
function bg(ctx, kind, th, t){
  ctx.fillStyle = th.bg;
  ctx.fillRect(0, 0, W, H);
  const accent = th.accent;
  ctx.save();
  if (kind === 'grid') {
    const step = 90, drift = (t * 14) % step;
    ctx.strokeStyle = hexA(accent, .10);
    ctx.lineWidth = 2;
    for (let x = -step + drift; x < W + step; x += step) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = -step + drift; y < H + step; y += step) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  } else if (kind === 'dots') {
    const step = 74, drift = (t * 10) % step;
    ctx.fillStyle = hexA(accent, .16);
    for (let y = -step + drift; y < H + step; y += step)
      for (let x = (Math.round(y / step) % 2 ? step / 2 : 0) - step; x < W + step; x += step) {
        ctx.beginPath(); ctx.arc(x, y, 3.2, 0, 6.2832); ctx.fill();
      }
  } else if (kind === 'band') {
    // شريط لون تاني في النص + تدرّج هادي
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, hexA(th.accent2 || accent, .28));
    g.addColorStop(.55, hexA(th.bg, 0));
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = hexA(th.accent2 || accent, .22);
    ctx.fillRect(0, H * .52, W, 6);
  } else if (kind === 'rays') {
    const cx = W * .5, cy = H * .34;
    ctx.translate(cx, cy); ctx.rotate(t * .12);
    for (let i = 0; i < 14; i++) {
      ctx.rotate(6.2832 / 14);
      const g = ctx.createLinearGradient(0, 0, 0, 1400);
      g.addColorStop(0, hexA(accent, .13)); g.addColorStop(1, hexA(accent, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(120, 1500); ctx.lineTo(-120, 1500); ctx.closePath(); ctx.fill();
    }
  }
  ctx.restore();

  // تعتيم خفيف فوق وتحت عشان النص يبان
  const g2 = ctx.createLinearGradient(0, 0, 0, H);
  g2.addColorStop(0, hexA('#000000', .22));
  g2.addColorStop(.35, hexA('#000000', 0));
  g2.addColorStop(.72, hexA('#000000', 0));
  g2.addColorStop(1, hexA('#000000', .30));
  ctx.fillStyle = g2; ctx.fillRect(0, 0, W, H);
}

function hexA(hex, a){
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/* ───────── إطار الفيديو ───────── */
function roundRect(ctx, x, y, w, h, r){
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

let _lastFrame = null;
function drawVideoCover(ctx, video, x, y, w, h, zoom, radius, circle, offX, offY){
  // لو مفيش إطار جاهز نرسمش صندوق فاضي — الصندوق الفاضي بيبان كأن الريل بايظ
  // الكادر ممكن يكون canvas (لما بنفك الفيديو بنفسنا)، فبناخد مقاسه من width/height
  const cw = video && (video.videoWidth || video.width);
  const chh = video && (video.videoHeight || video.height);
  if (!video || !cw || !chh) return;
  const ready = video.readyState === undefined || video.readyState >= 2;
  const vw = cw, vh = chh;
  const s = Math.max(w / vw, h / vh) * (zoom / 100);
  const dw = vw * s, dh = vh * s;
  ctx.save();
  if (circle) {
    ctx.beginPath(); ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) / 2, 0, 6.2832); ctx.clip();
  } else {
    roundRect(ctx, x, y, w, h, radius); ctx.clip();
  }
  const ox = (Number(offX) || 0) * w, oy = (Number(offY) || 0) * h;
  const dx = x + (w - dw) / 2 + ox, dy = y + (h - dh) / 2 + oy;
  try {
    // أثناء القفز بين الفريمات، العنصر بيفضل عنده آخر فريم مرسوم — بنرسمه بدل ما نسيب المكان فاضي
    ctx.drawImage(video, dx, dy, dw, dh);
    if (video.paused && video.videoWidth) {
      // نحتفظ بآخر فريم سليم عشان أي لحظة القفز متبقاش صندوق فاضي
      if (!_lastFrame || _lastFrame.width !== video.videoWidth) {
        _lastFrame = document.createElement('canvas');
        _lastFrame.width = video.videoWidth; _lastFrame.height = video.videoHeight;
      }
      try { _lastFrame.getContext('2d').drawImage(video, 0, 0); } catch (e3) {}
    }
  } catch (e) {
    if (_lastFrame) { try { ctx.drawImage(_lastFrame, dx, dy, dw, dh); } catch (e2) {} }
  }
  ctx.restore();
  if (!circle) {
    ctx.save();
    roundRect(ctx, x, y, w, h, radius);
    ctx.strokeStyle = hexA('#FFFFFF', .18); ctx.lineWidth = 3; ctx.stroke();
    ctx.restore();
  }
}


/* العنوان على الشاشة: 3-6 كلمات، ولازم ينتهي بكلمة تكمّل المعنى
   (مش حرف جر أو عطف زي «على» أو «و» اللي محتاج اللي بعده). */
const DANGLING = /^(على|علي|في|فى|من|إلى|الى|عن|مع|بعد|قبل|بين|عند|لدى|حتى|منذ|خلال|نحو|ضد|بدون|حسب|أو|او|و|ثم|لكن|أن|ان|إن|اللي|الذي|التي|كما|أي|اي|كل|بعض|غير|سوى|عبر|حول|خارج|داخل|أمام|امام|وراء|تحت|فوق|عشان|علشان|زي|زى|إلا|الا|قد|لقد|هل|يا)$/;

function isDangling(w){
  const c = String(w || '').replace(/[^\u0600-\u06FF\w]/g, '');
  if (!c) return true;
  if (DANGLING.test(c)) return true;
  // «وكان»، «وبعد»... حرف عطف في أول الكلمة برضه معلّق
  if (/^و/.test(c) && c.length > 2 && DANGLING.test(c.slice(1))) return true;
  return false;
}

export function splitHeadline(text, emphasis){
  const ws = String(text).trim().split(/\s+/).filter(Boolean);
  // الجملة القصيرة بتتكتب كلها زي ما اتقالت — مفيش كلمة تتشال
  if (ws.length <= 7) return { head: ws.join(' '), rest: '' };
  let idx = -1;
  const em = (emphasis || []).map(e => String(e).replace(/[^\u0600-\u06FF\w]/g, ''));
  if (em.length) {
    idx = ws.findIndex(w => { const c = w.replace(/[^\u0600-\u06FF\w]/g, ''); return em.some(e => e && (c.includes(e) || e.includes(c))); });
  }
  let start = idx > 2 ? idx - 2 : 0;
  let n = Math.min(5, Math.max(3, ws.length - start));

  // نمدّ العنوان لحد ما ينتهي بكلمة تكمّل المعنى
  const fits = (k) => {
    const w = String(ws[start + k - 1] || '').replace(/[^\u0600-\u06FF\w]/g, '');
    if (isDangling(w)) return false;
    // كلمة بتبدأ بـ«و» غالبًا محتاجة اللي بعدها («واضغط نشر»)
    if (/^و/.test(w) && start + k < ws.length && w.length <= 7) return false;
    return true;
  };
  let guard = 0;
  while (!fits(n) && start + n < ws.length && n < 8 && guard++ < 10) n++;
  while (!fits(n) && n > 2 && guard++ < 20) n--;
  if (!fits(n)) {
    // مفيش نافذة كويسة من النص ده: نبدأ من أول الجملة
    start = 0; n = Math.min(5, ws.length);
    guard = 0;
    while (!fits(n) && n < Math.min(8, ws.length) && guard++ < 10) n++;
    while (!fits(n) && n > 2 && guard++ < 20) n--;
  }

  // لو النافذة سايبة كلمة واحدة في الأول، نبدأ من أول الجملة بدل ما نرميها
  if (start === 1 && ws.length <= 9) { start = 0; n = Math.min(8, ws.length); }
  // وكلمة واحدة في الآخر تتضم في العنوان
  if (ws.length - (start + n) === 1 && n < 8) n++;
  const head = ws.slice(start, start + n).join(' ');
  const after = ws.slice(start + n).join(' ');
  const before = ws.slice(0, start).join(' ');
  const count = (x) => x.split(/\s+/).filter(Boolean).length;
  const rest = count(after) >= 2 ? after : (count(before) >= 2 ? before : '');
  return { head, rest };
}

/* ───────── تصاميم القوالب ─────────
   كل قالب مدرسة تصميم مستقلة: تركيب مختلف، معالجة خط مختلفة، مكان مختلف للفيديو،
   وحركة دخول وخروج مختلفة. مش نفس التخطيط بلون تاني. */
let _push = 1;
function dFoot(ctx, spec, t, assets, sc, rect){
  if (!assets.video || !spec.footage || spec.footage.src !== 'upload') return false;
  const z = Number(spec.footage.zoom) || 115;
  // الدفع البطيء بيوسّع مستطيل الفيديو حوالين مركزه — من غير ما يخرج أي حاجة عن الإطار
  const pw = rect.w * _push, ph = rect.h * _push;
  const px = rect.x - (pw - rect.w) / 2, py = rect.y - (ph - rect.h) / 2;
  drawVideoCover(ctx, assets.video, px, py, pw, ph, z, rect.r || 0, false, Number(spec.footage.offsetX) || 0, Number(spec.footage.offsetY) || 0);
  return true;
}
function accentBar(ctx, x, y, w, h, color, p){
  const e = ease('outExpo', clamp(p));
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w * e, h);
}
function kickerText(ctx, text, x, y, color, size = 26, align = 'right'){
  if (!text) return;
  ctx.save();
  ctx.direction = 'rtl'; ctx.textAlign = align; ctx.textBaseline = 'middle';
  setFont(ctx, size, 700, FONTS.text);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

/* ───────── مونتاج ─────────
   الريل مش كابشن على فيديو: كل جملة بقة بقت «شوت» بحجم مختلف، وكاميرا متحركة،
   وكابشن بيتكشف كلمة كلمة، وكادر بديل (b-roll) بيدخل على الكلمات اللي بيشرحها. */
const SHOT_FRAMES = ['wide', 'medium', 'close'];      // تبادل أحجام اللقطات
const FRAMING = {
  wide:   { scale: 1.00, push: 0.06, y: 0.50 },
  medium: { scale: 1.18, push: 0.09, y: 0.44 },
  close:  { scale: 1.42, push: 0.12, y: 0.38 },
};
const CUTAWAY_KEYS = [
  { re: /جوجل|جيت هاب|موقع|انترنت|رابط|لينك|كود|تطبيق/, kind: 'screen' },
  { re: /اشخاص|مجموعة|فريق|ناس|شغل|شركة/, kind: 'people' },
  { re: /فلوس|سعر|تكلفة|اشتراك|ببلاش|مجان/, kind: 'money' },
  { re: /فيديو|ريل|تصوير|مونتاج|كابشن/, kind: 'media' },
];
function shotPlan(spec){
  const scenes = spec.scenes || [];
  return scenes.map((sc, i) => {
    const kind = (CUTAWAY_KEYS.find(k => k.re.test(sc.text)) || {}).kind || null;
    // كادر بديل كل تالت لقطة لو فيه كلمة بتتشرح، ومش في أول لقطة (الهوك بيبقى على وشه)
    // مفيش كروت بديلة مرسومة: الكادر البديل لازم يبقى فيديو حقيقي من العميل،
    // وإلا المونتاج بيمشي على أحجام اللقطات والنبضات والانتقالات.
    const cutaway = false;
    return {
      i, scene: sc, framing: SHOT_FRAMES[i % SHOT_FRAMES.length],
      cutaway, kind,
      transition: i === 0 ? 'punch' : (i % 2 ? 'slide' : 'whip'),
      hook: i === 0,
    };
  });
}
/* كلمات المشهد بأوقاتها: توزيع بطول الكلمة، عشان الكابشن يتكشف مع الكلام */
function wordTimings(sc){
  const ws = String(sc.text || '').split(/\s+/).filter(Boolean);
  if (!ws.length) return [];
  const weights = ws.map(w => w.replace(/[^\u0621-\u064A\w]/g, '').length + 1.6);
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const dur = Math.max(0.2, sc.t1 - sc.t0);
  let t = 0;
  return ws.map((w, i) => {
    const d = dur * (weights[i] / total);
    const item = { w, t0: t, t1: t + d, em: (sc.emphasis || []).some(e => w.includes(e)) };
    t += d;
    return item;
  });
}
/* كادر بديل مرسوم: بلوك لون + شكل بسيط بيعبّر عن الكلمة */
function drawCutaway(ctx, th, kind, p, t){
  ctx.save();
  ctx.fillStyle = th.panel || th.bg;
  ctx.fillRect(0, 0, W, H);
  const cx = W / 2, cy = H * 0.36;
  ctx.globalAlpha = clamp(p * 1.2);
  ctx.strokeStyle = th.accent; ctx.fillStyle = th.accent; ctx.lineWidth = 10;
  if (kind === 'screen') {
    roundRect(ctx, cx - 300, cy - 190, 600, 380, 28); ctx.stroke();
    ctx.fillRect(cx - 250, cy - 130, 360, 20);
    ctx.fillRect(cx - 250, cy - 80, 480, 14);
    ctx.fillRect(cx - 250, cy - 44, 420, 14);
  } else if (kind === 'people') {
    for (let i = 0; i < 3; i++) {
      const x = cx - 220 + i * 220;
      ctx.beginPath(); ctx.arc(x, cy - 60, 58, 0, 6.2832); ctx.fill();
      roundRect(ctx, x - 90, cy + 20, 180, 150, 40); ctx.fill();
    }
  } else if (kind === 'money') {
    ctx.font = '800 220px "Changa", sans-serif';
    ctx.direction = 'rtl'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('٪', cx, cy);
  } else {
    ctx.beginPath(); ctx.moveTo(cx - 70, cy - 110); ctx.lineTo(cx + 120, cy); ctx.lineTo(cx - 70, cy + 110); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}


/* ───────── كارت الكلمة: نظام واحد لكل الأشكال ─────────
   سطح صلب، حواف ثابتة، ظل خفيف، العلامة بلون الماركة، والاسم تحتها.
   نفس المقاس لكل الكروت: ٢٦٪ من عرض الإطار، وهامش ٥٪ على الأقل من كل ناحية. */
function rrPath(ctx, x, y, w, h, r){
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/* أيقونات المفاهيم: نفس شبكة الـ٢٤ ونفس سُمك الخط والأطراف المدوّرة كالعلامات.
   مفيش شكل احتياطي: لو الكلمة ملهاش أيقونة، الكارت مش بيظهر أصلًا. */
const GLYPHS = {
  web(ctx, cx, cy, r, lw){
    const w2 = r * 1.15, h2 = r * 0.9;
    ctx.beginPath(); ctx.rect(cx - w2, cy - h2, w2 * 2, h2 * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - w2, cy - h2 + r * 0.34); ctx.lineTo(cx + w2, cy - h2 + r * 0.34); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx - w2 + r * 0.22, cy - h2 + r * 0.17, lw * 0.9, 0, 6.2832); ctx.fill();
  },
  money(ctx, cx, cy, r){
    ctx.beginPath(); ctx.arc(cx, cy, r * 0.92, 0, 6.2832); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, cy - r * 0.55); ctx.lineTo(cx, cy + r * 0.55); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - r * 0.3, cy - r * 0.2); ctx.lineTo(cx + r * 0.3, cy - r * 0.2); ctx.stroke();
  },
  video(ctx, cx, cy, r){
    ctx.beginPath(); ctx.rect(cx - r * 1.1, cy - r * 0.85, r * 2.2, r * 1.7); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - r * 0.28, cy - r * 0.42); ctx.lineTo(cx + r * 0.55, cy);
    ctx.lineTo(cx - r * 0.28, cy + r * 0.42); ctx.closePath(); ctx.fill();
  },
  people(ctx, cx, cy, r){
    ctx.beginPath(); ctx.arc(cx - r * 0.42, cy - r * 0.35, r * 0.34, 0, 6.2832); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx + r * 0.42, cy - r * 0.35, r * 0.34, 0, 6.2832); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx - r * 0.42, cy + r * 1.0, r * 0.62, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx + r * 0.42, cy + r * 1.0, r * 0.62, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
  },
  work(ctx, cx, cy, r){
    ctx.beginPath(); rrPath(ctx, cx - r, cy - r * 0.5, r * 2, r * 1.3, r * 0.18); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - r * 0.42, cy - r * 0.5); ctx.lineTo(cx - r * 0.42, cy - r * 0.85);
    ctx.lineTo(cx + r * 0.42, cy - r * 0.85); ctx.lineTo(cx + r * 0.42, cy - r * 0.5); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - r, cy + r * 0.12); ctx.lineTo(cx + r, cy + r * 0.12); ctx.stroke();
  },
  learn(ctx, cx, cy, r){
    ctx.beginPath(); ctx.moveTo(cx - r, cy - r * 0.55); ctx.lineTo(cx, cy - r * 0.95); ctx.lineTo(cx + r, cy - r * 0.55);
    ctx.lineTo(cx + r, cy + r * 0.6); ctx.lineTo(cx, cy + r * 0.95); ctx.lineTo(cx - r, cy + r * 0.6); ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, cy - r * 0.95); ctx.lineTo(cx, cy + r * 0.95); ctx.stroke();
  },
  shop(ctx, cx, cy, r){
    ctx.beginPath(); ctx.rect(cx - r * 0.8, cy - r * 0.3, r * 1.6, r * 1.3); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy - r * 0.3, r * 0.45, Math.PI, 0); ctx.stroke();
  },
  message(ctx, cx, cy, r){
    ctx.beginPath(); rrPath(ctx, cx - r, cy - r * 0.8, r * 2, r * 1.3, r * 0.35); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - r * 0.35, cy + r * 0.5); ctx.lineTo(cx - r * 0.5, cy + r * 0.95);
    ctx.lineTo(cx + r * 0.05, cy + r * 0.5); ctx.stroke();
  },
  mobile(ctx, cx, cy, r){
    ctx.beginPath(); rrPath(ctx, cx - r * 0.6, cy - r, r * 1.2, r * 2, r * 0.2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - r * 0.22, cy + r * 0.72); ctx.lineTo(cx + r * 0.22, cy + r * 0.72); ctx.stroke();
  },
  growth(ctx, cx, cy, r){
    ctx.beginPath(); ctx.moveTo(cx - r * 0.9, cy + r * 0.8); ctx.lineTo(cx - r * 0.9, cy + r * 0.2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - r * 0.2, cy + r * 0.8); ctx.lineTo(cx - r * 0.2, cy - r * 0.35); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx + r * 0.5, cy + r * 0.8); ctx.lineTo(cx + r * 0.5, cy - r * 0.85); ctx.stroke();
  },
  done(ctx, cx, cy, r){
    ctx.beginPath(); ctx.arc(cx, cy, r * 0.95, 0, 6.2832); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - r * 0.45, cy + r * 0.05); ctx.lineTo(cx - r * 0.1, cy + r * 0.42);
    ctx.lineTo(cx + r * 0.5, cy - r * 0.35); ctx.stroke();
  },
  time(ctx, cx, cy, r){
    ctx.beginPath(); ctx.arc(cx, cy, r * 0.95, 0, 6.2832); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, cy - r * 0.5); ctx.lineTo(cx, cy); ctx.lineTo(cx + r * 0.45, cy + r * 0.25); ctx.stroke();
  },
  /* أسماء المفاهيم القديمة: نستخدم نفس الأشكال الجديدة */
  dashboard(ctx, cx, cy, r, lw){ GLYPHS.web(ctx, cx, cy, r, lw); },
  team(ctx, cx, cy, r, lw){ GLYPHS.people(ctx, cx, cy, r, lw); },
  person(ctx, cx, cy, r){
    ctx.beginPath(); ctx.arc(cx, cy - r * 0.42, r * 0.42, 0, 6.2832); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy + r * 1.05, r * 0.78, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
  },
  clock(ctx, cx, cy, r, lw){ GLYPHS.time(ctx, cx, cy, r, lw); },
  calendar(ctx, cx, cy, r){
    ctx.beginPath(); rrPath(ctx, cx - r * 0.95, cy - r * 0.75, r * 1.9, r * 1.65, r * 0.2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - r * 0.95, cy - r * 0.2); ctx.lineTo(cx + r * 0.95, cy - r * 0.2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - r * 0.45, cy - r * 1.05); ctx.lineTo(cx - r * 0.45, cy - r * 0.6); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx + r * 0.45, cy - r * 1.05); ctx.lineTo(cx + r * 0.45, cy - r * 0.6); ctx.stroke();
  },
  checklist(ctx, cx, cy, r){
    ctx.beginPath(); ctx.moveTo(cx - r * 0.9, cy - r * 0.5); ctx.lineTo(cx - r * 0.5, cy - r * 0.1); ctx.lineTo(cx - r * 0.05, cy - r * 0.75); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx + r * 0.25, cy - r * 0.45); ctx.lineTo(cx + r * 0.95, cy - r * 0.45); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - r * 0.9, cy + r * 0.45); ctx.lineTo(cx - r * 0.5, cy + r * 0.85); ctx.lineTo(cx - r * 0.05, cy + r * 0.2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx + r * 0.25, cy + r * 0.5); ctx.lineTo(cx + r * 0.95, cy + r * 0.5); ctx.stroke();
  },
  warning(ctx, cx, cy, r){
    ctx.beginPath(); ctx.moveTo(cx, cy - r * 0.95); ctx.lineTo(cx + r, cy + r * 0.8); ctx.lineTo(cx - r, cy + r * 0.8); ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, cy - r * 0.25); ctx.lineTo(cx, cy + r * 0.3); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy + r * 0.58, r * 0.09, 0, 6.2832); ctx.fill();
  },
};

function conceptGlyph(ctx, id, x, y, w, h, color){
  const g = GLYPHS[id];
  if (!g) return false;
  ctx.save();
  ctx.strokeStyle = color; ctx.fillStyle = color;
  ctx.lineWidth = Math.max(5, Math.min(w, h) * 0.075);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  g(ctx, x + w / 2, y + h / 2, Math.min(w, h) * 0.42, ctx.lineWidth);
  ctx.restore();
  return true;
}

function drawWordCard(ctx, vis, box, th, alpha){
  const { x, y, w } = box;
  const h = w;
  const rad = w * 0.12;
  ctx.save();
  ctx.globalAlpha = alpha;
  // ظل ناعم
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 36;
  ctx.shadowOffsetY = 14;
  ctx.fillStyle = th.panel || '#033A26';
  rrPath(ctx, x, y, w, h, rad); ctx.fill();
  ctx.restore();
  // حد رقيق بلون الأكسنت
  ctx.strokeStyle = hexA(th.accent, 0.28);
  ctx.lineWidth = 3;
  rrPath(ctx, x + 1.5, y + 1.5, w - 3, h - 3, rad); ctx.stroke();
  // العلامة
  const pad = w * 0.17;
  const labelH = w * 0.2;
  const mx = x + pad, my = y + pad * 0.9, mw = w - pad * 2, mh = h - pad * 1.9 - labelH;
  let drewMark = true;
  if (vis.kind === 'brand') {
    const path = ICON_PATHS[vis.id];
    const col = (BRANDS[vis.id] && BRANDS[vis.id].color) || th.accent;
    if (path) {
      ctx.save();
      ctx.translate(mx, my);
      const sc = Math.min(mw, mh) / 24;
      ctx.scale(sc, sc);
      ctx.fillStyle = col;
      try { ctx.fill(new Path2D(path)); } catch (e) {}
      ctx.restore();
    }
  } else {
    drewMark = conceptGlyph(ctx, vis.id, mx, my, mw, mh, th.accent);
  }
  if (!drewMark) { ctx.restore(); return false; }   // مفيش شكل: الكارت مش بيظهر
  // الاسم تحت العلامة، نفس الوزن في كل الكروت
  const label = String(vis.label || '').slice(0, 18);
  if (label) {
    ctx.direction = 'rtl';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    setFont(ctx, Math.round(w * 0.105), 700, th.text || 'IBM Plex Sans Arabic');
    ctx.fillStyle = th.ink;
    ctx.fillText(label, x + w / 2, y + h - pad * 0.85 - labelH * 0.15);
  }
  ctx.restore();
  return true;
}

const DESIGNS = {
  /* ── سينما: الفيديو ياخد الشاشة، والعنوان يبقى ملصق سينمائي ── */
  poster(ctx, spec, t, assets, sc){
    const th = spec.theme;
    const { lt, inP } = sceneAlpha(sc, t, spec.motion);
    const i = (spec.scenes || []).indexOf(sc);
    const hasFoot = assets.video && spec.footage && spec.footage.src === 'upload';
    const plan = (spec._plan || (spec._plan = shotPlan(spec)))[i] || null;
    const prog = clamp(lt / Math.max(.2, sc.t1 - sc.t0));
    const fr = FRAMING[plan ? plan.framing : 'wide'];
    // انتقال بين اللقطات: سلايد أو ويب بدل القطع الجامد في كل مرة
    const tr = plan ? plan.transition : 'punch';
    const tIn = clamp(lt / 0.32);
    let shiftX = 0;
    if (tr === 'slide' && tIn < 1) shiftX = (1 - ease('outExpo', tIn)) * -W * 0.6;
    if (tr === 'whip' && tIn < 1) shiftX = (1 - ease('outCubic', tIn)) * W * 0.35;
    ctx.save();
    if (shiftX) ctx.translate(shiftX, 0);
    ctx.fillStyle = th.bg; ctx.fillRect(-W, 0, W * 3, H);
    if (plan && plan.cutaway) {
      drawCutaway(ctx, th, plan.kind, tIn, t);
    } else if (hasFoot) {
      /* حديث مباشر: الفيديو بياخد الإطار كله (١٠٠٪) بقص لملء الشاشة،
         والنص في التلت السفلي على تعتيم محايد — مفيش شريط أخضر بياكل ثلث الإطار. */
      // كاميرا: حجم اللقطة + دفع بطيء + نبضة على الكلمة المشددة
      const em = (sc.emphasis || []).length && prog > 0.55 ? 1 + 0.05 * Math.sin(clamp((prog - 0.55) / 0.45) * Math.PI) : 1;
      const s0 = fr.scale * (1 + fr.push * prog) * em;
      const w0 = W * s0, h0 = H * s0;
      const x0 = (W - w0) / 2, y0 = (H - h0) * fr.y;
      dFoot(ctx, spec, t, assets, sc, { x: x0, y: y0, w: w0, h: h0, r: 0 });
      const g = ctx.createLinearGradient(0, H * 0.55, 0, H);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(0.45, 'rgba(0,0,0,0.55)');
      g.addColorStop(1, 'rgba(0,0,0,0.82)');
      ctx.fillStyle = g; ctx.fillRect(0, H * 0.55, W, H * 0.45);
    }
    /* كارت الكلمة: بيظهر على نطقها، في الركن البعيد عن وشه، وبهامش ٥٪ من كل ناحية.
       الحركة: ظهور ٢٠٠ مللي، ثبات، وخروج ١٥٠ مللي — من غير تنطيط. */
    if (sc.visual && hasFoot) {
      const at = Number(sc.visual.at) || sc.t0;
      const life = t - at;
      const IN = 0.20, HOLD = 1.25, OUT = 0.15;
      if (life >= 0 && life <= HOLD + OUT) {
        const pIn = clamp(life / IN);
        const pOut = life > HOLD ? clamp((life - HOLD) / OUT) : 0;
        const eIn = ease('outCubic', pIn);
        const alpha = eIn * (1 - pOut);
        const scale = 0.92 + 0.08 * eIn;
        /* الكارت في ركن علوي: الوش في النص، فالركن هو أضمن مكان مفيش فيه وش.
           لو اللقطة قريبة، الكارت بيصغر شوية عشان يفضل في الركن. */
        const close = !!(plan && plan.framing === 'close');
        const cw = W * (close ? 0.19 : 0.22);
        const margin = W * 0.05;
        /* الافتراضي يمين عشان رقم المشهد في الركن الشمال — مفيش تصادم */
        const leftSide = (typeof window !== 'undefined' && /[?&]side=left/.test(location.search));
        const cxp = leftSide ? margin : W - cw - margin;
        const cyp = H * 0.055;
        ctx.save();
        ctx.translate(cxp + cw / 2, cyp + cw / 2);
        ctx.scale(scale, scale);
        ctx.translate(-(cxp + cw / 2), -(cyp + cw / 2));
        drawWordCard(ctx, sc.visual.vis, { x: cxp, y: cyp, w: cw }, th, alpha);
        ctx.restore();
      }
    }
    // رقم المشهد كبير ومفرّغ في الركن
    ctx.save();
    ctx.direction = 'ltr'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    setFont(ctx, 190, 800, FONTS.display);
    ctx.fillStyle = hexA(th.accent, .18);
    const drift = Math.sin(clamp((t - sc.t0) / Math.max(.3, sc.t1 - sc.t0)) * Math.PI) * 10;
    ctx.fillText(String(i + 1).padStart(2, '0'), 64, 64 + drift);
    ctx.restore();
    const boxY = hasFoot ? H * 0.58 : 150;
    const box = { x: 72, y: boxY, w: W - 144, h: hasFoot ? 660 : 560 };
    /* كابشن كلمة-كلمة: الكلمات بتظهر مع نطقها، والكلمة المشددة بلون الأكسنت.
       النص كامل ومش بيتقطع، والسطر بيتبني قدام عينه. */
    const words = wordTimings(sc);
    const revealed = words.filter(w => lt >= w.t0 - 0.02);
    const shownText = revealed.length ? revealed.map(w => w.w).join(' ') : '';
    if (typeof window !== 'undefined') window.__dbg = { lt: +lt.toFixed(2), words: words.length, revealed: revealed.length, shownText };
    const f1 = fit(ctx, shownText || ' ', sc.emphasis, box, { maxSize: 132, minSize: 56, weight: 800, family: FONTS.display, lineH: 1.10 });
    const cy = box.y + box.h / 2;
    const life = clamp((t - sc.t0) / Math.max(.3, sc.t1 - sc.t0));
    ctx.save();
    ctx.translate(W / 2, cy - 26 * life);
    ctx.scale(1 + 0.02 * life, 1 + 0.02 * life);
    ctx.translate(-W / 2, -cy);
    if (shownText) drawLines(ctx, f1, W / 2, cy, th.ink, th.accent);
    ctx.restore();
    // شريط الأكسنت بيتكشف من اليمين
    const barP = clamp((lt - .12) / .5);
    const sweep = 1 + 0.18 * Math.sin(life * Math.PI);
    accentBar(ctx, W - 72 - 240 * sweep, cy + Math.max(1, f1.lines.length) * f1.size * 0.62 + 40, 240 * sweep, 10, th.accent, barP);
    ctx.restore();     // قفل انتقال اللقطة
  },

  /* ── مجلة: ورقي، عمود يمين، خط ماركر تحت الكلمات المهمة، والفيديو كارت مايل ── */
  editorial(ctx, spec, t, assets, sc){
    const th = spec.theme;
    const { lt, inP } = sceneAlpha(sc, t, spec.motion);
    ctx.fillStyle = th.bg; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = hexA(th.ink, .14);
    ctx.fillRect(96, 120, W - 192, 2);
    ctx.fillRect(96, H - 150, W - 192, 2);
    kickerText(ctx, sc.kicker || 'ملف', 96, 92, th.accent, 26, 'left');
    const i = (spec.scenes || []).indexOf(sc);
    ctx.save(); ctx.direction = 'ltr'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    setFont(ctx, 28, 600, FONTS.text); ctx.fillStyle = hexA(th.ink, .55);
    ctx.fillText(String(i + 1) + ' / ' + (spec.scenes || []).length, W - 96, H - 108);
    ctx.restore();
    const colW = W * 0.60;
    const box = { x: W - 96 - colW, y: 300, w: colW, h: 900 };
    const cut = { head: sc.text, rest: '' };
    const f1 = fit(ctx, cut.head, sc.emphasis, box, { maxSize: 104, minSize: 46, weight: 700, family: FONTS.display, lineH: 1.22 });
    const lh = f1.size * f1.lineH;
    const total = f1.lines.length * lh;
    const startY = box.y + 60;
    // كل سطر بيطلع من تحت بترتيب
    f1.lines.forEach((line, li) => {
      const p = ease('outExpo', clamp((lt - li * 0.07) / 0.45));
      ctx.save();
      ctx.globalAlpha = clamp(p * 1.2);
      ctx.translate(0, (1 - p) * 26 - 26 * clamp((t - sc.t0) / Math.max(.3, sc.t1 - sc.t0)));
      const fake = { ...f1, lines: [line] };
      drawLines(ctx, fake, box.x + box.w / 2, startY + li * lh, th.ink, th.accent);
      ctx.restore();
    });
    accentBar(ctx, W - 96 - 160, startY + total + 24, 160, 8, th.accent, (lt - .2) / .5);
    // كارت الفيديو مايل شوية وبييجي من الشمال
    const vp = ease('outBack', clamp(lt / 0.55));
    const cardW = 420, cardH = 560;
    ctx.save();
    ctx.globalAlpha = clamp(lt / 0.3);
    const sway = Math.sin(clamp((t - sc.t0) / Math.max(.3, sc.t1 - sc.t0)) * Math.PI) * 1.6;
    ctx.translate(150 - (1 - vp) * 260, 1120 + sway * 3);
    ctx.rotate((-3.2 + (1 - vp) * -4 + sway) * Math.PI / 180);
    ctx.fillStyle = hexA(th.ink, .08);
    roundRect(ctx, 12, 14, cardW, cardH, 18); ctx.fill();
    dFoot(ctx, spec, t, assets, sc, { x: 0, y: 0, w: cardW, h: cardH, r: 18 });
    ctx.strokeStyle = hexA(th.ink, .25); ctx.lineWidth = 3;
    roundRect(ctx, 0, 0, cardW, cardH, 18); ctx.stroke();
    ctx.restore();
  },

  /* ── شريط: عنوان بيمشي أفقي، والفيديو فوقه دوتون ── */
  ticker(ctx, spec, t, assets, sc){
    const th = spec.theme;
    const { lt } = sceneAlpha(sc, t, spec.motion);
    ctx.fillStyle = th.bg; ctx.fillRect(0, 0, W, H);
    dFoot(ctx, spec, t, assets, sc, { x: 0, y: 0, w: W, h: H * 0.58, r: 0 });
    ctx.fillStyle = th.bg; ctx.fillRect(0, H * 0.58, W, H * 0.42);
    const cut = { head: sc.text, rest: '' };
    const words = (cut.head || sc.text).split(/\s+/);
    const stripH = 190;
    const y = H * 0.58 - stripH / 2;
    ctx.save();
    const bandCol = th.accent2 || th.accent;
    ctx.fillStyle = bandCol; ctx.fillRect(0, y, W, stripH);
    ctx.save();
    ctx.beginPath(); ctx.rect(0, y, W, stripH); ctx.clip();
    setFont(ctx, 104, 800, FONTS.display);
    ctx.direction = 'rtl'; ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
    const text = words.join(' • ') + ' • ';
    const tw = ctx.measureText(text).width;
    ctx.fillStyle = th.bg;
    if (tw <= W - 120) {
      // لو الجملة بتدخل، بتقف في النص — مفيش كلمة مقصوصة خالص
      ctx.textAlign = 'center';
      ctx.fillText(words.join(' • '), W / 2, y + stripH / 2);
    } else {
      const speed = 260;
      const shift = (Math.max(0, lt) * speed) % tw;   // كل مشهد يبدأ والنص في أوله
      for (let k = 0; k < 3; k++) ctx.fillText(text, W + tw * k - shift, y + stripH / 2);
      // تلاشي على الطرفين بلون الشريط نفسه: النص بيغيب بهدوء مش بيتقطع
      const FADE = 150;
      const gL = ctx.createLinearGradient(0, 0, FADE, 0);
      gL.addColorStop(0, bandCol); gL.addColorStop(1, hexA(bandCol, 0));
      ctx.fillStyle = gL; ctx.fillRect(0, y, FADE, stripH);
      const gR = ctx.createLinearGradient(W, 0, W - FADE, 0);
      gR.addColorStop(0, bandCol); gR.addColorStop(1, hexA(bandCol, 0));
      ctx.fillStyle = gR; ctx.fillRect(W - FADE, y, FADE, stripH);
    }
    ctx.restore();
    // تحت الشريط مبقاش فاضي: عنوان القالب وكيكر صغير بيشتغلوا كسطر سفلي
    kickerText(ctx, sc.kicker || 'ريل', W - 96, H * 0.665, hexA(th.ink, .55), 24, 'right');
    const box = { x: 96, y: H * 0.70, w: W - 192, h: 470 };
    const f2 = fit(ctx, cut.rest || sc.text, [], box, { maxSize: 56, minSize: 30, weight: 600, family: FONTS.text, lineH: 1.45 });
    const p2 = ease('outExpo', clamp((lt - .12) / .5));
    ctx.save(); ctx.globalAlpha = clamp(p2 * 1.1);
    drawLines(ctx, f2, W / 2, box.y + 120, hexA(th.ink, .86), th.accent);
    ctx.restore();
    accentBar(ctx, W / 2 - 70, box.y + 40, 140, 8, th.accent, (lt - .2) / .5);
  },

  /* ── حركة: نوع بس، كلمات بتكبر وتصغر، والفيديو شقّ رأسي بيفتح ── */
  kinetic(ctx, spec, t, assets, sc){
    const th = spec.theme;
    const { lt } = sceneAlpha(sc, t, spec.motion);
    ctx.fillStyle = th.bg; ctx.fillRect(0, 0, W, H);
    const i = (spec.scenes || []).indexOf(sc);
    const open = ease('inOut', clamp((lt - .05) / .55)) * (1 + 0.06 * clamp(lt / Math.max(.3, sc.t1 - sc.t0)));
    const hasFoot = assets.video && spec.footage && spec.footage.src === 'upload';
    if (hasFoot && open > 0.01) {
      const sw = 520 * open, sx = W / 2 - sw / 2;
      ctx.save(); ctx.beginPath(); ctx.rect(sx, 0, sw, H * 0.62); ctx.clip();
      dFoot(ctx, spec, t, assets, sc, { x: sx, y: 0, w: sw, h: H * 0.62, r: 0 });
      ctx.fillStyle = hexA(th.accent, .22); ctx.fillRect(sx, 0, sw, H * 0.62);
      ctx.restore();
    }
    const cut = { head: sc.text, rest: '' };
    const box = { x: 80, y: H * 0.66, w: W - 160, h: 520 };
    const f1 = fit(ctx, cut.head, sc.emphasis, box, { maxSize: 128, minSize: 54, weight: 800, family: FONTS.display, lineH: 1.1 });
    const zoom = 1 + 0.06 * (1 - ease('outExpo', clamp(lt / .5))) + 0.012 * clamp(lt / Math.max(.3, sc.t1 - sc.t0));
    const cy = box.y + box.h / 2;
    ctx.save();
    ctx.translate(W / 2, cy); ctx.scale(zoom, zoom); ctx.translate(-W / 2, -cy);
    drawLines(ctx, f1, W / 2, cy, th.ink, th.accent);
    ctx.restore();
    accentBar(ctx, W / 2 - 100, cy + f1.lines.length * f1.size * 0.62 + 34, 200, 8, th.accent, (lt - .18) / .5);
    ctx.save(); ctx.direction = 'ltr'; ctx.textAlign = 'right'; ctx.textBaseline = 'top';
    setFont(ctx, 24, 700, FONTS.text); ctx.fillStyle = hexA(th.ink, .5);
    ctx.fillText(String(i + 1).padStart(2, '0') + ' / ' + String((spec.scenes || []).length).padStart(2, '0'), W - 80, 84);
    ctx.restore();
  },

  /* ── شبكة: سويسري، بلوك أكسنت كبير، أرقام، والفيديو مستطيل صلب ── */
  swiss(ctx, spec, t, assets, sc){
    const th = spec.theme;
    const { lt } = sceneAlpha(sc, t, spec.motion);
    const i = (spec.scenes || []).indexOf(sc);
    ctx.fillStyle = th.bg; ctx.fillRect(0, 0, W, H);
    const bp = ease('outExpo', clamp((lt - .05) / .6));
    ctx.fillStyle = th.accent;
    const breathe = 26 + 300 * bp + 8 * Math.sin(clamp(lt / 1.4) * Math.PI) + 26 * clamp(lt / Math.max(.3, sc.t1 - sc.t0));
    ctx.fillRect(0, 0, W, breathe);                              // شريط علوي بيتفتح وبيتنفّس
    ctx.save(); ctx.direction = 'ltr'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    setFont(ctx, 150, 800, FONTS.display); ctx.fillStyle = th.bg;
    ctx.globalAlpha = clamp(bp);
    ctx.fillText(String(i + 1).padStart(2, '0'), 72, 40);
    ctx.restore();
    const cut = { head: sc.text, rest: '' };
    const box = { x: 72, y: 360, w: W - 144, h: 620 };
    const f1 = fit(ctx, cut.head, sc.emphasis, box, { maxSize: 110, minSize: 48, weight: 700, family: FONTS.display, lineH: 1.16 });
    drawLines(ctx, f1, W / 2, box.y + box.h / 2, th.ink, th.accent);
    // الفيديو مستطيل صلب بيطلع من تحت بحد رفيع
    const vp = ease('outExpo', clamp((lt - .12) / .6));
    const vh = 520, vy = H - 120 - vh + (1 - vp) * 200;
    if (assets.video && spec.footage && spec.footage.src === 'upload') {
      dFoot(ctx, spec, t, assets, sc, { x: 72, y: vy, w: W - 144, h: vh, r: 0 });
      ctx.strokeStyle = th.accent; ctx.lineWidth = 6;
      ctx.strokeRect(72, vy, W - 144, vh);
    }
    ctx.fillStyle = hexA(th.ink, .5);
    ctx.fillRect(72, 330, W - 144, 2);
    kickerText(ctx, sc.kicker || '', W - 72, 360, hexA(th.ink, .7), 24, 'right');
  },

  /* ── طين: دافي، كارت مدوّر بيتنفّس، حروف واسعة ── */
  clay(ctx, spec, t, assets, sc){
    const th = spec.theme;
    const { lt } = sceneAlpha(sc, t, spec.motion);
    ctx.fillStyle = th.bg; ctx.fillRect(0, 0, W, H);
    // نقط خفيفة في الخلفية
    ctx.fillStyle = hexA(th.accent, .10);
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2 + t * 0.15;
      ctx.beginPath(); ctx.arc(W / 2 + Math.cos(a) * 520, H * 0.34 + Math.sin(a) * 420, 7 + (k % 3) * 4, 0, 6.2832); ctx.fill();
    }
    const breathe = 1 + 0.035 * Math.sin(clamp((t - sc.t0) / Math.max(.3, sc.t1 - sc.t0)) * Math.PI);
    const cw = 780 * breathe, chh = 700 * breathe;
    const cx = W / 2 - cw / 2, cy = 210 + (700 - chh) / 2;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 40; ctx.shadowOffsetY = 18;
    ctx.fillStyle = th.panel; roundRect(ctx, cx, cy, cw, chh, 64); ctx.fill();
    ctx.restore();
    if (assets.video && spec.footage && spec.footage.src === 'upload') {
      dFoot(ctx, spec, t, assets, sc, { x: cx + 18, y: cy + 18, w: cw - 36, h: chh - 36, r: 52 });
    }
    const cut = { head: sc.text, rest: '' };
    const box = { x: 110, y: 1000, w: W - 220, h: 560 };
    const f1 = fit(ctx, cut.head, sc.emphasis, box, { maxSize: 108, minSize: 46, weight: 700, family: FONTS.display, lineH: 1.24 });
    const p = ease('outCubic', clamp((lt - .1) / .55));
    ctx.save(); ctx.globalAlpha = clamp(p * 1.15); ctx.translate(0, (1 - p) * 24 - 24 * clamp((t - sc.t0) / Math.max(.3, sc.t1 - sc.t0)));
    drawLines(ctx, f1, W / 2, box.y + box.h / 2, th.ink, th.accent);
    ctx.restore();
    ctx.fillStyle = hexA(th.accent, .85);
    ctx.beginPath(); ctx.arc(W / 2, box.y + box.h / 2 + f1.lines.length * f1.size * 0.66 + 44, 8, 0, 6.2832); ctx.fill();
  },
};

/* ───────── مشهد ───────── */
function sceneAlpha(sc, t, mo){
  const lt = t - sc.t0, dur = sc.t1 - sc.t0;
  const inP = clamp(lt / Math.max(.05, mo.inDur));
  const outP = clamp((sc.t1 - t) / Math.max(.05, mo.outDur));
  return { lt, dur, inP, outP: Math.min(inP, outP), a: Math.min(inP, outP) };
}

/* ───────── حركة إطار الفيديو ─────────
   الإطار مش صندوق ثابت: لكل قالب تتابع حالات (نص الشاشة، تحت، بره الإطار)،
   وكل مشهد بياخد حالته من التتابع، والانتقال بينهم بحركة مقاسة مش قفزة. */
const FOOT_STATES = {
  full:  { x: 0,    y: 0,    w: W,  h: H,    r: 0,  scrim: .55 },
  half:  { x: 64,   y: 1150, w: 952, h: 640, r: 48, scrim: 0 },
  top:   { x: 64,   y: 150,  w: 952, h: 720, r: 48, scrim: 0 },
  card:  { x: 150,  y: 1180, w: 780, h: 560, r: 64, scrim: 0 },
  slit:  { x: 300,  y: 0,    w: 480, h: H,    r: 0,  scrim: .25 },
  off:   { x: 64,   y: H + 80, w: 952, h: 640, r: 48, scrim: 0 },
};
const lerp = (a, b, p) => a + (b - a) * p;
function rectLerp(a, b, p){
  return { x: lerp(a.x, b.x, p), y: lerp(a.y, b.y, p), w: lerp(a.w, b.w, p), h: lerp(a.h, b.h, p), r: lerp(a.r, b.r, p), scrim: lerp(a.scrim, b.scrim, p) };
}
/* الحالة اللي الإطار واقف عليها في اللحظة دي */
function footageRectAt(sc, spec, t){
  const th = spec.theme || {};
  const seq = (th.footSeq && th.footSeq.length) ? th.footSeq : ['half', 'full', 'off', 'half'];
  const scenes = spec.scenes || [];
  const i = Math.max(0, scenes.indexOf(sc));
  const cur = FOOT_STATES[seq[i % seq.length]] || FOOT_STATES.half;
  const prev = FOOT_STATES[seq[(i - 1 + seq.length) % seq.length]] || cur;
  const tr = 0.5;                                  // مدة الانتقال بين الحالتين
  const p = ease('inOut', clamp((t - sc.t0) / tr));
  const base = rectLerp(prev, cur, p);
  // نفس خفيف جوّه الإطار: زوم بطيء على طول المشهد
  const life = 1 + 0.05 * clamp((t - sc.t0) / Math.max(.2, sc.t1 - sc.t0));
  const cx = base.x + base.w / 2, cy = base.y + base.h / 2;
  return { ...base, x: cx - base.w * life / 2, y: cy - base.h * life / 2, w: base.w * life, h: base.h * life, state: seq[i % seq.length] };
}

function drawScene(ctx, sc, spec, t, assets){
  const th = spec.theme, mo = spec.motion;
  const { lt, inP, a } = sceneAlpha(sc, t, mo);
  if (a <= 0.001) return;

  const hasFoot = !!assets.video && spec.footage.src === 'upload' &&
    ((spec.footage.scope || 'all') === 'all' || sc.type === 'line' || sc.type === 'quote');
  const fr = hasFoot ? footageRectAt(sc, spec, t) : null;
  const state = fr ? fr.state : 'off';
  // لما الفيديو ياخد الشاشة كلها بيترسم الأول، والنص فوقه — عشان مفيش تراكب
  let fullDrawn = false;
  if (fr && fr.state === 'full') {
    const z0 = Number(spec.footage.zoom) || 115;
    drawVideoCover(ctx, assets.video, fr.x, fr.y, fr.w, fr.h, z0, 0, false, Number(spec.footage.offsetX) || 0, Number(spec.footage.offsetY) || 0);
    ctx.save(); ctx.globalAlpha = 1; ctx.fillStyle = hexA('#000000', Math.max(.45, fr.scrim)); ctx.fillRect(0, 0, W, H); ctx.restore();
    fullDrawn = true;
  }

  // منطقة النص بتتبدّل مع حالة الإطار عشان مفيش تراكب ولا نص فوق وش
  let box = { x: 84, y: 470, w: W - 168, h: 980 };
  if (th.col === 'right') box = { x: W - 96 - (W * 0.68), y: box.y, w: W * 0.68, h: box.h };
  if (state === 'half' || state === 'card') box = { x: 84, y: 210, w: W - 168, h: 860 };
  if (state === 'top')  box = { x: 84, y: 960, w: W - 168, h: 780 };
  if (state === 'full') box = { x: 84, y: 900, w: W - 168, h: 780 };
  if (state === 'slit') box = { x: 60, y: 500, w: 400, h: 900 };
  if (state === 'off')  box = { x: 84, y: 470, w: W - 168, h: 980 };

  // شكل المشهد: أيقونة ماركة أو واجهة مرسومة، والنص بيتزح تحته
  const vis = sc.visual === null ? null : (sc.visual || pickMeaningVisual(sc.text) || pickVisual(sc.text));
  let visH = 0;
  if (vis) {
    const vp = clamp(lt / Math.max(0.18, mo.inDur * 0.9));
    visH = drawVisual(ctx, vis, { x: box.x, y: box.y - 30, w: box.w }, th, vp);
    box = { ...box, y: box.y + visH * 0.92, h: Math.max(300, box.h - visH * 0.92) };
  }

  const cxText = th.col === 'right' ? box.x + box.w / 2 : W / 2;
  const e = ease(mo.ease, inP);
  const slide = (1 - e) * 46 * (mo.scale >= 1 ? 1 : -1);
  const scaleIn = mo.scale >= 1 ? (0.94 + 0.06 * e) : 1;

  ctx.save();
  ctx.globalAlpha = a;
  ctx.translate(0, slide);

  if (sc.kicker) {
    setFont(ctx, 30, 700, FONTS.text);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.direction = 'rtl';
    const kw = ctx.measureText(sc.kicker).width + 54;
    const ky = box.y + 10;
    if (th.kicker === 'plain') {
      ctx.fillStyle = th.accent;
      ctx.fillText(sc.kicker, cxText, ky + 1);
      ctx.fillRect(cxText - 26, ky + 26, 52, 4);
    } else {
      ctx.fillStyle = hexA(th.accent, .16);
      roundRect(ctx, cxText - kw / 2, ky - 26, kw, 52, 26); ctx.fill();
      ctx.strokeStyle = hexA(th.accent, .5); ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = th.accent;
      ctx.fillText(sc.kicker, cxText, ky + 1);
    }
  }

  const cy = box.y + box.h / 2 + (sc.kicker ? 46 : 0);
  let textBottom = cy;

  if (sc.type === 'stat') {
    // رقم كبير + باقي الجملة تحته
    const numM = sc.text.match(/[\d\u0660-\u0669][\d\u0660-\u0669.,%٪]*/);
    const num = numM ? numM[0] : '';
    const rest = numM ? sc.text.replace(numM[0], '').replace(/^[\s،,:—-]+/, '').trim() : sc.text;
    if (num) {
      const f2 = fit(ctx, num, [], { w: box.w, h: 340 }, { maxSize: 300, minSize: 120, weight: 800, family: FONTS.display, lineH: 1.02 });
      drawLines(ctx, f2, cxText, cy - 120, th.accent, th.accent);
    }
    const f1 = fit(ctx, rest, sc.emphasis, { w: box.w, h: box.h - 320 }, { maxSize: 74, minSize: 34, weight: 600, family: FONTS.text, lineH: 1.4 });
    textBottom = drawLines(ctx, f1, cxText, cy + 170, th.ink, th.accent);
  } else if (sc.type === 'cta') {
    const cut = { head: sc.text, rest: '' };
    const f1 = fit(ctx, cut.head, sc.emphasis, { w: box.w - 60, h: box.h * (cut.rest ? .5 : .7) }, { maxSize: 92, minSize: 44, weight: 700, family: FONTS.display, lineH: 1.24 });
    textBottom = drawLines(ctx, f1, cxText, cy - (cut.rest ? 60 : 0), th.ink, th.accent);
    if (cut.rest) {
      const rw = cut.rest.trim().split(/\s+/).filter(Boolean);
      if (rw.length <= 8) {
        const f2 = fit(ctx, cut.rest, [], { w: box.w * .92, h: 70 }, { maxSize: 42, minSize: 26, weight: 500, family: FONTS.text, lineH: 1.3 });
        if (f2.lines.length === 1) textBottom = drawLines(ctx, f2, cxText, textBottom + 44, hexA(th.ink, .74), th.accent);
      }
    }
    // زر تحت النص
    const by = Math.min(1170, Math.max(cy + (f1.lines.length * f1.size * 1.3) / 2 + 90, (textBottom || cy) + 96));
    setFont(ctx, 40, 700, FONTS.display);
    const label = 'من هنا';
    const bw = ctx.measureText(label).width + 120;
    ctx.fillStyle = th.accent;
    roundRect(ctx, cxText - bw / 2, by - 44, bw, 88, 44); ctx.fill();
    ctx.fillStyle = th.bg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, cxText, by + 2);
  } else if (sc.type === 'list') {
    const parts = sc.text.split(/\s*[،,؛]\s*/).map(s => s.trim()).filter(Boolean);
    const items = parts.length > 1 ? parts : [sc.text];
    const lh = Math.min(150, (box.h - 40) / items.length);
    const startY = cy - (items.length - 1) * lh / 2;
    items.forEach((it, i) => {
      const ap = ease(mo.ease, clamp((lt - i * mo.stagger) / Math.max(.05, mo.inDur)));
      ctx.save();
      ctx.globalAlpha = a * clamp(ap * 1.4);
      const yy = startY + i * lh + (1 - ap) * 30;
      ctx.fillStyle = th.accent;
      ctx.beginPath(); ctx.arc(W - 110, yy, 11, 0, 6.2832); ctx.fill();
      const f = fit(ctx, it, [], { w: box.w - 80, h: lh * .9 }, { maxSize: 76, minSize: 30, weight: 600, family: FONTS.text, lineH: 1.25 });
      textBottom = drawLines(ctx, f, (W - 150) / 2, yy, th.ink, th.accent);
      ctx.restore();
    });
  } else if (sc.type === 'quote') {
    ctx.save();
    ctx.globalAlpha = a * .9;
    setFont(ctx, 260, 800, FONTS.display);
    ctx.fillStyle = hexA(th.accent, .22); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('”', cxText, cy - box.h * .30);
    ctx.restore();
    const q = splitHeadline(sc.text, sc.emphasis);
    const qText = q.rest ? q.head + ' ' + q.rest.split(/\s+/).slice(0, 8).join(' ') : q.head;
    const f1 = fit(ctx, qText, sc.emphasis, box, { maxSize: 92, minSize: 38, weight: 600, family: FONTS.text, lineH: 1.45 });
    textBottom = drawLines(ctx, f1, cxText, cy, th.ink, th.accent);
  } else {
    // hook / line: عنوان قصير كبير + تفاصيل أصغر تحته
    const { head, rest } = splitHeadline(sc.text, sc.emphasis);
    const maxSize = sc.type === 'hook' ? 122 : 100;
    const headBox = { w: box.w, h: box.h * (rest ? 0.62 : 1) };
    const f1 = fit(ctx, head, sc.emphasis, headBox, { maxSize, minSize: 46, weight: 800, family: FONTS.display, lineH: 1.2 });
    const headCy = cy - (rest ? 74 : 0);
    ctx.save();
    ctx.translate(cxText, headCy); ctx.scale(scaleIn, scaleIn); ctx.translate(-cxText, -headCy);
    textBottom = drawLines(ctx, f1, cxText, headCy, th.ink, th.accent);
    ctx.restore();
    if (rest) {
      // سطر واحد بس، وبحد أقصى 8 كلمات، وإلا منعرضهوش خالص
      const rw = rest.trim().split(/\s+/).filter(Boolean);
      if (rw.length <= 8) {
        const f2 = fit(ctx, rest, [], { w: box.w * 0.94, h: 70 }, { maxSize: 44, minSize: 26, weight: 500, family: FONTS.text, lineH: 1.3 });
        if (f2.lines.length === 1) textBottom = drawLines(ctx, f2, cxText, textBottom + 48, hexA(th.ink, .74), th.accent);
      }
    }
  }

  // خط تمييز تحت النص
  const up = ease(mo.ease, clamp((lt - .1) / .5));
  const uy = Math.min(1180, (textBottom || cy) + 56);
  ctx.fillStyle = hexA(th.accent, .85);
  ctx.fillRect(cxText - 60 * up, uy, 120 * up, 6);

  ctx.restore();

  // الفيديو — بيترسم بالمكان والحجم اللي الحركة حسبتهم، وبيدخل ويخرج فعلاً
  if (hasFoot && fr && !fullDrawn) {
    const z = Number(spec.footage.zoom) || 115;
    const ox = Number(spec.footage.offsetX) || 0;
    const oy = Number(spec.footage.offsetY) || 0;
    const onScreen = fr.y < H - 20 && fr.h > 40;
    if (onScreen) {
      drawVideoCover(ctx, assets.video, fr.x, fr.y, fr.w, fr.h, z, fr.r, false, ox, oy);
      if (fr.scrim > 0.01) {
        ctx.save(); ctx.globalAlpha = 1;
        ctx.fillStyle = hexA('#000000', fr.scrim); ctx.fillRect(fr.x, fr.y, fr.w, fr.h);
        ctx.restore();
      }
    }
  }
}

/* زخرفة القالب: إطار داخلي، بلوك لون ورا الكلام، شريط تحت، خط وقاعدة فوق */
function drawDecor(ctx, th, t){
  const d = th.decor || 'none';
  const accent = th.accent;
  ctx.save();
  if (d === 'frame') {
    ctx.strokeStyle = hexA(th.ink, .35); ctx.lineWidth = 5;
    roundRect(ctx, 46, 46, W - 92, H - 92, 26); ctx.stroke();
    ctx.strokeStyle = hexA(accent, .9); ctx.lineWidth = 12;
    ctx.beginPath(); ctx.moveTo(W / 2 - 70, 46); ctx.lineTo(W / 2 + 70, 46); ctx.stroke();
  } else if (d === 'block') {
    ctx.fillStyle = hexA(accent, .14);
    roundRect(ctx, 40, H * .26, W - 80, H * .40, 34); ctx.fill();
  } else if (d === 'band') {
    const g = ctx.createLinearGradient(0, H * .78, 0, H);
    g.addColorStop(0, hexA(th.accent2 || accent, 0));
    g.addColorStop(1, hexA(th.accent2 || accent, .35));
    ctx.fillStyle = g; ctx.fillRect(0, H * .78, W, H * .22);
  } else if (d === 'rule') {
    ctx.fillStyle = hexA(accent, .95);
    ctx.fillRect(W - 84 - 150, 150, 150, 8);
    ctx.fillStyle = hexA(th.ink, .5);
    ctx.fillRect(W - 84 - 60, 176, 60, 4);
  }
  ctx.restore();
}

/* ───────── الإطار الكامل ───────── */
export function drawFrame(ctx, spec, t, assets = {}){
  const th = spec.theme;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas ? ctx.canvas.width : W, ctx.canvas ? ctx.canvas.height : H);
  // معاينة بدقة أقل (٦٠٦×١٠٧٨) بنفس إحداثيات ١٠٨٠×١٩٢٠ — عشان المعاينة تمشي ٦٠ فريم على موبايل متوسط
  const pv = Number(assets && assets.scale) || 1;
  if (pv !== 1) ctx.scale(pv, pv);

  const scenes = Array.isArray(spec.scenes) ? spec.scenes : [];
  if (!scenes.length) {
    ctx.fillStyle = th.bg; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = th.ink; ctx.font = '700 64px "IBM Plex Sans Arabic", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.direction = 'rtl';
    ctx.fillText('مفيش مشاهد في المواصفات', W / 2, H / 2);
    ctx.restore();
    return;
  }
  const scene = scenes.find(s => s.t0 <= t && t < s.t1) || scenes[scenes.length - 1];
  /* فيديو العميل بياخد الشكل الحديث دايمًا: كادر كامل وكابشن تحت.
     مفيش قالب يرجّع الكارت القديم (كارت + صندوق فيديو صغير) — ده التصميم اللي اترفض. */
  const uploaded = !!(spec.footage && spec.footage.src === 'upload');
  const wantDesign = uploaded && th.design !== 'poster' ? 'poster' : th.design;
  const design = DESIGNS[wantDesign];
  if (design && scene) {
    /* كاميرا: دفع بطيء مستمر على طول المشهد — كل إطار بيختلف عن اللي قبله،
       وده اللي بيخلي الريل يتحس كحركة مش شرائح ثابتة. */
    const lp = clamp((t - scene.t0) / Math.max(.3, scene.t1 - scene.t0));
    _push = 1 + 0.055 * lp;                 // دفع بطيء على الفيديو نفسه بس، مش على التركيب كله
    design(ctx, spec, t, assets, scene);
    _push = 1;
  } else {
    const kind = th.bgKind || (scene ? scene.bg : 'solid');
    bg(ctx, kind, th, t);
    drawDecor(ctx, th, t);
    if (scene) drawScene(ctx, scene, spec, t, assets);
  }

  // شريط تقدم رفيع
  const prog = clamp(t / Math.max(.001, spec.meta.duration));
  ctx.fillStyle = hexA('#FFFFFF', .12);
  ctx.fillRect(0, H - 8, W, 8);
  ctx.fillStyle = th.accent;
  ctx.fillRect(0, H - 8, W * prog, 8);

  ctx.restore();
}

/* الخطوط لازم تكون محمّلة قبل أول قياس */
export const __test = { fit, wrap, balanceLines, lineW, wordTimings, shotPlan };

export async function ensureFonts(){
  if (!document.fonts || !document.fonts.load) return;
  const loads = [];
  for (const w of [400, 500, 600, 700, 800]) {
    loads.push(document.fonts.load(`${w} 64px Changa`, 'أبجد').catch(() => null));
    loads.push(document.fonts.load(`${w} 64px "IBM Plex Sans Arabic"`, 'أبجد').catch(() => null));
  }
  await Promise.all(loads);
  _fitCache.clear();     // قياسات الخط بتتغيّر بعد تحميله، فبنمسح أي تنسيق محفوظ قبله
  try { await document.fonts.ready; } catch (e) {}
}
