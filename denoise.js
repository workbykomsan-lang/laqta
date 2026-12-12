/* denoise.js — تنضيف صوت حقيقي: طرح طيفي (spectral subtraction) بستفت وتحويل فوري.
   بيقدّر ضوضاء الخلفية من أهدأ المقاطع لكل تردد، وبيشيلها مع أرضية طيفية
   عشان الصوت مايبقاش مجوّف أو معدّن. */

function fft(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (inverse ? 2 : -2) * Math.PI / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

/* high-pass بسيط يقلل دمدمة الميكروفون */
function highpass(x, sr, fc = 85) {
  const rc = 1 / (2 * Math.PI * fc), dt = 1 / sr, a = rc / (rc + dt);
  const y = new Float32Array(x.length);
  let prevX = 0, prevY = 0;
  for (let i = 0; i < x.length; i++) { const v = a * (prevY + x[i] - prevX); y[i] = v; prevX = x[i]; prevY = v; }
  return y;
}

/* strength: 1 = متوازن، 1.5 = أقوى، 0.6 = لطيف */
export function denoise(pcm, sr, strength = 1, onProgress) {
  if (pcm.length > sr * 120) pcm = pcm.subarray(0, sr * 120);   // سقف دقيقتين
  const N = 1024, HOP = 256;
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
  const frames = Math.max(1, Math.floor((pcm.length - N) / HOP) + 1);
  const bins = N / 2 + 1;

  // 1) طيف كل إطار
  const mags = [];
  const phases = [];
  for (let f = 0; f < frames; f++) {
    if (onProgress && f % 40 === 0) onProgress(0.45 * f / frames);
    const re = new Float32Array(N), im = new Float32Array(N);
    const off = f * HOP;
    for (let i = 0; i < N; i++) re[i] = (pcm[off + i] || 0) * win[i];
    fft(re, im, false);
    const m = new Float32Array(bins), ph = new Float32Array(bins);
    for (let b = 0; b < bins; b++) { m[b] = Math.hypot(re[b], im[b]); ph[b] = Math.atan2(im[b], re[b]); }
    mags.push(m); phases.push(ph);
  }

  // 2) تقدير الضوضاء: لكل تردد، متوسط أهدأ 15% من الإطارات (من غير نسخ زيادة)
  const noise = new Float32Array(bins);
  const col = new Float32Array(frames);
  for (let b = 0; b < bins; b++) {
    for (let f = 0; f < frames; f++) col[f] = mags[f][b];
    const sorted = col.slice().sort();
    const k = Math.max(1, Math.floor(sorted.length * 0.15));
    let s = 0; for (let i = 0; i < k; i++) s += sorted[i];
    noise[b] = s / k;
  }

  // 3) طرح طيفي مع أرضية (عشان مايبقاش صوت معدّن)
  const alpha = 2.2 * strength, floor = 0.06;
  const out = new Float32Array(pcm.length + N);
  const acc = new Float32Array(out.length);
  const re = new Float32Array(N), im = new Float32Array(N);
  for (let f = 0; f < frames; f++) {
    re.fill(0); im.fill(0);
    for (let b = 0; b < bins; b++) {
      const m = mags[f][b], nz = noise[b];
      const clean = Math.max(m - alpha * nz, floor * m);
      const g = m > 1e-9 ? clean / m : 0;
      const ph = phases[f][b];
      const val = m * g;
      re[b] = val * Math.cos(ph); im[b] = val * Math.sin(ph);
      if (b > 0 && b < N / 2) { re[N - b] = re[b]; im[N - b] = -im[b]; }
    }
    fft(re, im, true);
    const off = f * HOP;
    for (let i = 0; i < N; i++) acc[off + i] += re[i] * win[i];
  }
  // تطبيع الوزن (Hann مع تداخل 75%)
  const norm = new Float32Array(out.length);
  for (let f = 0; f < frames; f++) {
    const off = f * HOP;
    for (let i = 0; i < N; i++) norm[off + i] += win[i] * win[i];
  }
  const y = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) y[i] = norm[i] > 1e-6 ? acc[i] / norm[i] : acc[i];
  const hp = highpass(y, sr);
  // لو الطرح قتل الصوت، منرجعش حاجة أسوأ من الأصل
  let before = 0, after = 0;
  for (let i = 0; i < pcm.length; i += 7) { before += pcm[i] * pcm[i]; after += hp[i] * hp[i]; }
  if (after < before * 0.02) return pcm.slice(0);
  return hp;
}

/* قياس أرضية الضوضاء: أهدأ 10% من الإطارات (dB) */
export function noiseFloorDb(pcm, sr) {
  const win = Math.max(1, Math.round(0.03 * sr));
  const rms = [];
  for (let i = 0; i + win < pcm.length; i += win) {
    let s = 0;
    for (let j = 0; j < win; j++) { const v = pcm[i + j]; s += v * v; }
    rms.push(Math.sqrt(s / win));
  }
  if (!rms.length) return -120;
  rms.sort((a, b) => a - b);
  const k = Math.max(1, Math.floor(rms.length * 0.1));
  let s = 0; for (let i = 0; i < k; i++) s += rms[i];
  const floor = s / k;
  return Math.round(20 * Math.log10(Math.max(1e-8, floor)));
}

/* مستوى الكلام: أعلـى 10% (dB) */
export function speechDb(pcm, sr) {
  const win = Math.max(1, Math.round(0.03 * sr));
  const rms = [];
  for (let i = 0; i + win < pcm.length; i += win) {
    let s = 0;
    for (let j = 0; j < win; j++) { const v = pcm[i + j]; s += v * v; }
    rms.push(Math.sqrt(s / win));
  }
  if (!rms.length) return -120;
  rms.sort((a, b) => a - b);
  const k = Math.max(1, Math.floor(rms.length * 0.1));
  let s = 0; for (let i = rms.length - k; i < rms.length; i++) s += rms[i];
  return Math.round(20 * Math.log10(Math.max(1e-8, s / k)));
}
