/* exporter.js — تصدير الريل في المتصفح.
   المسار الأساسي: WebCodecs (H.264) + mp4-muxer ← MP4 حقيقي.
   لو المتصفح ما بيدعمش WebCodecs: MediaRecorder (MP4 لو متاح، وإلا WebM).
   مسارين للإطارات: بدون فيديو = إطار-بإطار حتمي؛ مع فيديو المستخدم = تسجيل بالزمن الحقيقي. */

import { Muxer, ArrayBufferTarget } from './mp4-muxer.mjs';
import { drawFrame, W, H } from './render.js?v=202612122200';

const CODECS = [
  'avc1.640028', // High 4.0
  'avc1.4D4028', // Main 4.0
  'avc1.42E028', // Baseline 4.0
  'avc1.640032', // High 5.0
];

export function supportsWebCodecs(){
  return typeof window.VideoEncoder === 'function' && typeof window.VideoFrame === 'function';
}

async function pickCodec(fps, bitrate, size){
  if (!supportsWebCodecs()) return null;
  const w = (size && size.w) || W, h = (size && size.h) || H;
  const scales = [{ hardwareAcceleration: 'prefer-hardware' }, { hardwareAcceleration: 'prefer-software' }, {}];
  for (const codec of CODECS) {
    for (const extra of scales) {
      try {
        const cfg = { codec, width: w, height: h, bitrate, framerate: fps, avc: { format: 'avc' }, ...extra };
        const r = await VideoEncoder.isConfigSupported(cfg);
        if (r && r.supported) return cfg;
      } catch (e) { /* جرّب اللي بعده */ }
    }
  }
  return null;
}
/* بنقيس سرعة التشفير الحقيقية على الجهاز اللي شغّال، وبنختار أكبر مقاس
   يخلّي الريل (١٣ ثانية) يخلص في حدود ٢٠ ثانية. القياس من الجهاز نفسه مش تخمين. */
async function pickEncodeSize(spec, assets, fps, bitrate, budgetMs){
  const dur = Math.max(1, Number(spec && spec.meta && spec.meta.duration) || 10);
  const frames = Math.round(dur * fps);
  const cands = [{ w: 1080, h: 1920 }, { w: 900, h: 1600 }, { w: 720, h: 1280 }, { w: 540, h: 960 }];
  for (const size of cands) {
    const cfg = await pickCodec(fps, bitrate, size);
    if (!cfg) continue;
    const perFrameBudget = budgetMs / frames;              // مللي لكل إطار
    let ms = null;
    try {
      const cv = document.createElement('canvas'); cv.width = size.w; cv.height = size.h;
      const cx = cv.getContext('2d', { alpha: false });
      cx.fillStyle = '#02462E'; cx.fillRect(0, 0, size.w, size.h);
      const pAssets = { ...(assets || {}), scale: size.w / W };
      const pDur = Math.max(1, Number(spec && spec.meta && spec.meta.duration) || 10);
      const enc = new VideoEncoder({ output() {}, error() {} });
      enc.configure(cfg);
      const t0 = performance.now();
      for (let i = 0; i < 4; i++) {
        /* القياس على كادر حقيقي من الريل نفسه: مشهد فيه صورة وكابشن،
           لأن الإطار السادة بيتشفّر أسرع بكتير من إطار فيه فيديو. */
        try { drawFrame(cx, spec, Math.min(pDur - 0.05, pDur * 0.35 + i * 0.06), pAssets); } catch (e) {}
        const f = new VideoFrame(cv, { timestamp: i * 33333, duration: 33333 });
        enc.encode(f, { keyFrame: i === 0 }); f.close();
      }
      await enc.flush(); enc.close();
      ms = (performance.now() - t0) / 4;
    } catch (e) { ms = null; try { (window.__cal = window.__cal || []).push({ w: size.w, err: String(e && e.message || e) }); } catch (e2) {} }
    if (ms == null) continue;
    if (ms <= perFrameBudget) return { ...size, cfg, msPerFrame: +ms.toFixed(1) };
  }
  // مفيش مقاس حقق الميزانية: نرجع أصغر واحد متاح
  const last = { w: 720, h: 1280 };
  const cfg = await pickCodec(fps, bitrate, last);
  return cfg ? { ...last, cfg, msPerFrame: null } : null;
}

/* القياس على مسار التصدير نفسه: نفس الكادر، نفس القص، نفس المشفّر.
   بناخد ١٠ فريمات من نص الريل، بنقيس الزمن الحقيقي، وبنختار أكبر مقاس
   متوقّع يخلّص الريل في حدود الميزانية. الرقم من الجهاز اللي شغّال، مش تخمين. */
async function calibrateSize(spec, assets, fps, bitrate, budgetMs){
  const dur = Math.max(0.2, Number(spec && spec.meta && spec.meta.duration) || 10);
  const totalFrames = Math.round(dur * fps);
  const cuts = (assets && Array.isArray(assets.cuts) && assets.cuts.length) ? assets.cuts : null;
  const v = assets && assets.video;
  const seekTo = (t) => new Promise(res => {
    if (!v) return res();
    let done = false;
    const fin = () => { if (!done) { done = true; v.removeEventListener('seeked', fin); res(); } };
    v.addEventListener('seeked', fin);
    try { v.currentTime = t; } catch (e) { fin(); }
    setTimeout(fin, 400);
  });
  const cands = [{ w: 1080, h: 1920 }, { w: 720, h: 1280 }, { w: 540, h: 960 }];
  const N = 10;
  let fallback = null;
  for (const size of cands) {
    const cfg = await pickCodec(fps, bitrate, size);
    if (!cfg) continue;
    const cv = document.createElement('canvas'); cv.width = size.w; cv.height = size.h;
    const cx = cv.getContext('2d', { alpha: false });
    const a2 = { ...(assets || {}), scale: size.w / W };
    let ms = null;
    try {
      const enc = new VideoEncoder({ output() {}, error() {} });
      enc.configure(cfg);
      const t0 = performance.now();
      for (let i = 0; i < N; i++) {
        const t = Math.min(dur - 0.05, (dur * 0.4) + i / fps);
        if (cuts) {
          const w = cuts.find(c => t >= c.outStart && t < c.outStart + (c.srcEnd - c.srcStart)) || cuts[cuts.length - 1];
          const src = w.srcStart + Math.min(w.srcEnd - w.srcStart, Math.max(0, t - w.outStart));
          await seekTo(src);
        } else if (v) {
          await seekTo(Math.max(0, (Number(spec.footage && spec.footage.start) || 0) + t));
        }
        try { drawFrame(cx, spec, t, a2); } catch (e) {}
        const f = new VideoFrame(cv, { timestamp: i * 33333, duration: 33333 });
        enc.encode(f, { keyFrame: i === 0 }); f.close();
        if (i === 3) {
          const per = (performance.now() - t0) / 4;
          if (per * totalFrames > budgetMs * 3) break;   // بعيد أوي، منكملش
        }
      }
      await enc.flush(); enc.close();
      const used = performance.now() - t0;
      ms = used / N;
    } catch (e) { ms = null; }
    if (ms == null) continue;
    const projected = Math.round(ms * totalFrames);
    try { (window.__cal = window.__cal || []).push({ w: size.w, ms: +ms.toFixed(1), projected }); } catch (e) {}
    if (!fallback) fallback = { ...size, cfg, msPerFrame: +ms.toFixed(1), projected };
    if (projected <= budgetMs) return { ...size, cfg, msPerFrame: +ms.toFixed(1), projected };
  }
  return fallback;
}

function makeCanvas(size){
  const c = document.createElement('canvas');
  c.width = (size && size.w) || W; c.height = (size && size.h) || H;
  return { canvas: c, ctx: c.getContext('2d', { alpha: false }) };
}

function makeEncoder(cfg, fps, audio, size){
  const opts = {
    target: new ArrayBufferTarget(),
    video: { codec: 'avc', width: (size && size.w) || W, height: (size && size.h) || H, frameRate: fps },
    fastStart: 'in-memory',
  };
  if (audio) opts.audio = { codec: audio.codec, sampleRate: audio.sampleRate, numberOfChannels: audio.numberOfChannels || 1 };
  const muxer = new Muxer(opts);
  let err = null;
  const enc = new VideoEncoder({
    output: (chunk, meta) => { try { muxer.addVideoChunk(chunk, meta); } catch (e) { err = e; } },
    error: e => { err = e; },
  });
  enc.configure(cfg);
  const addAudio = () => {
    if (!audio || !audio.chunks) return;
    for (const c of audio.chunks) { try { muxer.addAudioChunk(c.chunk, c.meta); } catch (e) { err = e; } }
  };
  return { enc, muxer, getErr: () => err, addAudio };
}

/**
 * @param spec المواصفات
 * @param assets {video}
 * @param hooks {onProgress(frac, label), shouldStop()}
 * @returns {{blob:Blob, ext:string, frames:number}}
 */
export async function exportVideo(spec, assets, hooks = {}){
  const fps = spec.meta.fps || 30;
  const total = Math.max(1, Math.round(spec.meta.duration * fps));
  const onProgress = hooks.onProgress || (() => {});
  const bitrate = 9_000_000;
  /* التصدير بيمشي بمعدل تشغيل الفيديو نفسه، والمشفّر بيلحق، فمفيش داعي ننزّل المقاس:
     الريل بيطلع ١٠٨٠×١٩٢٠ كامل. الرقم اللي بيتقاس هو زمن التصدير الحقيقي. */
  const size = { w: W, h: H };
  const cfg = await pickCodec(fps, bitrate, size);
  const chosen = null;
  const { canvas, ctx } = makeCanvas(size);
  const drawAssets = { ...(assets || {}), scale: size.w / W,
    video: (assets && (assets.frameCanvas || assets.video)) || null };
  try { window.__encInfo = { w: size.w, h: size.h, codec: cfg && cfg.codec, hw: cfg && cfg.hardwareAcceleration, probeMs: chosen && chosen.msPerFrame, projectedSec: chosen && chosen.projected ? +(chosen.projected/1000).toFixed(1) : null, fps, budget: 20000 }; } catch (e) {}
  onProgress(0, `تصدير ${size.w}×${size.h}`);

  /* ── 1 · WebCodecs + فيديو المستخدم: تسجيل بالزمن الحقيقي ── */
  if (cfg && assets && assets.video) {
    const { enc, muxer, getErr, addAudio } = makeEncoder(cfg, fps, assets.audio);
    const step = 1e6 / fps;
    const v = assets.video;
    const off = Math.max(0, Number(spec.footage.start) || 0);
    try { v.pause(); } catch (e) {}

    /* بنشغّل الفيديو وناخد زمن كل إطار من ساعته هو.
       الصوت مقصوص من نفس الملف على [off, off+duration]، فالإطار اللي محتواه
       عند off+t بيتكتب بزمن t — يعني الصورة والصوت من نفس الساعة بالظبط،
       وأي تهنيج في التشغيل بيبان كوقفة صورة مش كانزياح صوت. */
    const dur = Math.max(0.2, Number(spec.meta.duration) || 0);
    const cuts = (Array.isArray(assets.cuts) && assets.cuts.length) ? assets.cuts : null;

    const seekTo = (t) => new Promise(res => {
      let done = false;
      const fin = () => { if (!done) { done = true; v.removeEventListener('seeked', fin); res(); } };
      v.addEventListener('seeked', fin);
      try { v.currentTime = t; } catch (e) { fin(); }
      setTimeout(fin, 500);
    });
    const nextFrame = () => new Promise(res => {
      let done = false;
      const fin = (m) => { if (!done) { done = true; res(m || null); } };
      if (typeof v.requestVideoFrameCallback === 'function') v.requestVideoFrameCallback((now, meta) => fin(meta));
      else requestAnimationFrame(() => fin(null));
      /* حرس قصير: لو المتصفح بيوقف نداءات الفريم (تاب في الخلفية أو هيدلس)،
         منستناش ثانيتين لكل فريم — بنكمّل بالساعة وبنرسم اللي موجود. */
      setTimeout(() => fin(null), 60);
    });

    let emitted = 0, lastT = -1;
    try {
      await seekTo(off);
      await v.play();
      let wi = 0, stalls = 0, pendingJump = null;
      while (true) {
        if (hooks.shouldStop && hooks.shouldStop()) throw new Error('اتوقف التصدير');
        if (getErr()) throw getErr();
        const meta = await nextFrame();
        const src = (meta && typeof meta.mediaTime === 'number') ? meta.mediaTime : (v.currentTime || 0);
        if (!meta && v.ended && !cuts) break;
        let t;
        if (cuts) {
          let w = cuts[wi];
          if (src >= w.srcEnd - 0.02) {
            wi++;
            if (wi >= cuts.length) break;
            w = cuts[wi];
            try { v.pause(); } catch (e) {}
            await seekTo(w.srcStart);
            await v.play();
            pendingJump = w.outStart;   // أول إطار بعد النطة بياخد زمن بداية الفترة بالظبط
            continue;
          }
          t = pendingJump != null ? pendingJump : (w.outStart + Math.max(0, src - w.srcStart));
          pendingJump = null;
        } else {
          t = src - off;
        }
        t = Math.min(dur - 0.001, Math.max(0, t));
        // أول إطار لازم يبقى بزمن صفر وإلا الماكسّر بيرفض الملف
        if (emitted === 0) t = 0;
        if (t > lastT + 0.001 || emitted === 0) {
          drawFrame(ctx, spec, t, assets);
          const frame = new VideoFrame(canvas, { timestamp: Math.round(t * 1e6), duration: Math.round(step) });
          enc.encode(frame, { keyFrame: emitted % (fps * 2) === 0 });
          frame.close();
          lastT = t; emitted++; stalls = 0;
          onProgress(Math.min(1, t / dur), `تسجيل ${t.toFixed(1)} من ${dur.toFixed(1)} ث`);
        } else if (++stalls > 400) {
          break;
        }
        while (enc.encodeQueueSize > 12) await new Promise(r => setTimeout(r, 4));
      }
      // إطار أخير عند نهاية الريل بالظبط
      if (lastT < dur - 0.02) {
        drawFrame(ctx, spec, dur - 0.001, drawAssets);
        const f2 = new VideoFrame(canvas, { timestamp: Math.round((dur - 0.001) * 1e6), duration: Math.round(step) });
        enc.encode(f2, { keyFrame: false }); f2.close(); emitted++;
      }
    } finally {
      try { v.pause(); } catch (e) {}
    }
    await enc.flush();
    try { enc.close(); } catch (e) {}
    addAudio();
    if (getErr()) throw getErr();
    muxer.finalize();
    onProgress(1, 'خلص');
    return { blob: new Blob([muxer.target.buffer], { type: 'video/mp4' }), ext: 'mp4', frames: emitted, audio: !!(assets && assets.audio) };
  }

  /* ── 2 · WebCodecs بدون فيديو: إطار-بإطار حتمي ── */
  if (cfg) {
    const paint = (assets && typeof assets.paintAt === 'function') ? assets.paintAt : null;
    const { enc, muxer, getErr, addAudio } = makeEncoder(cfg, fps, assets && assets.audio, size);
    const step = 1e6 / fps;
    for (let i = 0; i < total; i++) {
      if (hooks.shouldStop && hooks.shouldStop()) { try { enc.close(); } catch (e) {} throw new Error('اتوقف التصدير'); }
      if (getErr()) throw getErr();
      if (paint) { try { await paint(i / fps); } catch (e) {} }
      drawFrame(ctx, spec, i / fps, drawAssets);
      const frame = new VideoFrame(canvas, { timestamp: Math.round(i * step), duration: Math.round(step) });
      enc.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();
      if (i % 5 === 0) {
        onProgress(i / total, `إطار ${i + 1} من ${total}`);
        await new Promise(r => setTimeout(r, 0));
      }
      while (enc.encodeQueueSize > 12) await new Promise(r => setTimeout(r, 4));
    }
    await enc.flush();
    try { enc.close(); } catch (e) {}
    addAudio();
    if (getErr()) throw getErr();
    muxer.finalize();
    onProgress(1, 'خلص');
    return { blob: new Blob([muxer.target.buffer], { type: 'video/mp4' }), ext: 'mp4', frames: total, audio: !!(assets && assets.audio) };
  }

  /* ── 3 · احتياطي: MediaRecorder ── */
  if (typeof MediaRecorder === 'undefined') throw new Error('المتصفح ده مش بيدعم تصدير الفيديو');
  const stream = canvas.captureStream(fps);
  let audioCtx = null, audioSrc = null;
  if (assets && assets.audioPcm && assets.audioPcm.length) {
    try {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const abuf = audioCtx.createBuffer(1, assets.audioPcm.length, assets.audioSampleRate || 24000);
      abuf.copyToChannel(assets.audioPcm, 0);
      audioSrc = audioCtx.createBufferSource();
      audioSrc.buffer = abuf;
      const dest = audioCtx.createMediaStreamDestination();
      audioSrc.connect(dest);
      const track = dest.stream.getAudioTracks()[0];
      if (track) stream.addTrack(track);
    } catch (e) { audioCtx = null; }
  }
  const types = ['video/mp4;codecs=avc1.42E028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
  const mime = types.find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: bitrate } : { videoBitsPerSecond: bitrate });
  const chunks = [];
  rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
  const stopped = new Promise(r => { rec.onstop = r; });
  rec.start(200);
  if (audioCtx && audioSrc) { try { await audioCtx.resume(); audioSrc.start(); } catch (e) {} }

  const dur = spec.meta.duration;
  const t0 = performance.now();
  if (assets && assets.video) { try { await assets.video.play(); } catch (e) {} }
  await new Promise(resolve => {
    const tick = () => {
      const el = (performance.now() - t0) / 1000;
      if (el >= dur) return resolve();
      drawFrame(ctx, spec, Math.min(dur - 0.001, el), assets || {});
      onProgress(el / dur, 'تسجيل…');
      requestAnimationFrame(tick);
    };
    tick();
  });
  rec.stop();
  await stopped;
  if (audioCtx) { try { await audioCtx.close(); } catch (e) {} }
  if (assets && assets.video) { try { assets.video.pause(); } catch (e) {} }
  const outMime = rec.mimeType || mime || 'video/webm';
  onProgress(1, 'خلص');
  return { blob: new Blob(chunks, { type: outMime }), ext: outMime.includes('mp4') ? 'mp4' : 'webm', frames: Math.round(dur * fps) };
}

export function exportPNG(spec, t, assets){
  const { canvas, ctx } = makeCanvas();
  drawFrame(ctx, spec, t, assets || {});
  return new Promise(res => canvas.toBlob(b => res(b), 'image/png'));
}
