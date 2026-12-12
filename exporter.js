/* exporter.js — تصدير الريل في المتصفح.
   المسار الأساسي: WebCodecs (H.264) + mp4-muxer ← MP4 حقيقي.
   لو المتصفح ما بيدعمش WebCodecs: MediaRecorder (MP4 لو متاح، وإلا WebM).
   مسارين للإطارات: بدون فيديو = إطار-بإطار حتمي؛ مع فيديو المستخدم = تسجيل بالزمن الحقيقي. */

import { Muxer, ArrayBufferTarget } from './mp4-muxer.mjs';
import { drawFrame, W, H } from './render.js';

const CODECS = [
  'avc1.640028', // High 4.0
  'avc1.4D4028', // Main 4.0
  'avc1.42E028', // Baseline 4.0
  'avc1.640032', // High 5.0
];

export function supportsWebCodecs(){
  return typeof window.VideoEncoder === 'function' && typeof window.VideoFrame === 'function';
}

async function pickCodec(fps, bitrate){
  if (!supportsWebCodecs()) return null;
  for (const codec of CODECS) {
    try {
      const cfg = { codec, width: W, height: H, bitrate, framerate: fps, avc: { format: 'avc' } };
      const r = await VideoEncoder.isConfigSupported(cfg);
      if (r && r.supported) return cfg;
    } catch (e) { /* جرّب اللي بعده */ }
  }
  return null;
}

function makeCanvas(){
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  return { canvas: c, ctx: c.getContext('2d', { alpha: false }) };
}

function makeEncoder(cfg, fps, audio){
  const opts = {
    target: new ArrayBufferTarget(),
    video: { codec: 'avc', width: W, height: H, frameRate: fps },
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
  const { canvas, ctx } = makeCanvas();
  const cfg = await pickCodec(fps, bitrate);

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
    try { v.currentTime = off; } catch (e) {}
    await new Promise(r => setTimeout(r, 140));
    let emitted = 0, lastT = -1;
    try {
      await v.play();
      let frameMeta = null, lastTick = performance.now(), finished = false;
      // حرس: لو الفيديو وقف أو خلص من غير ما يبعت إطار، منعلّقش التصدير
      const guard = setInterval(() => {
        if (finished) { clearInterval(guard); return; }
        if (performance.now() - lastTick > 400) { lastTick = performance.now(); try { tick(); } catch (e) {} }
      }, 250);
      await new Promise((resolve, reject) => {
        const done = (fn) => (arg) => { finished = true; clearInterval(guard); fn(arg); };
        resolve = done(resolve); reject = done(reject);
        const tick = () => {
          lastTick = performance.now();
          if (hooks.shouldStop && hooks.shouldStop()) return reject(new Error('اتوقف التصدير'));
          if (getErr()) return reject(getErr());
          // mediaTime هو زمن الإطار المعروض فعلاً (أدق من currentTime اللي بيسبقه بإطار)
          const raw = (frameMeta && typeof frameMeta.mediaTime === 'number') ? frameMeta.mediaTime : (v.currentTime || 0);
          const t = Math.min(dur - 0.001, Math.max(0, raw - off));
          if (t > lastT + 0.001 || emitted === 0) {
            drawFrame(ctx, spec, t, assets);
            const frame = new VideoFrame(canvas, { timestamp: Math.round(t * 1e6), duration: Math.round(step) });
            enc.encode(frame, { keyFrame: emitted % (fps * 2) === 0 });
            frame.close();
            lastT = t; emitted++;
            onProgress(Math.min(1, t / dur), `تسجيل ${t.toFixed(1)} من ${dur.toFixed(1)} ث`);
          }
          if (t >= dur - 0.02 || v.ended) {
            // إطار أخير عند نهاية الريل بالظبط
            if (lastT < dur - 0.02) {
              drawFrame(ctx, spec, dur - 0.001, assets);
              const f2 = new VideoFrame(canvas, { timestamp: Math.round((dur - 0.001) * 1e6), duration: Math.round(step) });
              enc.encode(f2, { keyFrame: false }); f2.close(); emitted++;
            }
            return resolve();
          }
          if (typeof v.requestVideoFrameCallback === 'function') {
            v.requestVideoFrameCallback((now, meta) => { frameMeta = meta; tick(); });
          } else {
            requestAnimationFrame(tick);
          }
        };
        tick();
      });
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
    const { enc, muxer, getErr, addAudio } = makeEncoder(cfg, fps, assets && assets.audio);
    const step = 1e6 / fps;
    for (let i = 0; i < total; i++) {
      if (hooks.shouldStop && hooks.shouldStop()) { try { enc.close(); } catch (e) {} throw new Error('اتوقف التصدير'); }
      if (getErr()) throw getErr();
      drawFrame(ctx, spec, i / fps, assets || {});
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
