import { demuxMp4 } from './mp4demux.js?v=202612132020';
import { codecStringFromBox } from './videodecode.js?v=202612132020';

/* hevc.js — بنسأل الجهاز نفسه قبل ما نقرر أي طريق.
   فيديو الآيفون بيتصوّر HEVC، وبعض الموبايلات فيها فك HEVC بالهاردوير.
   لو الجهاز عنده، بنفك بالهاردوير (سريع). لو لأ، منوعدش بحاجة مش هتحصل. */

/* بنطلع وصف الكوديك من صندوق hvcC جوه الملف: hvc1.1.6.L93.B0 */
function parseHevcCodecString(buf){
  const u8 = new Uint8Array(buf);
  const txt = (i) => String.fromCharCode(u8[i], u8[i+1], u8[i+2], u8[i+3]);
  let hvcc = -1, avcc = -1;
  for (let i = 4; i + 4 < u8.length; i++) {
    const t = txt(i);
    if (t === 'hvcC' && hvcc < 0) hvcc = i;
    if (t === 'avcC' && avcc < 0) avcc = i;
    if (hvcc >= 0 && avcc >= 0) break;
  }
  if (hvcc < 0 && avcc >= 0) {
    const a = avcc + 4;
    const hex = (n) => n.toString(16).toUpperCase().padStart(2, '0');
    return 'avc1.' + hex(u8[a + 1]) + hex(u8[a + 2]) + hex(u8[a + 3]);
  }
  if (hvcc < 0) return null;
  const b = hvcc + 4;
  const p = u8[b + 1];                       // profile_space(2) tier(1) profile_idc(5)
  const space = (p >> 6) & 3;
  const tier = (p >> 5) & 1;
  const idc = p & 0x1f;
  const compat = ((u8[b+2] << 24) | (u8[b+3] << 16) | (u8[b+4] << 8) | u8[b+5]) >>> 0;
  const level = u8[b + 12];
  const pre = ['', 'A', 'B', 'C'][space] || '';
  /* الشكل القياسي بيشيل الأصفار من آخر الرقم: 0x60000000 → 6 */
  const hex = (compat.toString(16).toUpperCase().replace(/0+$/, '') || '0');
  return 'hvc1.' + pre + idc + '.' + hex + '.' + (tier ? 'H' : 'L') + level + '.B0';
}

/* الفحص: WebCodecs + عنصر الفيديو + MediaSource، بنفس وصف الكوديك */
export async function probeDevice(file){
  const out = { codec: null, webcodecs: false, videoEl: '', mse: false, note: '' };
  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    const info = demuxMp4(buf);
    out.codec = codecStringFromBox(info.codecBox, info.description, info.entryType);
    out.size = { w: info.width, h: info.height };
    out.duration = info.duration;
  } catch (e) {
    try {
      const head = await file.slice(0, Math.min(file.size, 4 * 1024 * 1024)).arrayBuffer();
      out.codec = parseHevcCodecString(head);
    } catch (e2) {}
  }
  const codec = out.codec || 'hvc1.1.6.L93.B0';
  const mime = 'video/mp4; codecs="' + codec + '"';
  try {
    if (typeof VideoDecoder !== 'undefined' && VideoDecoder.isConfigSupported) {
      const w = (out.size && out.size.w) || 1920, h = (out.size && out.size.h) || 1080;
      const r = await VideoDecoder.isConfigSupported({ codec, codedWidth: w, codedHeight: h });
      out.webcodecs = !!(r && r.supported);
    }
  } catch (e) { out.webcodecs = false; }
  try {
    const v = document.createElement('video');
    out.videoEl = v.canPlayType(mime) || '';
  } catch (e) {}
  try {
    out.mse = !!(window.MediaSource && MediaSource.isTypeSupported && MediaSource.isTypeSupported(mime));
  } catch (e) {}
  out.note = out.webcodecs ? 'hardware' : (out.videoEl || out.mse ? 'browser' : 'none');
  return out;
}

/* سطر واحد بالعربي للعميل: يقدر يشغّل فيديو الآيفون ولا لأ */
export function probeLine(p){
  if (!p) return '';
  if (p.webcodecs) return 'جهازك بيشغّل فيديو الآيفون مباشرة (سريع).';
  if (p.videoEl || p.mse) return 'جهازك بيعرض فيديو الآيفون، بس ببطء أكتر.';
  return 'جهازك مش بيشغّل فيديو الآيفون لوحده.';
}
