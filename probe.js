/* probe.js — نقرا رأس الملف نفسه ونقول فيه صوت ولا لأ، وبأي صيغة.
   بيشتغل على MP4/MOV (اللي الموبايلات بتصوّره) من غير أي مكتبة. */

const NAMES = {
  mp4a: 'AAC', 'ac-3': 'AC-3 (دولبي)', 'ec-3': 'E-AC-3 (دولبي)', 'ac-4': 'AC-4',
  opus: 'Opus', Opus: 'Opus', alac: 'ALAC', '.mp3': 'MP3', mp3: 'MP3',
  samr: 'AMR', 'sawb': 'AMR-WB', sowt: 'PCM', twos: 'PCM', lpcm: 'PCM', 'in24': 'PCM', 'in32': 'PCM',
  fl32: 'PCM', fl64: 'PCM', ulaw: 'PCM', alaw: 'PCM', Qclp: 'QCELP', fLaC: 'FLAC',
};

function boxes(view, start, end, want){
  const out = [];
  let o = start;
  while (o + 8 <= end) {
    let size = view.getUint32(o);
    const type = String.fromCharCode(view.getUint8(o + 4), view.getUint8(o + 5), view.getUint8(o + 6), view.getUint8(o + 7));
    let head = 8;
    if (size === 1) { // 64-bit size
      if (o + 16 > end) break;
      const hi = view.getUint32(o + 8), lo = view.getUint32(o + 12);
      size = hi * 4294967296 + lo;
      head = 16;
    } else if (size === 0) {
      size = end - o;
    }
    if (size < head || o + size > end) break;
    if (!want || want === type) out.push({ type, start: o + head, end: o + size, size });
    o += size;
  }
  return out;
}

function find(view, from, to, path){
  let cur = [{ start: from, end: to }];
  for (const want of path) {
    const next = [];
    for (const c of cur) for (const b of boxes(view, c.start, c.end, want)) next.push(b);
    if (!next.length) return [];
    cur = next;
  }
  return cur;
}

/* بيرجّع { ok, kind, tracks:[{codec, name, channels, sampleRate}] }
   kind: 'none' مفيش صوت خالص · 'audio' فيه صوت · 'unknown' مش عارفين نقرا الملف */
export function probeAudio(arrayBuffer){
  try {
    const view = new DataView(arrayBuffer);
    const moovs = boxes(view, 0, view.byteLength, 'moov');
    if (!moovs.length) return { ok: false, kind: 'unknown', tracks: [] };
    const tracks = [];
    for (const mv of moovs) {
      for (const trak of boxes(view, mv.start, mv.end, 'trak')) {
        const hdlr = find(view, trak.start, trak.end, ['mdia', 'hdlr']);
        if (!hdlr.length) continue;
        const h = hdlr[0];
        const handler = String.fromCharCode(view.getUint8(h.start + 8), view.getUint8(h.start + 9), view.getUint8(h.start + 10), view.getUint8(h.start + 11));
        if (handler !== 'soun') continue;
        const stsd = find(view, trak.start, trak.end, ['mdia', 'minf', 'stbl', 'stsd']);
        if (!stsd.length) { tracks.push({ codec: '?', name: 'صوت غير معروف', channels: 0, sampleRate: 0 }); continue; }
        const s = stsd[0];
        // stsd: version/flags (4) + entry_count (4) + أول entry
        const e = s.start + 8;
        if (e + 36 > s.end) continue;
        const codec = String.fromCharCode(view.getUint8(e + 4), view.getUint8(e + 5), view.getUint8(e + 6), view.getUint8(e + 7));
        const channels = view.getUint16(e + 24);
        const sampleRate = view.getUint32(e + 32) / 65536;
        tracks.push({ codec, name: NAMES[codec] || codec, channels, sampleRate: Math.round(sampleRate) });
      }
    }
    if (!tracks.length) return { ok: true, kind: 'none', tracks: [] };
    return { ok: true, kind: 'audio', tracks };
  } catch (e) {
    return { ok: false, kind: 'unknown', tracks: [], error: e && e.message ? e.message : String(e) };
  }
}

/* جملة عربية بسيطة تشرح الحالة */
export function describeAudio(info){
  if (!info || info.kind === 'unknown') return 'مش قادرين نعرف نوع الصوت في الملف ده.';
  if (info.kind === 'none') return 'الملف ده مفيهوش مسار صوت أصلاً (فيديو من غير تسجيل صوت).';
  return info.tracks.map(t => `${t.name}${t.sampleRate ? ' — ' + t.sampleRate + ' هرتز' : ''}${t.channels ? ' — ' + t.channels + ' قناة' : ''}`).join(' · ');
}
