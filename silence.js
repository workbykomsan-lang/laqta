/* silence.js — قص السكتات الحقيقي.
   بنقيس مستوى الصوت كل 20 مللي، وبنلاقي الفترات اللي فيها سكوت،
   وبنقصها من الزمن نفسه (مش بنكتّمها)، وبنسيب جزء صغير قبل وبعد الكلام
   عشان الكلام مايتقطعش. */

export const WIN = 0.02;

export function analyzeSilences(pcm, sr, opts = {}, onProgress){
  const minPause = Math.max(0.3, Number(opts.minPause) || 0.7);   // أقصر سكوت يستاهل القص
  const keep = Math.max(0, Math.min(0.5, Number(opts.keep == null ? 0.15 : opts.keep)));
  const thresh = Number(opts.thresh) || 0.012;                     // مستوى السكوت
  const win = Math.max(1, Math.round(WIN * sr));
  const n = Math.floor(pcm.length / win);
  const rms = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (onProgress && (i & 63) === 0) onProgress(i / Math.max(1, n));
    let s = 0;
    const o = i * win;
    for (let j = 0; j < win; j++) { const v = pcm[o + j]; s += v * v; }
    rms[i] = Math.sqrt(s / win);
  }
  // أقصى مستوى في الملف: لو التسجيل هادي جدًا بنخفّض العتبة معاه
  let peak = 0;
  for (let i = 0; i < n; i++) if (rms[i] > peak) peak = rms[i];
  const limit = Math.min(thresh, Math.max(0.004, peak * 0.08));

  const dur = pcm.length / sr;
  const cuts = [];
  let i = 0;
  while (i < n) {
    if (rms[i] > limit) { i++; continue; }
    let j = i;
    while (j < n && rms[j] <= limit) j++;
    const start = i * WIN, end = Math.min(dur, j * WIN);
    if (end - start >= minPause) {
      const a = Math.min(end, start + keep);
      const b = Math.max(a, end - keep);
      if (b - a > 0.05) cuts.push({ start: +a.toFixed(3), end: +b.toFixed(3) });
    }
    i = j;
  }
  // الفترات اللي بنحتفظ بيها = العكس
  const kept = [];
  let cur = 0;
  for (const c of cuts) {
    if (c.start > cur) kept.push({ srcStart: cur, srcEnd: c.start });
    cur = Math.max(cur, c.end);
  }
  if (cur < dur) kept.push({ srcStart: cur, srcEnd: dur });
  let out = 0;
  kept.forEach(k => { k.outStart = +out.toFixed(3); out += k.srcEnd - k.srcStart; });
  const saved = cuts.reduce((s, c) => s + (c.end - c.start), 0);
  return { cuts, kept, saved: +saved.toFixed(3), total: +dur.toFixed(3), out: +out.toFixed(3), limit };
}

/* قص الصوت نفسه على الفترات المحفوظة، مع تلاشي قصير عند اللحام */
export function cutPcm(pcm, sr, kept, fade = 0.006){
  const f = Math.max(1, Math.round(fade * sr));
  let total = 0;
  kept.forEach(k => { total += Math.max(0, Math.round((k.srcEnd - k.srcStart) * sr)); });
  const out = new Float32Array(total);
  let o = 0;
  for (const k of kept) {
    const a = Math.round(k.srcStart * sr), b = Math.min(pcm.length, Math.round(k.srcEnd * sr));
    const len = Math.max(0, b - a);
    for (let i = 0; i < len; i++) out[o + i] = pcm[a + i];
    // تلاشي داخل/خارج بسيط عشان مايبقاش فيه طقة
    for (let i = 0; i < f && i < len; i++) { out[o + i] *= i / f; out[o + len - 1 - i] *= i / f; }
    o += len;
  }
  return out;
}

/* زمن في الأصل ← زمن بعد القص */
export function remapTime(t, kept){
  if (!kept || !kept.length) return t;
  for (const k of kept) {
    if (t < k.srcStart) return k.outStart;
    if (t <= k.srcEnd) return k.outStart + (t - k.srcStart);
  }
  const last = kept[kept.length - 1];
  return last.outStart + (last.srcEnd - last.srcStart);
}
