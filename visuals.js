/* visuals.js — كل مشهد بياخد شكل يطابق كلامه:
   أيقونة ماركة حقيقية (simple-icons، CC0) أو واجهة مرسومة بالكود (شات، متصفح، موبايل، لوحة، جدول). */

import { ICON_PATHS } from './icons-data.js?v=202612122044';

export const BRANDS = {
  openai:    { label: 'ChatGPT', color: '#10A37F', aliases: /شات ?جي ?بي ?تي|شات ?جيبيتي|شات جي بي تي|جي ?بي ?تي|جى ?بى ?تى|جيبيتي|chat ?gpt|chatgpt|open ?ai|اوبن ?ايه ?اي/i },
  anthropic: { label: 'Claude',  color: '#D97757', aliases: /كلود|كلاود|claude|انثروبيك|انتروبيك|anthropic/i },
  googlegemini:{ label: 'Gemini', color: '#4285F4', aliases: /جيميناي|جيميني|جيمناي|gemini|بارد/i },
  google:    { label: 'Google',  color: '#4285F4', aliases: /جوجل|google/i },
  whatsapp:  { label: 'WhatsApp', color: '#25D366', aliases: /واتس ?اب|واتساب|واتس|وتساب|whats ?app|whatsapp/i },
  instagram: { label: 'Instagram', color: '#E4405F', aliases: /انستجرام|انستقرام|instagram|انستا/i },
  youtube:   { label: 'YouTube', color: '#FF0000', aliases: /يوتيوب|youtube/i },
  tiktok:    { label: 'TikTok',  color: '#000000', aliases: /تيك ?توك|tiktok/i },
  facebook:  { label: 'Facebook', color: '#0866FF', aliases: /فيس ?بوك|facebook/i },
  telegram:  { label: 'Telegram', color: '#26A5E4', aliases: /تلجرام|تليجرام|telegram/i },
  apple:     { label: 'Apple',   color: '#111111', aliases: /ابل|آبل|ايفون|iphone|apple/i },
  github:    { label: 'GitHub',  color: '#181717', aliases: /جيت ?هب|github/i },
  figma:     { label: 'Figma',   color: '#F24E1E', aliases: /فيجما|figma/i },
  canva:     { label: 'Canva',   color: '#00C4CC', aliases: /كانفا|canva/i },
  shopify:   { label: 'Shopify', color: '#7AB55C', aliases: /شوبيفاي|shopify/i },
  wordpress: { label: 'WordPress', color: '#21759B', aliases: /ووردبريس|وورد بريس|wordpress/i },
  notion:    { label: 'Notion',  color: '#111111', aliases: /نوشن|notion/i },
  slack:     { label: 'Slack',   color: '#4A154B', aliases: /سلاك|slack/i },
  zoom:      { label: 'Zoom',    color: '#0B5CFF', aliases: /زوم|zoom/i },
  spotify:   { label: 'Spotify', color: '#1DB954', aliases: /سبوتيفاي|spotify/i },
  amazon:    { label: 'Amazon',  color: '#FF9900', aliases: /امازون|أمازون|amazon/i },
  paypal:    { label: 'PayPal',  color: '#003087', aliases: /باي ?بال|paypal/i },
};

export const UI_SHAPES = {
  chat:      { label: 'شاشة شات', aliases: /شات|محادثة|دردشة|رسايل|رسائل|chat/i },
  browser:   { label: 'متصفح',    aliases: /موقع|ويب|لينك|رابط|متصفح|browser|website/i },
  phone:     { label: 'موبايل',   aliases: /موبايل|تليفون|هاتف|تطبيق|app|phone/i },
  dashboard: { label: 'لوحة أرقام', aliases: /لوحة|احصائيات|إحصائيات|ارقام|أرقام|بيانات|dashboard/i },
  table:     { label: 'جدول',     aliases: /جدول|قايمة|قائمة|صفوف|table|list/i },
};

/* تطبيع العربي: توحيد الهمزات والياء والتاء، وشيل التشكيل والتطويل، وتوحيد المسافات */
export function normAr(s){
  return String(s || '')
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
    .replace(/\u0640/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/\s+/g, ' ')
    .trim();
}

/* يختار شكل المشهد من نصه: ماركة الأول، وبعدها واجهة، وإلا مفيش */
export function pickVisual(text){
  const t = normAr(text);
  for (const [id, b] of Object.entries(BRANDS)) if (b.aliases.test(t)) return { kind: 'brand', id, label: b.label };
  for (const [id, u] of Object.entries(UI_SHAPES)) if (u.aliases.test(t)) return { kind: 'ui', id, label: u.label };
  return null;
}

/* ───────── الرسم ───────── */
function roundRect(ctx, x, y, w, h, r){
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function hexA(hex, a){
  const h = String(hex).replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export function drawVisual(ctx, visual, box, theme, progress){
  if (!visual) return 0;
  const p = Math.max(0, Math.min(1, progress == null ? 1 : progress));
  const e = 1 - Math.pow(1 - p, 3);
  const cx = box.x + box.w / 2;
  let cy = box.y;

  if (visual.kind === 'concept') {
    const c = CONCEPTS[visual.id];
    if (!c) return 0;
    ctx.save();
    const hh = c.draw(ctx, box.x, box.y, box.w, box.h, theme, e);
    ctx.restore();
    return hh;
  }

  if (visual.kind === 'brand') {
    const b = BRANDS[visual.id];
    const path = ICON_PATHS[visual.id];
    if (!b || !path) return 0;
    const size = 150 * (0.9 + 0.1 * e);
    const pad = 34;
    const cardW = size + pad * 2, cardH = size + pad * 2;
    ctx.save();
    ctx.globalAlpha = e;
    ctx.translate(cx, cy + cardH / 2);
    ctx.scale(0.94 + 0.06 * e, 0.94 + 0.06 * e);
    ctx.translate(-cx, -(cy + cardH / 2));
    // بطاقة خفيفة بلون الماركة
    ctx.fillStyle = hexA(b.color, 0.16);
    roundRect(ctx, cx - cardW / 2, cy, cardW, cardH, 34); ctx.fill();
    ctx.strokeStyle = hexA(b.color, 0.45); ctx.lineWidth = 3; ctx.stroke();
    // الأيقونة نفسها
    ctx.save();
    ctx.translate(cx - size / 2, cy + pad);
    ctx.scale(size / 24, size / 24);
    ctx.fillStyle = b.color === '#000000' ? '#111111' : b.color;
    ctx.fill(new Path2D(path));
    ctx.restore();
    // اسم الماركة تحت الأيقونة
    ctx.fillStyle = hexA(theme.ink, 0.9);
    ctx.font = `600 34px ${theme.text || 'sans-serif'}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.direction = 'rtl';
    ctx.fillText(b.label, cx, cy + cardH + 40);
    ctx.restore();
    return cardH + 80;
  }

  // واجهات مرسومة
  const W2 = 640, H2 = 320;
  const x = cx - W2 / 2;
  const y = cy;
  ctx.save();
  ctx.globalAlpha = e;
  ctx.translate(0, (1 - e) * 18);
  ctx.fillStyle = hexA(theme.ink, 0.06);
  roundRect(ctx, x, y, W2, H2, 26); ctx.fill();
  ctx.strokeStyle = hexA(theme.ink, 0.22); ctx.lineWidth = 3; ctx.stroke();

  if (visual.id === 'chat') {
    // شريط عنوان + فقاعات + خانة كتابة
    ctx.fillStyle = hexA(theme.ink, 0.10);
    roundRect(ctx, x, y, W2, 56, 26); ctx.fill();
    ctx.fillStyle = hexA(theme.accent, 0.9);
    ctx.beginPath(); ctx.arc(x + 34, y + 28, 12, 0, 6.2832); ctx.fill();
    ctx.fillStyle = hexA(theme.ink, 0.22);
    roundRect(ctx, x + 60, y + 20, 180, 16, 8); ctx.fill();
    const bubbles = [[x + 40, y + 86, 300, 54, 0.14], [x + W2 - 40 - 260, y + 156, 260, 54, 0.26], [x + 40, y + 226, 220, 44, 0.10]];
    bubbles.forEach(([bx, by, bw, bh, al]) => {
      ctx.fillStyle = hexA(theme.accent, al);
      roundRect(ctx, bx, by, bw, bh, 18); ctx.fill();
    });
    // خانة الكتابة
    ctx.strokeStyle = hexA(theme.ink, 0.30); ctx.lineWidth = 2;
    roundRect(ctx, x + 30, y + H2 - 62, W2 - 60, 44, 22); ctx.stroke();
  } else if (visual.id === 'browser') {
    ctx.fillStyle = hexA(theme.ink, 0.10);
    roundRect(ctx, x, y, W2, 52, 26); ctx.fill();
    [0, 1, 2].forEach(i => {
      ctx.fillStyle = hexA(theme.ink, 0.35);
      ctx.beginPath(); ctx.arc(x + 34 + i * 26, y + 26, 8, 0, 6.2832); ctx.fill();
    });
    ctx.fillStyle = hexA(theme.ink, 0.16);
    roundRect(ctx, x + 130, y + 14, W2 - 170, 24, 12); ctx.fill();
    ctx.fillStyle = hexA(theme.accent, 0.22);
    roundRect(ctx, x + 30, y + 78, W2 - 60, 60, 14); ctx.fill();
    ctx.fillStyle = hexA(theme.ink, 0.12);
    roundRect(ctx, x + 30, y + 156, 260, 120, 14); ctx.fill();
    roundRect(ctx, x + 310, y + 156, W2 - 340, 120, 14); ctx.fill();
  } else if (visual.id === 'phone') {
    const pw = 190, ph = H2 - 20, px = cx - pw / 2, py = y + 10;
    ctx.fillStyle = hexA(theme.ink, 0.10);
    roundRect(ctx, px, py, pw, ph, 30); ctx.fill();
    ctx.strokeStyle = hexA(theme.ink, 0.35); ctx.lineWidth = 3; ctx.stroke();
    ctx.fillStyle = hexA(theme.ink, 0.28);
    roundRect(ctx, px + pw / 2 - 26, py + 12, 52, 10, 5); ctx.fill();
    ctx.fillStyle = hexA(theme.accent, 0.28);
    roundRect(ctx, px + 16, py + 44, pw - 32, 78, 12); ctx.fill();
    ctx.fillStyle = hexA(theme.ink, 0.14);
    roundRect(ctx, px + 16, py + 136, pw - 32, 26, 8); ctx.fill();
    roundRect(ctx, px + 16, py + 176, pw - 70, 26, 8); ctx.fill();
  } else if (visual.id === 'dashboard') {
    const bars = [0.35, 0.62, 0.48, 0.85, 0.7];
    const bw = 62, gap = 34;
    const startX = x + 60;
    bars.forEach((v, i) => {
      const bh = (H2 - 130) * v;
      ctx.fillStyle = i === 3 ? hexA(theme.accent, 0.85) : hexA(theme.ink, 0.22);
      roundRect(ctx, startX + i * (bw + gap), y + H2 - 50 - bh, bw, bh, 12); ctx.fill();
    });
    ctx.strokeStyle = hexA(theme.ink, 0.18); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x + 40, y + H2 - 50); ctx.lineTo(x + W2 - 40, y + H2 - 50); ctx.stroke();
  } else {
    // جدول: صفوف وخطوط
    for (let i = 0; i < 4; i++) {
      const ry = y + 40 + i * 66;
      ctx.fillStyle = hexA(theme.ink, i === 0 ? 0.20 : 0.09);
      roundRect(ctx, x + 30, ry, W2 - 60, 46, 10); ctx.fill();
      ctx.fillStyle = hexA(theme.accent, i === 0 ? 0.55 : 0.25);
      roundRect(ctx, x + 44, ry + 16, 90, 14, 7); ctx.fill();
    }
  }
  ctx.restore();
  return H2 + 40;
}

/* ───────── أشكال بالمعنى: بنختار الشكل من معنى الجملة مش من كلمة واحدة ─────────
   كل مفهوم له كلمات ومشتقاتها بالعربي، والرسم بيتحرّك مع دخول المشهد. */
export const CONCEPTS = {
  money: {
    label: 'فلوس وفواتير',
    aliases: /فلوس|مبلغ|جنيه|دولار|سعر|اسعار|خصم|تخفيض|عرض|عروض|فاتوره|فواتير|دفع|ادفع|سعر|ميزانيه|ربح|ايراد|تكلفه|ببلاش|مجانا|رخيص|غالي|عربون|اقساط/,
    draw(ctx, x, y, w, h, th, e) {
      const cw = w * 0.62, ch = cw * 0.55;
      const cx = x + w / 2, cy = y;
      ctx.save(); ctx.globalAlpha = e;
      ctx.fillStyle = hexA(th.accent, 0.18); roundRect(ctx, cx - cw/2, cy, cw, ch, 18); ctx.fill();
      ctx.strokeStyle = hexA(th.accent, 0.7); ctx.lineWidth = 4; roundRect(ctx, cx - cw/2, cy, cw, ch, 18); ctx.stroke();
      ctx.fillStyle = hexA(th.accent, 0.85);
      ctx.beginPath(); ctx.arc(cx, cy + ch/2, ch*0.22, 0, 6.2832); ctx.fill();
      ctx.fillStyle = hexA(th.bg, 0.9);
      ctx.font = `700 ${Math.round(ch*0.26)}px ${th.text || 'sans-serif'}`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.direction = 'rtl';
      ctx.fillText('٪', cx, cy + ch/2 + 2);
      // عملة بتنزل من فوق
      const t = Math.max(0, Math.min(1, (e - 0.35) / 0.65));
      ctx.globalAlpha = t;
      ctx.fillStyle = th.accent;
      ctx.beginPath(); ctx.arc(cx + cw*0.42, cy - 18 + (1-t)*40, 34, 0, 6.2832); ctx.fill();
      ctx.restore();
      return ch + 60;
    },
  },
  growth: {
    label: 'نمو وأرقام',
    aliases: /نمو|زياده|زاد|ارتفاع|ارتفع|تحسن|احصائيات|ارقام|مبيعات|ارباح|نسبه|تطور|كبير|اكتر|ضعف|مضاعف/,
    draw(ctx, x, y, w, h, th, e) {
      const cw = w * 0.66, ch = cw * 0.5, cx = x + w/2, cy = y;
      const vals = [0.35, 0.55, 0.72, 1];
      const bw = cw / (vals.length * 1.8);
      ctx.save(); ctx.globalAlpha = e;
      vals.forEach((v, i) => {
        const bh = ch * v * Math.min(1, (e - i*0.12) / 0.5 < 0 ? 0 : Math.min(1, (e - i*0.12)/0.5));
        const bx = cx - cw/2 + i * bw * 1.8;
        ctx.fillStyle = i === vals.length - 1 ? th.accent : hexA(th.accent, 0.42);
        roundRect(ctx, bx, cy + ch - Math.max(4, bh), bw, Math.max(4, bh), 10); ctx.fill();
      });
      // سهم صاعد فوق الأعمدة
      ctx.strokeStyle = hexA(th.ink, 0.85); ctx.lineWidth = 6; ctx.lineJoin = 'round';
      const ay = cy + 6;
      ctx.beginPath();
      ctx.moveTo(cx - cw/2, ay + 26);
      ctx.lineTo(cx + cw*0.34, ay - 10);
      ctx.lineTo(cx + cw*0.22, ay - 16);
      ctx.moveTo(cx + cw*0.34, ay - 10);
      ctx.lineTo(cx + cw*0.30, ay + 4);
      ctx.stroke();
      ctx.restore();
      return ch + 50;
    },
  },
  clock: {
    label: 'وقت وسرعة',
    aliases: /وقت|دقايق|دقيقه|ثواني|ثانيه|ساعه|ساعات|سريع|بسرعه|فورا|حالا|بكره|النهارده|اسبوع|شهر|سنه|مده|موعد/,
    draw(ctx, x, y, w, h, th, e) {
      const r = w * 0.17, cx = x + w/2, cy = y + r + 8;
      ctx.save(); ctx.globalAlpha = e;
      ctx.strokeStyle = hexA(th.accent, 0.85); ctx.lineWidth = 8;
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, 6.2832); ctx.stroke();
      const ang = -Math.PI/2 + e * Math.PI * 1.5;
      ctx.strokeStyle = th.ink; ctx.lineWidth = 7;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(ang)*r*0.72, cy + Math.sin(ang)*r*0.72); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(-Math.PI/2 + e*2.2)*r*0.45, cy + Math.sin(-Math.PI/2 + e*2.2)*r*0.45); ctx.stroke();
      ctx.restore();
      return r*2 + 40;
    },
  },
  shop: {
    label: 'محل أو متجر',
    aliases: /محل|متجر|دكان|ستور|فرع|فروع|بوتيك|مخزن|معرض|مول/,
    draw(ctx, x, y, w, h, th, e) {
      const cw = w*0.54, ch = cw*0.66, cx = x + w/2, top = y + 26;
      ctx.save(); ctx.globalAlpha = e;
      // جسم المحل
      ctx.fillStyle = hexA(th.ink, 0.10);
      roundRect(ctx, cx-cw/2, top, cw, ch, 14); ctx.fill();
      ctx.strokeStyle = hexA(th.ink, 0.55); ctx.lineWidth = 4;
      roundRect(ctx, cx-cw/2, top, cw, ch, 14); ctx.stroke();
      // شباك العرض
      ctx.fillStyle = hexA(th.accent, 0.30);
      roundRect(ctx, cx-cw/2+18, top+26, cw*0.44, ch*0.42, 10); ctx.fill();
      // الباب
      ctx.fillStyle = hexA(th.accent, 0.75);
      roundRect(ctx, cx+cw*0.06, top+ch*0.34, cw*0.30, ch*0.66, 10); ctx.fill();
      ctx.fillStyle = hexA(th.bg, 0.9);
      ctx.beginPath(); ctx.arc(cx+cw*0.10, top+ch*0.66, 6, 0, 6.2832); ctx.fill();
      // مظلة فوق الواجهة بلونين
      const sw = cw/5;
      for (let i = 0; i < 5; i++) {
        ctx.fillStyle = i % 2 ? hexA(th.accent, 0.9) : hexA(th.ink, 0.85);
        ctx.fillRect(cx - cw/2 + i*sw, top-24, sw, 24);
      }
      ctx.fillStyle = th.accent; ctx.fillRect(cx - cw/2, top-28, cw, 5);
      ctx.restore();
      return ch + 80;
    },
  },
  person: {
    label: 'شخص بيتكلم',
    aliases: /انا|انت|عميل|عملاء|شخص|بتكلم|اتكلم|كلام|بتقول|رايك|تجربه|بتشرح|اشرح/,
    draw(ctx, x, y, w, h, th, e) {
      const r = w*0.1, cx = x + w/2, cy = y + r + 10;
      ctx.save(); ctx.globalAlpha = e;
      ctx.fillStyle = hexA(th.accent, 0.9);
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, 6.2832); ctx.fill();
      ctx.beginPath(); ctx.moveTo(cx - r*1.7, cy + r*2.6);
      ctx.arc(cx, cy + r*2.6, r*1.7, Math.PI, 0); ctx.closePath(); ctx.fill();
      // أقواس الصوت
      for (let i = 0; i < 3; i++) {
        const k = Math.max(0, Math.min(1, (e - i*0.2) / 0.4));
        ctx.globalAlpha = e * k * 0.8;
        ctx.strokeStyle = hexA(th.ink, 0.7); ctx.lineWidth = 5;
        ctx.beginPath(); ctx.arc(cx + r*1.2, cy, r*(1.1 + i*0.45), -0.6, 0.6); ctx.stroke();
      }
      ctx.restore();
      return r*4.4 + 30;
    },
  },
  warning: {
    label: 'تحذير',
    aliases: /تحذير|احذر|خطر|غلط|مشكله|خطا|ممنوع|وقف|توقف|بلاش|ماتعملش|خساره|فشل/,
    draw(ctx, x, y, w, h, th, e) {
      const s = w*0.24, cx = x + w/2, cy = y + s*0.8;
      ctx.save(); ctx.globalAlpha = e;
      ctx.strokeStyle = th.accent; ctx.lineWidth = 10; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(cx, cy - s); ctx.lineTo(cx + s*1.1, cy + s*0.9); ctx.lineTo(cx - s*1.1, cy + s*0.9); ctx.closePath(); ctx.stroke();
      ctx.fillStyle = th.accent;
      ctx.fillRect(cx - 5, cy - s*0.35, 10, s*0.7);
      ctx.beginPath(); ctx.arc(cx, cy + s*0.62, 7, 0, 6.2832); ctx.fill();
      ctx.restore();
      return s*2 + 50;
    },
  },
  checklist: {
    label: 'خطوات وقايمة',
    aliases: /خطوه|خطوات|خطة|قايمه|لسته|شيك|اتاكد|تاكد|راجع|شرط|شروط|قواعد|ورقه|تقرير/,
    draw(ctx, x, y, w, h, th, e) {
      const cw = w*0.6, rowH = 56, rows = 3, ch = rows*rowH + 20, cx = x + w/2, cy = y;
      ctx.save(); ctx.globalAlpha = e;
      ctx.strokeStyle = hexA(th.ink, 0.35); ctx.lineWidth = 3;
      roundRect(ctx, cx-cw/2, cy, cw, ch, 14); ctx.stroke();
      for (let i = 0; i < rows; i++) {
        const k = Math.max(0, Math.min(1, (e - i*0.2) / 0.35));
        const yy = cy + 26 + i*rowH;
        ctx.globalAlpha = e * k;
        ctx.strokeStyle = th.accent; ctx.lineWidth = 6;
        ctx.beginPath(); ctx.moveTo(cx + cw*0.34, yy + 10); ctx.lineTo(cx + cw*0.29, yy + 20); ctx.lineTo(cx + cw*0.18, yy); ctx.stroke();
        ctx.fillStyle = hexA(th.ink, 0.5);
        roundRect(ctx, cx - cw*0.34, yy, cw*0.42, 12, 6); ctx.fill();
      }
      ctx.restore();
      return ch + 50;
    },
  },
  calendar: {
    label: 'تقويم ومواعيد',
    aliases: /تقويم|كالندر|ميعاد|مواعيد|يوم|ايام|تاريخ|جدول مواعيد|حجز|احجز|ميعادي/,
    draw(ctx, x, y, w, h, th, e) {
      const cw = w*0.46, ch = cw*0.8, cx = x + w/2, cy = y;
      ctx.save(); ctx.globalAlpha = e;
      ctx.strokeStyle = hexA(th.ink, 0.45); ctx.lineWidth = 4; roundRect(ctx, cx-cw/2, cy, cw, ch, 14); ctx.stroke();
      ctx.fillStyle = hexA(th.accent, 0.8); ctx.fillRect(cx-cw/2, cy, cw, 22);
      const cell = cw/4;
      for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) {
        const on = (r*4 + c) === 6;
        ctx.fillStyle = on ? th.accent : hexA(th.ink, 0.25);
        const k = on ? Math.max(0, Math.min(1, (e-0.4)/0.4)) : 1;
        ctx.globalAlpha = e * k;
        roundRect(ctx, cx - cw/2 + 12 + c*cell*0.94, cy + 40 + r*cell*0.62, cell*0.6, cell*0.42, 6); ctx.fill();
        ctx.globalAlpha = e;
      }
      ctx.restore();
      return ch + 50;
    },
  },
  message: {
    label: 'رسالة',
    aliases: /رساله|رسايل|رسائل|خبر|خبرني|ابلغ|بلغ|تنبيه|اشعار|واتس|sms|ايميل|ايملات|تواصل/,
    draw(ctx, x, y, w, h, th, e) {
      const cw = w*0.52, ch = cw*0.5, cx = x + w/2, cy = y;
      ctx.save(); ctx.globalAlpha = e;
      ctx.fillStyle = hexA(th.accent, 0.9);
      roundRect(ctx, cx-cw/2, cy, cw, ch, 26); ctx.fill();
      ctx.beginPath(); ctx.moveTo(cx - cw*0.28, cy + ch - 4); ctx.lineTo(cx - cw*0.16, cy + ch + 26); ctx.lineTo(cx - cw*0.06, cy + ch - 4); ctx.fill();
      for (let i = 0; i < 3; i++) {
        const k = Math.max(0, Math.min(1, (e - 0.3 - i*0.15) / 0.3));
        ctx.globalAlpha = e * k;
        ctx.fillStyle = hexA(th.bg, 0.95);
        ctx.beginPath(); ctx.arc(cx - 34 + i*34, cy + ch/2, 10, 0, 6.2832); ctx.fill();
      }
      ctx.restore();
      return ch + 70;
    },
  },
  team: {
    label: 'فريق',
    aliases: /فريق|موظف|موظفين|شركه|شركتي|زمايل|زميل|مجموعه|اداره|مدير|ناس بتشتغل/,
    draw(ctx, x, y, w, h, th, e) {
      const r = w*0.075, cx = x + w/2, cy = y + r + 8;
      ctx.save();
      [-1, 0, 1].forEach((k, i) => {
        const kk = Math.max(0, Math.min(1, (e - i*0.12) / 0.5));
        const px = cx + k * r * 2.6, py = cy + (k === 0 ? -r*0.25 : 0);
        ctx.globalAlpha = e * kk;
        ctx.fillStyle = k === 0 ? th.accent : hexA(th.ink, 0.55);
        ctx.beginPath(); ctx.arc(px, py, r, 0, 6.2832); ctx.fill();
        ctx.beginPath(); ctx.moveTo(px - r*1.6, py + r*2.5); ctx.arc(px, py + r*2.5, r*1.6, Math.PI, 0); ctx.closePath(); ctx.fill();
      });
      ctx.restore();
      return r*4 + 40;
    },
  },
};

/* اختيار بالمعنى: بنشوف الكلمة المفهومية اللي جاية الأول في الجملة
   (مش أي كلمة تطابق)، عشان «محل ملابس فيه عروض» تطلع محل مش فلوس. */
export function pickMeaningVisual(text){
  const t = normAr(text);
  let best = null;
  for (const [id, c] of Object.entries(CONCEPTS)) {
    const re = new RegExp(c.aliases.source, 'i');
    const m = re.exec(t);
    if (!m) continue;
    const at = m.index;
    const len = m[0].length;
    if (!best || at < best.at || (at === best.at && len > best.len)) best = { id, label: c.label, at, len };
  }
  return best ? { kind: 'concept', id: best.id, label: best.label } : null;
}
