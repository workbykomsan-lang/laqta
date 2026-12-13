/* mp4demux.js — قارئ MP4 صغير: بيطلع وصف الكوديك وقائمة العينات (مكان + حجم + زمن).
   مش مكتبة كاملة، بس اللي محتاجينه عشان نفك الفيديو بنفسنا. */

const dv = (b, o) => new DataView(b.buffer || b, o || 0);
const fourcc = (b, o) => String.fromCharCode(b[o], b[o+1], b[o+2], b[o+3]);

function boxes(buf, start, end){
  const out = [];
  let p = start;
  while (p + 8 <= end) {
    const v = dv(buf).getUint32(p);
    const type = fourcc(buf, p + 4);
    let size = v, head = 8;
    if (v === 1) { size = Number(dv(buf).getBigUint64(p + 8)); head = 16; }
    else if (v === 0) size = end - p;
    if (size < head || p + size > end + 1) break;
    out.push({ type, start: p + head, end: p + size, size });
    p += size;
  }
  return out;
}
const find = (list, type) => list.find(b => b.type === type);
const findAll = (list, type) => list.filter(b => b.type === type);

export function demuxMp4(buf){
  const top = boxes(buf, 0, buf.length);
  const moov = find(top, 'moov');
  if (!moov) throw new Error('الملف مش MP4 صالح');
  const mvhd = find(boxes(buf, moov.start, moov.end), 'mvhd');
  const d0 = dv(buf);
  let movieScale = 1000;
  if (mvhd) movieScale = d0.getUint32(mvhd.start + (buf[mvhd.start] === 1 ? 20 : 12));

  for (const trak of findAll(boxes(buf, moov.start, moov.end), 'trak')) {
    const tks = boxes(buf, trak.start, trak.end);
    const mdia = find(tks, 'mdia');
    if (!mdia) continue;
    const ms = boxes(buf, mdia.start, mdia.end);
    const hdlr = find(ms, 'hdlr');
    if (!hdlr || fourcc(buf, hdlr.start + 8) !== 'vide') continue;
    const mdhd = find(ms, 'mdhd');
    if (!mdhd) continue;
    const big = buf[mdhd.start] === 1;
    const scale = dv(buf).getUint32(mdhd.start + (big ? 20 : 12));
    const dur = big ? Number(dv(buf).getBigUint64(mdhd.start + 24)) : dv(buf).getUint32(mdhd.start + 16);
    const minf = find(ms, 'minf');
    const stbl = minf && find(boxes(buf, minf.start, minf.end), 'stbl');
    if (!stbl) continue;
    const sb = boxes(buf, stbl.start, stbl.end);
    const stsd = find(sb, 'stsd');
    const stsz = find(sb, 'stsz');
    const stco = find(sb, 'stco');
    const co64 = find(sb, 'co64');
    const stsc = find(sb, 'stsc');
    const stts = find(sb, 'stts');
    const ctts = find(sb, 'ctts');
    const stss = find(sb, 'stss');
    if (!stsd || !stsz || (!stco && !co64) || !stsc || !stts) continue;

    // وصف الكوديك: hvcC أو avcC جوه أول sample entry
    const entryStart = stsd.start + 8;
    const entryType = fourcc(buf, entryStart + 4);
    const entryEnd = entryStart + dv(buf).getUint32(entryStart);
    let description = null, box = null;
    for (const b of boxes(buf, entryStart + 86, entryEnd)) {
      if (b.type === 'hvcC' || b.type === 'avcC') { box = b; description = buf.slice(b.start, b.end); break; }
    }
    const sampleCount = dv(buf).getUint32(stsz.start + 8);
    const uniform = dv(buf).getUint32(stsz.start + 4);
    const sizes = [];
    for (let i = 0; i < sampleCount; i++) sizes.push(uniform || dv(buf).getUint32(stsz.start + 12 + i * 4));

    const chunkOffsets = [];
    if (stco) { const n = dv(buf).getUint32(stco.start + 4); for (let i = 0; i < n; i++) chunkOffsets.push(dv(buf).getUint32(stco.start + 8 + i * 4)); }
    else { const n = dv(buf).getUint32(co64.start + 4); for (let i = 0; i < n; i++) chunkOffsets.push(Number(dv(buf).getBigUint64(co64.start + 8 + i * 8))); }

    const stscN = dv(buf).getUint32(stsc.start + 4);
    const stscRows = [];
    for (let i = 0; i < stscN; i++) {
      const o = stsc.start + 8 + i * 12;
      stscRows.push({ first: dv(buf).getUint32(o), perChunk: dv(buf).getUint32(o + 4) });
    }
    const sttsN = dv(buf).getUint32(stts.start + 4);
    const deltas = [];
    for (let i = 0; i < sttsN; i++) {
      const o = stts.start + 8 + i * 8;
      const count = dv(buf).getUint32(o), delta = dv(buf).getUint32(o + 4);
      for (let k = 0; k < count && deltas.length < sampleCount; k++) deltas.push(delta);
    }
    /* إزاحات العرض: بترتيب الفك غير ترتيب العرض لما فيه B-frames.
       من غيرها الزمن بيرجع لورا وكل حاجة تتلخبط. */
    const ctsOffsets = [];
    if (ctts) {
      const n = dv(buf).getUint32(ctts.start + 4);
      const version = buf[ctts.start];
      for (let i = 0; i < n && ctsOffsets.length < sampleCount; i++) {
        const o = ctts.start + 8 + i * 8;
        const count = dv(buf).getUint32(o);
        const off = version === 1 ? dv(buf).getInt32(o + 4) : dv(buf).getUint32(o + 4);
        for (let k = 0; k < count && ctsOffsets.length < sampleCount; k++) ctsOffsets.push(off);
      }
    }
    const sync = new Set();
    if (stss) { const n = dv(buf).getUint32(stss.start + 4); for (let i = 0; i < n; i++) sync.add(dv(buf).getUint32(stss.start + 8 + i * 4)); }
    else for (let i = 1; i <= sampleCount; i++) sync.add(i);

    // توزيع العينات على الـ chunks
    const samples = [];
    let si = 0, time = 0;
    for (let ci = 0; ci < chunkOffsets.length && si < sampleCount; ci++) {
      let per = stscRows[0].perChunk;
      for (const r of stscRows) if (ci + 1 >= r.first) per = r.perChunk;
      let off = chunkOffsets[ci];
      for (let k = 0; k < per && si < sampleCount; k++) {
        const size = sizes[si];
        const dts = time / scale;
        const cts = (time + (ctsOffsets[si] || 0)) / scale;
        samples.push({ offset: off, size, time: cts, dts, sync: sync.has(si + 1) });
        off += size; time += deltas[si] || 0; si++;
      }
    }
    const width = dv(buf).getUint16(entryStart + 32);
    const height = dv(buf).getUint16(entryStart + 34);
    return {
      width, height,
      codecBox: box && box.type,
      description,
      entryType,
      timescale: scale,
      duration: dur / scale,
      samples,
      sampleCount: samples.length,
    };
  }
  throw new Error('مفيش مسار فيديو في الملف');
}
