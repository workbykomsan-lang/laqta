/* visuals.js — كل مشهد بياخد شكل يطابق كلامه:
   أيقونة ماركة حقيقية (simple-icons، CC0) أو واجهة مرسومة بالكود (شات، متصفح، موبايل، لوحة، جدول). */

import { ICON_PATHS } from './icons-data.js';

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
