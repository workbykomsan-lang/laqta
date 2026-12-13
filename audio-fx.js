/* audio-fx.js — موسيقى ومؤثرات بتتولّد جوّه الصفحة (Web Audio مش مطلوب).
   كل الأصوات من تصنيع رياضي هنا، مفيش أي ملف صوتي من طرف تالت:
   مفيش حقوق ملكية، مفيش إسناد مطلوب، ومفيش أي خطر على اشتراك مدفوع. */

const TAU = Math.PI * 2;

function rnd(seed){
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

/* ── مؤثرات قصيرة ── */
export function sfx(kind, sr = 48000){
  const r = rnd(kind === 'impact' ? 7 : kind === 'whoosh' ? 13 : 29);
  const len = Math.round(sr * (kind === 'impact' ? 0.5 : kind === 'riser' ? 0.7 : 0.34));
  const out = new Float32Array(len);
  let lp = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr, p = i / len;
    const noise = r() * 2 - 1;
    if (kind === 'whoosh') {
      const env = Math.sin(Math.PI * Math.pow(p, 0.7));
      const cut = 0.02 + 0.5 * Math.sin(Math.PI * p);      // فلتر بيتفتح ويقفل
      lp += (noise - lp) * cut;
      out[i] = lp * env * 0.55;
    } else if (kind === 'impact') {
      const env = Math.exp(-p * 7);
      const body = Math.sin(TAU * (58 + 30 * Math.exp(-p * 4)) * t);
      out[i] = (body * 0.85 + noise * 0.15 * Math.exp(-p * 18)) * env * 0.7;
    } else if (kind === 'riser') {
      const env = Math.pow(p, 1.6);
      const f = 200 + 1800 * p;
      out[i] = (Math.sin(TAU * f * t) * 0.25 + noise * 0.25) * env * 0.5;
    } else {                                                 // pop
      const env = Math.exp(-p * 12);
      out[i] = Math.sin(TAU * (520 + 260 * (1 - p)) * t) * env * 0.5;
    }
  }
  // نهاية ناعمة تمنع الطقطقة
  const f = Math.min(len, Math.round(sr * 0.01));
  for (let i = 0; i < f; i++) { out[i] *= i / f; out[len - 1 - i] *= i / f; }
  return out;
}

/* ── موسيقى: باد + أربيجيو، مقام مختلف لكل قالب ── */
const SCALES = {
  poster:    { root: 146.83, steps: [0, 3, 5, 7, 10], bpm: 84 },   // مينور دافي
  editorial: { root: 174.61, steps: [0, 2, 4, 7, 9],  bpm: 76 },   // ماجور هادي
  ticker:    { root: 164.81, steps: [0, 3, 7, 10, 12], bpm: 96 },  // بنتاتونيك حركي
  kinetic:   { root: 130.81, steps: [0, 5, 7, 10],    bpm: 104 },  // حركي
  swiss:     { root: 155.56, steps: [0, 2, 5, 7, 9],  bpm: 88 },   // نظيف
  clay:      { root: 138.59, steps: [0, 4, 7, 11],    bpm: 72 },   // دافي
};
export function music(design, seconds, sr = 48000){
  const sc = SCALES[design] || SCALES.poster;
  const len = Math.max(1, Math.round(sr * Math.min(seconds, 180)));
  const out = new Float32Array(len);
  const beat = 60 / sc.bpm;
  const noteAt = (step) => sc.root * Math.pow(2, sc.steps[((step % sc.steps.length) + sc.steps.length) % sc.steps.length] / 12);
  let phase1 = 0, phase2 = 0, lp = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const bar = Math.floor(t / (beat * 4));
    const chord = [0, 2, 4].map(k => noteAt(bar * 2 + k));
    // باد: تلات نغمات ناعمة
    let pad = 0;
    for (const f of chord) pad += Math.sin(TAU * f * t) + 0.35 * Math.sin(TAU * f * 2 * t);
    pad /= chord.length;
    // أربيجيو خفيف كل نص ضربة
    const step = Math.floor(t / (beat / 2));
    const af = noteAt(step) * 2;
    const aEnv = Math.exp(-((t % (beat / 2)) / (beat / 2)) * 3.2);
    const arp = Math.sin(TAU * af * t) * aEnv * 0.35;
    // فلتر ناعم + اتساع بسيط
    lp += ((pad * 0.5 + arp) - lp) * 0.16;
    const swell = 0.85 + 0.15 * Math.sin(TAU * t / (beat * 8));
    out[i] = lp * swell * 0.30;
  }
  // دخول وخروج ناعم
  const fade = Math.round(sr * 0.8);
  for (let i = 0; i < fade && i < len; i++) { out[i] *= i / fade; out[len - 1 - i] *= i / fade; }
  return out;
}

/* ── توطية الموسيقى تحت الصوت (sidechain): بتهدى أول ما الكلام يبدأ ── */
export function duck(mus, voice, sr, opts = {}){
  const depth = opts.depth == null ? 0.72 : opts.depth;   // قد إيه توطى
  const win = Math.round(sr * 0.03);
  const n = Math.min(mus.length, Math.max(voice ? voice.length : 0, mus.length));
  const out = new Float32Array(mus.length);
  out.set(mus);
  if (!voice || !voice.length) return out;
  // مظروف من طاقة الصوت
  const frames = Math.ceil(mus.length / win);
  const env = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let s = 0, c = 0;
    for (let i = f * win; i < Math.min(voice.length, (f + 1) * win); i++) { s += voice[i] * voice[i]; c++; }
    env[f] = c ? Math.sqrt(s / c) : 0;
  }
  // تنعيم
  let sm = 0;
  for (let f = 0; f < frames; f++) { sm = sm * 0.6 + env[f] * 0.4; env[f] = sm; }
  const peak = env.reduce((a, b) => Math.max(a, b), 0) || 1;
  const attack = 0.35, release = 0.06;
  let g = 1;
  for (let f = 0; f < frames; f++) {
    const target = 1 - depth * Math.min(1, env[f] / (peak * 0.5));
    g += (target - g) * (target < g ? attack : release);
    const from = f * win, to = Math.min(mus.length, (f + 1) * win);
    for (let i = from; i < to; i++) out[i] = mus[i] * g;
  }
  return out;
}

/* ── خلط نهائي: كلام + موسيقى + مؤثرات على حدود المشاهد ── */
export function mixSoundtrack(voice, sr, spec, opts = {}){
  const dur = Math.max(voice ? voice.length / sr : 0, spec && spec.meta ? spec.meta.duration : 0);
  const len = Math.max(1, Math.round(dur * sr));
  const out = new Float32Array(len);
  if (voice) out.set(voice.subarray(0, Math.min(voice.length, len)));

  if (opts.music !== false) {
    const design = (spec && spec.theme && spec.theme.design) || 'poster';
    const mus = music(design, dur, sr);
    const ducked = duck(mus, voice, sr, { depth: opts.musicDepth == null ? 0.72 : opts.musicDepth });
    const gain = opts.musicGain == null ? 0.55 : opts.musicGain;
    for (let i = 0; i < Math.min(len, ducked.length); i++) out[i] += ducked[i] * gain;
  }
  if (opts.sfx !== false && spec && spec.scenes) {
    const scenes = spec.scenes;
    const kinds = ['impact', 'whoosh', 'pop', 'whoosh'];
    scenes.forEach((sc, i) => {
      const kind = i === 0 ? 'impact' : kinds[i % kinds.length];
      const clip = sfx(kind, sr);
      const at = Math.round(sc.t0 * sr);
      for (let k = 0; k < clip.length && at + k < len; k++) out[at + k] += clip[k] * 0.32;
    });
  }
  /* مستوى صوت العميل بيفضل زي ما هو: مفيش أي تخفيض عام.
     لو الخلط طلع فوق الحد، بنخفّض الموسيقى والمؤثرات بس (الطبقة اللي ضفناها). */
  const vlen = voice ? Math.min(voice.length, len) : 0;
  let addPeak = 0, mixPeak = 0;
  for (let i = 0; i < len; i++) {
    const v = i < vlen ? voice[i] : 0;
    addPeak = Math.max(addPeak, Math.abs(out[i] - v));
    mixPeak = Math.max(mixPeak, Math.abs(out[i]));
  }
  const head = Math.max(0.001, 1 - Math.min(1, Math.abs(vlen ? 0 : 0)));
  let trim = 1;
  if (mixPeak > 0.99 && addPeak > 0) trim = Math.max(0, (0.99 - (mixPeak - addPeak)) / addPeak);
  if (trim < 1) {
    for (let i = 0; i < len; i++) {
      const v = i < vlen ? voice[i] : 0;
      out[i] = v + (out[i] - v) * trim;
    }
  }
  return out;
}
