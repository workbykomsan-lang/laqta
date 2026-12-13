/* videodecode.js — فك الفيديو بنفسه عبر WebCodecs، عينة ورا عينة.
   بيستخدم فك الجهاز نفسه (هاردوير على الموبايلات اللي عندها)، فالملف اللي
   المتصفح مش قادر يعرضه ممكن نعرضه إحنا. */

export function codecStringFromBox(type, description, entry){
  const u8 = description;
  if (type === 'avcC') {
    const p = u8[1], c = u8[2], l = u8[3];
    const hex = (n) => n.toString(16).toUpperCase().padStart(2, '0');
    return 'avc1.' + hex(p) + hex(c) + hex(l);
  }
  if (type === 'hvcC') {
    const b1 = u8[1];
    const space = (b1 >> 6) & 3, tier = (b1 >> 5) & 1, idc = b1 & 0x1f;
    const compat = ((u8[2] << 24) | (u8[3] << 16) | (u8[4] << 8) | u8[5]) >>> 0;
    const level = u8[12];
    const pre = ['', 'A', 'B', 'C'][space] || '';
    const hex = (compat.toString(16).toUpperCase().replace(/0+$/, '') || '0');
    return (entry === 'hev1' ? 'hev1' : 'hvc1') + '.' + pre + idc + '.' + hex + '.' + (tier ? 'H' : 'L') + level + '.B0';
  }
  return null;
}

export class VideoFrames {
  constructor(buf, info){
    this.buf = buf;
    this.info = info;
    this.codec = codecStringFromBox(info.codecBox, info.description, info.entryType);
    this.idx = 0;
    this.queue = [];
    this.lastT = -1;
    this.cur = null;
    this.dec = null;
    this.err = null;
    this.waiters = [];
    this.flushed = false;
  }

  async open(){
    if (!this.codec) throw new Error('صيغة الفيديو مش معروفة');
    const cfg = { codec: this.codec, codedWidth: this.info.width || 1080, codedHeight: this.info.height || 1920,
      description: this.info.description };
    let ok = false;
    try { const r = await VideoDecoder.isConfigSupported(cfg); ok = !!(r && r.supported); } catch (e) { ok = false; }
    if (!ok) throw new Error('الجهاز مش قادر يفك الفيديو ده');
    this.dec = new VideoDecoder({
      output: (f) => {
        this.queue.push(f);
        const w = this.waiters.shift();
        if (w) w();
      },
      error: (e) => { this.err = e; },
    });
    this.dec.configure(cfg);
    this.restart(0);
    return this;
  }

  restart(sampleIdx){
    this.idx = sampleIdx;
    this.flushed = false;
    this.waiters.forEach(w => w());
    this.waiters = [];
    this.lastT = -1;
    this.queue.forEach(f => { try { f.close(); } catch (e) {} });
    this.queue = [];
  }

  syncIndexFor(t){
    const s = this.info.samples;
    let best = 0;
    for (let i = 0; i < s.length; i++) { if (s[i].time <= t + 0.0005) { if (s[i].sync) best = i; } else break; }
    return best;
  }

  feed(n){
    const s = this.info.samples;
    for (let k = 0; k < n && this.idx < s.length; k++, this.idx++) {
      const sm = s[this.idx];
      const data = this.buf.subarray(sm.offset, sm.offset + sm.size);
      const chunk = new EncodedVideoChunk({
        type: sm.sync ? 'key' : 'delta',
        timestamp: Math.round(sm.time * 1e6),
        duration: 33000,
        data,
      });
      this.dec.decode(chunk);
    }
  }

  /* بيرجّع إطار عند الزمن المطلوب (أقرب إطار قبله).
     الطابور محدود، والإزاحات الزمنية جاية من ctts فالترتيب سليم. */
  async frameFor(t){
    if (this.err) throw this.err;
    if (this.cur === null || t < this.lastT - 0.001) {
      this.restart(this.syncIndexFor(t));
    }
    let guard = 0;
    while (guard++ < 8000) {
      // عندنا إطار يغطي الطلب؟
      if (this.cur && this.lastT <= t + 0.001) {
        const next = this.queue.length ? this.queue[0] : null;
        if (!next || next.timestamp / 1e6 > t + 0.001) {
          if (this.lastT >= t - 0.001 || !next) {
            if (this.lastT >= t - 0.001 || this.idx >= this.info.samples.length) return this.cur;
          }
        }
      }
      if (this.queue.length) {
        const f = this.queue.shift();
        const ft = f.timestamp / 1e6;
        if (ft <= t + 0.001) {
          if (this.cur) { try { this.cur.close(); } catch (e) {} }
          this.cur = f; this.lastT = ft;
          continue;
        }
        this.queue.unshift(f);
        return this.cur;
      }
      if (this.idx < this.info.samples.length) {
        if (this.dec.decodeQueueSize < 16) this.feed(4);
        await new Promise(r => setTimeout(r, 0));
        continue;
      }
      if (!this.flushed) { this.flushed = true; await this.dec.flush(); continue; }
      return this.cur;
    }
    return this.cur;
  }

  close(){ try { this.cur && this.cur.close(); } catch (e) {} try { this.dec && this.dec.close(); } catch (e) {} }
}
