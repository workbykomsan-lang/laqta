/* app.js — واجهة لقطة: سكريبت ← شات ← مواصفات ← ريل. */

import { parseScript, applyCommand, normalize, summarize, segment, words, VERSION, specFromSegments, specFromSpeech, applyMotionBrief } from './spec.js?v=202612132045';
import { drawFrame, ensureFonts, W, H } from './render.js?v=202612132045';
import { exportVideo, exportPNG, supportsWebCodecs } from './exporter.js?v=202612132045';
import { analyzeWithModel, validateSpec, deviceId, synthVoice, transcribeAudio } from './llm.js?v=202612132045';
import { audioFromFile, wavBase64, MAX_SECONDS, CHUNK_SECONDS, captureFromVideoElement, reencodeClip, decodeClipAudio } from './transcribe.js?v=202612132045';
import { probeAudio, describeAudio } from './probe.js?v=202612132045';
import { analyzeSilences, cutPcm, remapTime } from './silence.js?v=202612132045';
import { denoise, noiseFloorDb, speechDb } from './denoise.js?v=202612132045';
import { THEME_ORDER, THEMES, themeById, themeToSpec } from './themes.js?v=202612132045';
import { probeDevice, probeLine } from './hevc.js?v=202612132045';
import { demuxMp4 } from './mp4demux.js?v=202612132045';
import { pickMeaningVisual, pickVisual } from './visuals.js?v=202612132045';
import { VideoFrames } from './videodecode.js?v=202612132045';
import { pcmToFloat, splitBySilence, retimeToVoice, buildTrack, encodeTrack, toWav } from './voice.js?v=202612132045';

const $ = id => document.getElementById(id);
/* المعاينة بتترسم بدقة ٦٠٦×١٠٧٨ (نص الإحداثيات) والتصدير بيفضل ١٠٨٠×١٩٢٠ */
const PREVIEW_W = 606, PREVIEW_H = 1078;
(function initPreviewCanvas(){
  const c = document.getElementById('stage');
  if (!c) return;
  c.width = PREVIEW_W; c.height = PREVIEW_H;
})();
const previewScale = () => {
  const c = document.getElementById('stage');
  return c && c.width ? c.width / 1080 : 1;
};

/* مقاس المعاينة بيتحدد بالقياس على الجهاز نفسه: بنقيس زمن فريم واحد
   على كل مقاس ونختار أكبر مقاس يفضل تحت ١٦ مللي (٦٠ فريم) — والموبايل
   البطيء بينزل لوحده لمقاس أصغر بدل ما يتهز. */
const PREVIEW_SIZES = [720, 606, 540, 480, 414];
function measurePreviewAt(px){
  try {
    const c = document.createElement('canvas');
    c.width = px; c.height = Math.round(px * 16 / 9);
    const cx = c.getContext('2d', { alpha: false });
    const scale = px / 1080;
    const dur = Math.max(0.5, state.spec.meta.duration || 1);
    let ms = 0;
    for (let i = 0; i < 8; i++) {
      const t = (i / 8) * (dur - 0.05);
      const t0 = performance.now();
      drawFrame(cx, state.spec, t, { video: state.video, scale });
      ms += performance.now() - t0;
    }
    return ms / 8;
  } catch (e) { return 999; }
}
function choosePreviewSize(){
  if (!state.spec || !state.video) return;
  const stageEl = document.getElementById('stage');
  if (!stageEl) return;
  const budget = 16;
  let picked = PREVIEW_SIZES[PREVIEW_SIZES.length - 1], pickedMs = null;
  for (const px of PREVIEW_SIZES) {
    const ms = measurePreviewAt(px);
    if (pickedMs == null) pickedMs = ms;
    if (ms <= budget) { picked = px; pickedMs = ms; break; }
    picked = px; pickedMs = ms;
  }
  /* على مسار فك الفيديو بنفسنا، الرسم رخيص والفك هو التكلفة — فالمعاينة
     بتشتغل بمقاس أصغر (٥٤٠) عشان الحاجة الأغلى (رفع الإطار للكانفس) تبقى أرخص. */
  if (state.paintAt && picked > 540) picked = 540;
  state.previewW = picked;
  state.previewMs = Math.round(pickedMs * 10) / 10;
  stageEl.width = picked;
  stageEl.height = Math.round(picked * 16 / 9);
  try { console.log('[laqta preview]', JSON.stringify({ w: picked, msPerFrame: state.previewMs })); } catch (e) {}
}

/* ── شريط تقدّم جوه إطار المعاينة: شكل واحد لكل العمليات الطويلة ──
   النسبة دايمًا من الشغل الحقيقي (بايتات مقروءة، أجزاء اتسمعت، إطارات اتعملت)،
   ولو الخطوة مفيهاش قياس بنعرض شريط ماشي بدل رقم مخترع. */
const AR_D = '٠١٢٣٤٥٦٧٨٩';
const arNum = n => String(n).replace(/[0-9]/g, d => AR_D[+d]);
const SL = {
  el: null, stepEl: null, barEl: null, pctEl: null, hideT: 0,
  init(){ this.el = $('stage-load'); this.stepEl = $('stage-load-step'); this.barEl = $('stage-load-bar'); this.pctEl = $('stage-load-pct'); },
  start(text){
    this.init();
    if (!this.el) return;
    clearTimeout(this.hideT);
    this.el.hidden = false;
    this.el.classList.remove('is-done');
    this.el.style.opacity = '';
    this.el.style.transform = '';
    this.set(null, text || 'شغّال…');
  },
  set(p, text){
    if (!this.el) this.init();
    if (!this.el) return;
    if (text != null && this.stepEl) this.stepEl.textContent = text;
    if (p == null || !isFinite(p)) {
      this.el.classList.add('is-indet');
      if (this.pctEl) this.pctEl.textContent = '';
      return;
    }
    this.el.classList.remove('is-indet');
    const v = Math.max(0, Math.min(1, p));
    if (this.barEl) this.barEl.style.width = (v * 100).toFixed(1) + '%';
    if (this.pctEl) this.pctEl.textContent = arNum(Math.round(v * 100)) + '٪';
  },
  /* بنقفل الشريط بعد ما الإطار الجديد يكون اترسم فعلاً، عشان مفيش قفزة ولا وميض */
  async end(){
    this.init();
    if (!this.el || this.el.hidden) return;
    if (this.el.classList.contains('is-err')) return;   // رسالة الخطأ بتفضل باينة جوه الإطار
    this.set(1);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    this.el.classList.add('is-done');
    this.hideT = setTimeout(() => { this.el.hidden = true; this.el.classList.remove('is-done'); this.el.classList.remove('is-indet'); if (this.barEl) this.barEl.style.width = '0'; if (this.pctEl) this.pctEl.textContent = ''; }, 300);
  },
};
const state = {
  spec: null,
  mood: 'bold',
  pace: 2.6,
  video: null,
  t: 0,
  playing: false,
  busy: false,
  asked: { mood: false, foot: false },
  voice: null,          // Float32Array الكلام كامل
  voiceSegs: null,      // كل مشهد وجملته
  voiceStale: false,
  autoExported: false,
  footageBroken: false,
  voiceBusy: false,
  specBase: null,       // المواصفات قبل ما نمدّدها على الكلام
};

/* ───────── تنقّل ───────── */
const panels = { video: 'panel-video', script: 'panel-script', chat: 'panel-chat', spec: 'panel-spec', render: 'panel-render' };

/* قسمين: تعديل فيديو (الافتراضي) وموشن جرافيك */
state.section = 'video';
function setSection(name){
  state.section = name;
  document.querySelectorAll('.secbtn').forEach(b => b.classList.toggle('is-on', b.dataset.section === name));
  const steps = document.getElementById('steps');
  if (steps) steps.style.display = name === 'video' ? 'none' : '';
  go(name === 'video' ? 'video' : 'script');
}
document.querySelectorAll('.secbtn').forEach(b => b.addEventListener('click', () => setSection(b.dataset.section)));
function go(step){
  Object.entries(panels).forEach(([k, id]) => $(id).classList.toggle('is-on', k === step));
  const shown = step === 'spec' ? 'chat' : step;
  document.querySelectorAll('.step').forEach(b => {
    b.classList.toggle('is-on', b.dataset.step === shown);
    b.classList.toggle('is-done', b.dataset.step !== shown);
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (step === 'render') {
    // عند الثانية صفر مفيش حاجة مرسومة (المشهد بيدخل بحركة)، فنبدأ من أول لحظة فيها صورة
    if (state.t < 0.35) state.t = 0.35;
    ensureFonts().then(() => { renderTemplates(); seekPreviewTo(state.t); drawAt(state.t); });
  }
}
document.querySelectorAll('.step').forEach(b => b.addEventListener('click', () => {
  if (!state.spec && b.dataset.step !== 'script') { $('script-msg').textContent = 'اكتب كلامك الأول، وبعدها تقدر تعدّل وتنزّل.'; $('script').focus(); return; }
  go(b.dataset.step);
}));

/* ───────── سكريبت ───────── */
function estDur(){
  const n = words($('script').value).length;
  $('script-words').textContent = n;
  $('script-dur').textContent = Math.max(0, Math.round(n / state.pace * 10) / 10);
}
$('script').addEventListener('input', () => {
  estDur(); saveLast();
  // الرسالة الحمرا تختفي أول ما الكلام يبقى كفاية
  const m = $('script-msg');
  if (m && words($('script').value).length >= 3) m.textContent = '';
});
document.querySelectorAll('#mood-chips .chip').forEach(c => c.addEventListener('click', () => {
  document.querySelectorAll('#mood-chips .chip').forEach(x => { x.classList.remove('is-on'); x.setAttribute('aria-pressed', 'false'); });
  c.classList.add('is-on');
  c.setAttribute('aria-pressed', 'true');
  state.mood = c.dataset.mood;
}));

$('demo').addEventListener('click', () => {
  $('script').value =
`محتاج موقع يبقى جاهز في دقايق؟
من غير مبرمج ومن غير كود.
اختار قالب، اكتب اسمك، واضغط نشر.
لينك خاص بيك على طول.
ببلاش أول 15 يوم.`;
  estDur();
});

$('to-chat').addEventListener('click', async () => {
  const text = $('script').value.trim();
  if (words(text).length < 3) {
    $('script-msg').textContent = 'اكتب سطرين على الأقل عشان أقدر أعملك ريل.';
    $('script').focus();
    return;
  }
  $('script-msg').textContent = '';
  go('chat');
  await analyze(text);
});

/* قسم الفيديو: رفع المقطع وعدّله ونزّله */
const vidIn2 = $('vid-in2');
if (vidIn2) vidIn2.addEventListener('change', async e => {
  e.preventDefault();
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  const mb = f.size / 1048576;
  const msg = $('vid2-msg'), fileLine = $('vid2-file'), prog = $('vid2-prog'), bar = $('vid2-bar');
  if (fileLine) fileLine.textContent = 'الفيديو: ' + (f.name || 'مقطع') + ' — ' + mb.toFixed(1) + ' ميجا';
  if (msg) { msg.className = 'msg'; msg.textContent = 'بجهّز الفيديو…'; }
  if (prog) prog.hidden = false;
  try { vidIn2.value = ''; } catch (e2) {}
  if (mb > 220) { if (msg) { msg.className = 'msg err'; msg.textContent = 'الفيديو كبير (' + Math.round(mb) + ' ميجا). جرّب مقطع أقصر.'; } return; }
  /* الشريط جوه إطار المعاينة: قراية الملف ← فتح الفيديو ← فك الصوت ← سمع الكلام ← القص */
  SL.start('بنقرا الفيديو من الموبايل…');
  if (SL.el) SL.el.classList.remove('is-err');
  // نحطه كأساس للريل (من غير مواصفات مؤقتة — المواصفات بتيجي من كلامه)
  state.transcribing = true;
  state.clipFile = f;
  go('render');
  const box = $('foot-box'); if (box) box.open = true;
  try {
    SL.set(0.12, 'بنفتح الفيديو…');
    let loaded = await loadFootage(f, URL.createObjectURL(f), 0);
    /* المتصفح مش قادر يفتح الفيديو؟ لو الجهاز عنده فك الفيديو ده، بنفكه إحنا
       عبر WebCodecs وبنغذّي نفس مسار الرسم بكادر (canvas) — التصدير ما بيتغيرش. */
    const forceDecoder = /[?&]frame=1/.test(location.search);
    if (forceDecoder || !loaded || !loaded.ok) {
      const probe = await probeDevice(f);
      state.devProbe = probe;
      try { console.log('[laqta probe]', JSON.stringify(probe)); } catch (e) {}
      if (probe.webcodecs) {
        SL.set(0.2, 'بنفك الفيديو على الجهاز…');
        const buf = new Uint8Array(await f.arrayBuffer());
        const info = demuxMp4(buf);
        const src = new VideoFrames(buf, info);
        await src.open();
        const cv = document.createElement('canvas');
        cv.width = info.width || 1080; cv.height = info.height || 1920;
        const ccx = cv.getContext('2d', { alpha: false });
        state.frameSrc = src;
        state.video = cv;
        state.paintAt = async (t) => {
          const fr = await src.frameFor(t);
          if (fr) ccx.drawImage(fr, 0, 0, cv.width, cv.height);
          state.decodeAt = t;
          state.decodeDur = info.duration || 0;
          if (SL.el && !SL.el.hidden) SL.set(null, 'بنفك الفيديو… ' + t.toFixed(1) + ' من ' + (info.duration || 0).toFixed(1) + ' ث');
        };
        await state.paintAt(Math.min(0.2, (info.duration || 1) / 2));
        loaded = { ok: true, duration: info.duration, decoded: true };
        state.footageBroken = false;
        /* الملف بيتقرا فعلاً على الجهاز: نشيل أي تحذير قديم اتكتب قبل ما نفك */
        if ($('footage-info')) $('footage-info').textContent = 'الفيديو اتقري على جهازك (' + (info.width || '') + '×' + (info.height || '') + '، ' + (info.duration || 0).toFixed(1) + ' ث).';
        if ($('export-msg')) { $('export-msg').className = 'msg'; $('export-msg').textContent = ''; }
      }
    }
    /* الصوت بيتفك قبل أي حاجة تانية: القص والكابشن الاتنين بيعتمدوا عليه،
       ولما كان بيفك في الخلفية كان الريل بيتبني قبل ما الصوت يجهز — ده سبب «القص العشوائي». */
    const dec = await decodeClipAudio(f, p => SL.set(0.13 + 0.12 * p, 'بنفك صوت الفيديو…')).catch(() => null);
    if (dec && dec.buf) state.clipAudio = dec;
    SL.set(0.26, 'بسمع كلامك…');
    drawClipStill();
    // نعرض الإطار اللي عند بداية المعاينة، مش أول إطار في الملف
    if (loaded && loaded.ok) { state.t = Math.max(state.t, 0.35); seekPreviewTo(state.t); }
    // الملف بيتفتح بس المتصفح مش قادر يرسم فريم (HEVC مثلًا): نفس المسار الصريح
    if (loaded && loaded.ok && state.footageBroken) {
      const cc = await detectClipCodec(f);
      const err = new Error((cc ? ('الفيديو ده ' + cc) : 'الفيديو ده') + '، والمتصفح ده مش قادر يعرض صورته.');
      err.clipCodec = cc;
      throw err;
    }
    if (!loaded || !loaded.ok) {
      const cc = await detectClipCodec(f);
      const why = cc ? ('الفيديو ده ' + cc + '، والمتصفح ده مش قادر يقراه.') : 'المتصفح ده مش قادر يقرا الفيديو ده.';
      const err = new Error(why);
      err.clipCodec = cc;
      throw err;
    }
    if (msg) { msg.className = 'msg'; msg.textContent = 'بسمع كلامك عشان أعمل المشاهد من اللي بتقوله…'; }
    SL.set(0.27, 'بسمع كلامك…');
    const cached = getCachedTranscript(f);
    let tr;
    if (cached) {
      tr = { text: cached.text, segments: cached.segments };
      SL.set(0.85, 'بسمع كلامك…');
      if (msg) msg.textContent = 'بسمع كلامك… (نفس الملف اتسمع قبل كده، بنستخدم نفس النص)';
    } else {
      tr = await transcribeClip(f, t => {
        if (msg) msg.textContent = t; SL.set(null, t); drawClipStill();
        if (/بحاول تاني/.test(t)) { try { SL.el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e6) {} }
      },
        p => { if (bar) bar.style.width = Math.round(p * 100) + '%'; SL.set(0.27 + 0.58 * p, 'بسمع كلامك…'); });
      putCachedTranscript(f, tr);
    }
    state.transcript = tr.text || tr.segments.map(x => x.text).join(' ');
    state.speechSegs = (tr.segments || []).map(x => ({ t0: +x.t0.toFixed(3), t1: +x.t1.toFixed(3), text: x.text }));
    /* الترتيب: بنقص السكتات الأول على الصوت والزمن، وبعدين بنبني الكابشن
       من الكلام على الزمن المقصوص نفسه، فاللي مكتوب يطابق اللي في الريل. */
    SL.set(0.87, 'بنقص السكتات…');
    const clipDur = loaded.duration > 0.5 ? Math.min(90, loaded.duration) : 0;
    const sr0 = state.clipAudio && state.clipAudio.buf ? state.clipAudio.buf.sampleRate : 0;
    // نضبط حدود الكلام من الصوت نفسه قبل ما نبني الكابشن
    if (sr0 && state.clipAudio && state.clipAudio.buf) {
      const ch0 = state.clipAudio.buf.numberOfChannels;
      const mono0 = new Float32Array(state.clipAudio.buf.length);
      for (let c = 0; c < ch0; c++) { const d = state.clipAudio.buf.getChannelData(c); for (let i = 0; i < mono0.length; i++) mono0[i] += d[i] / ch0; }
      state.speechSegs = refineSegsWithVad(state.speechSegs, mono0, sr0);
    }
    let segsForSpec = state.speechSegs;
    state.cutInfo = null;
    if (clipDur && sr0) {
      const c = buildCut(state.clipAudio.buf, sr0, state.speechSegs, clipDur, silenceOpts());
      if (c) {
        state.cutInfo = c;
        state.clipCut = { pcm: c.pcm, sr: sr0, kept: c.kept, saved: c.saved };
        segsForSpec = mapSegsToCut(state.speechSegs, c.kept);
      }
    }
    state.spec = specFromSpeech(segsForSpec.length ? segsForSpec : tr.segments, { mood: state.mood, maxWords: 7, minScene: 0.6 });
    // المقطع هو أساس الريل: نخلّي المواصفات تعرف إن الفيديو مرفوع (وإلا الصوت يضيع)
    state.spec.footage.src = 'upload';
    lockVoiceForUpload(true);
    state.voice = null; state.voiceSegs = null; state.voiceStale = false; state.specBase = null;
    renderSpec();
    // نرجّع طول الريل لطول المقطع (أو الطول بعد قص السكتات)
    if (loaded.duration > 0.5) {
      const dur = state.cutInfo ? state.cutInfo.out : Math.min(90, Math.max(1, loaded.duration));
      state.spec.meta.duration = +dur.toFixed(3);
      if (state.cutInfo) state.spec.footage.cuts = state.cutInfo.kept;
      // الزمن جاي من الكلام نفسه؛ بس بنلزّقه على أول كلمة مسموعة فعلاً
      snapScenesToAudio(state.spec, state.clipCut ? state.clipCut.pcm : null, sr0 || 48000);
      // آخر مشهد يوصل لآخر الريل
      const lastSc = state.spec.scenes[state.spec.scenes.length - 1];
      if (lastSc) lastSc.t1 = +dur.toFixed(3);
      renderSpec();
    }
    saveLast();
    try { choosePreviewSize(); } catch (e) {}
    SL.set(0.97, 'بنجهّز المعاينة…');
    drawAt(Math.min(0.4, (state.spec.meta.duration || 1) / 2));
    renderTemplates();
    await SL.end();
    if (msg) { msg.className = 'msg'; msg.textContent = 'جاهز: ' + state.spec.scenes.length + ' مشهد من كلامك.'; }
    state.transcribing = false;
  } catch (err) {
    state.transcribing = false;
    const why = err && err.message ? err.message : 'مش قادر أقرا الفيديو ده.';
    if (msg) {
      msg.className = 'msg err';
      msg.textContent = why + (err && err.clipCodec ? ' مش مطلوب منك تحوّله بنفسك — بنجهّز تحويل تلقائي للملفات دي على السيرفر.' : '');
      /* المقطع محفوظ: زرار واحد يكمّل من نفس الملف بدل ما يكتب كلامه بإيده */
      if (/مزحومة|حاول تاني/.test(why)) {
        const again = document.createElement('button');
        again.type = 'button'; again.className = 'btn'; again.style.marginTop = '12px';
        /* الزرار لازم يبان جوه البانر الأحمر: أصفر على أخضر غامق */
        again.style.background = '#FEC700'; again.style.color = '#02462E';
        again.style.fontWeight = '800'; again.style.border = '0'; again.style.width = '100%';
        again.textContent = 'حاول تاني';
        again.onclick = () => {
          try { const dt = new DataTransfer(); dt.items.add(f); vidIn2.files = dt.files; vidIn2.dispatchEvent(new Event('change')); } catch (e3) {}
        };
        /* جوه إطار المعاينة، مش تحت الصفحة — العميل لازم يشوفه من غير ما ينزل */
        try {
          SL.init();
          if (SL.el) {
            SL.el.hidden = false; SL.el.classList.remove('is-done'); SL.el.classList.add('is-err');
            SL.set(null, why);
            if (!SL.el.querySelector('button')) SL.el.appendChild(again);
            /* الرسالة والزرار لازم يبقوا في الشاشة، مش تحت الطية */
            try { SL.el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e5) {}
          } else msg.appendChild(again);
        } catch (e4) { msg.appendChild(again); }
      }
    }
    // إطار واضح بدل الشاشة السودة
    if ($('t-all')) $('t-all').textContent = '—';
    if ($('t-now')) $('t-now').textContent = '—';
    const box = $('foot-box'); if (box) box.open = true;
    if ($('footage-info')) $('footage-info').textContent = 'الفيديو مش مقروء في المتصفح: ' + (err && err.clipCodec ? err.clipCodec : 'صيغة غير مدعومة') + '.';
    /* بنسأل الجهاز نفسه: عنده فك HEVC بالهاردوير ولا لأ؟ الإجابة دي بتحدد الطريق */
    try {
      const probe = await probeDevice(f);
      state.devProbe = probe;
      try { console.log('[laqta probe]', JSON.stringify(probe)); } catch (e) {}
      if ($('footage-info')) $('footage-info').textContent = probeLine(probe) + (probe.codec ? ' — ' + probe.codec : '');
      if (msg) msg.textContent = why + ' ' + probeLine(probe);
    } catch (e) {}
    state.footageBroken = true;
    // الرسالة جوه إطار المعاينة نفسه — مش تحت الصفحة
    try {
      SL.init();
      if (SL.el) { SL.el.hidden = false; SL.el.classList.remove('is-done'); SL.el.classList.add('is-err'); SL.set(null, why); }
    } catch (e) {}
    if (state.spec) drawAt(0.4);
  } finally {
    if (prog) prog.hidden = true;
    if (bar) bar.style.width = '0';
    await SL.end();
  }
});


/* بنشوف صيغة الفيديو من رأس الملف نفسه — عشان نقول للعميل الحقيقة مش تخمين */
async function detectClipCodec(file){
  try {
    const head = new Uint8Array(await file.slice(0, 262144).arrayBuffer());
    const txt = Array.from(head, b => String.fromCharCode(b)).join('');
    const mov = txt.includes('ftypqt');
    if (txt.includes('hvc1') || txt.includes('hev1')) return 'بصيغة HEVC (الآيفون)' + (mov ? ' جوه ملف .mov' : '');
    if (txt.includes('avc1')) return 'بصيغة H.264' + (mov ? ' جوه ملف .mov' : '');
    if (txt.includes('av01')) return 'بصيغة AV1';
    if (mov) return 'جوه ملف .mov';
    return '';
  } catch (e) { return ''; }
}

/* بنقرا رأس الملف نفسه عشان نقول للعميل صيغة الصوت بالظبط لما نفشل */
async function audioProbeLine(file){
  try {
    const ab = await file.arrayBuffer();
    const info = probeAudio(ab);
    return { info, line: describeAudio(info) };
  } catch (e) { return { info: null, line: '' }; }
}

/* تفريغ صوت الفيديو (بنفس التقسيم لأجزاء) — مستخدم في القسمين */
async function transcribeClip(file, sayRaw, onBar){
  // عدّاد بيعدّ الثواني: السطر لازم يتحرّك كل ثانية عشان مايبانش واقف
  const t0 = Date.now();
  let base = 'بجهّز الصوت…';
  const paint = () => {
    const sec = Math.max(0, Math.round((Date.now() - t0) / 1000));
    sayRaw(base + ' — ' + sec + ' ثانية');
  };
  const say = m => { base = m; paint(); };
  const tick = setInterval(paint, 1000);
  paint();
  try {
  const pcm = await audioFromFile(file,
    (p, kind, secs) => {
      if (kind === 'load') { say('بيحمّل الفيديو… (' + secs + ' ثانية)'); return; }
      if (onBar) onBar(p);
      if (kind === 'listen' && secs) say('بسمع الفيديو (حوالي ' + Math.round(secs) + ' ثانية)… سيب الصفحة مفتوحة.');
    },
    (what, secs) => {
      if (what === 'load') say('بيحمّل الفيديو…');
      if (what === 'listen') say('بسمع الفيديو (حوالي ' + Math.round(secs) + ' ثانية)… سيب الصفحة مفتوحة.');
    });
  if (!pcm || !pcm.length) throw new Error('مفيش صوت في الفيديو ده. صوّر مقطع فيه كلام.');

  const sr = 16000;
  const totalSecs = pcm.length / sr;
  const chunkSamples = CHUNK_SECONDS * sr;
  const overlapSamples = Math.round(0.35 * sr);
  const parts = [];
  for (let off = 0; off < pcm.length; off += chunkSamples) {
    parts.push({ start: off / sr, pcm: pcm.subarray(off, Math.min(pcm.length, off + chunkSamples + overlapSamples)) });
  }
  const allSegs = [];
  for (let i = 0; i < parts.length; i++) {
    say('بفك كلام الفيديو… جزء ' + (i + 1) + ' من ' + parts.length);
    if (onBar) onBar(i / parts.length);
    const res = await transcribeAudio(wavBase64(parts[i].pcm, sr), { duration: parts[i].pcm.length / sr,
      onRetry: (a, n, w) => say('الخدمة مزحومة، بحاول تاني (' + a + ' من ' + n + ') بعد ' + w + ' ث… المقطع محفوظ ومش محتاج تعيد حاجة.') });
    (res.segments || []).forEach(sg => {
      const t0 = sg.t0 + parts[i].start;
      if (i > 0 && t0 < parts[i].start + 0.2) return;
      allSegs.push({ t0, t1: sg.t1 + parts[i].start, text: sg.text });
    });
    if (onBar) onBar((i + 1) / parts.length);
  }
  const text = allSegs.map(x => x.text).filter(Boolean).join(' ');
  if (!text) throw new Error('مسمعتش كلام واضح في الفيديو. اتكلم أقرب للموبايل وجرّب تاني.');
  return { segments: allSegs, text, seconds: totalSecs };
  } finally {
    clearInterval(tick);
  }
}

/* ───────── تثبيت النص ─────────
   نفس الملف لازم يطلع نفس الكلام في كل مرة. بنخزّن النص مرتبط ببصمة الملف
   (الاسم + الحجم + وقت التعديل) وبندرأ منه، فإعادة الرفع أو إعادة الرندر مش
   بتغيّر الكابشن. وبنطلب من الخدمة temperature 0 كمان. */
const TR_CACHE_KEY = 'laqta.transcript.v1';
function clipFingerprint(f){
  return [f.name || 'clip', f.size || 0, f.lastModified || 0].join('|');
}
function readTrCache(){
  try { return JSON.parse(localStorage.getItem(TR_CACHE_KEY) || '{}'); } catch (e) { return {}; }
}
function getCachedTranscript(f){
  try { const c = readTrCache()[clipFingerprint(f)]; return c && c.segments && c.segments.length ? c : null; } catch (e) { return null; }
}
function putCachedTranscript(f, tr){
  try {
    const all = readTrCache();
    all[clipFingerprint(f)] = { text: tr.text, segments: tr.segments, at: Date.now() };
    const keys = Object.keys(all);
    if (keys.length > 24) { keys.sort((a, b) => (all[a].at || 0) - (all[b].at || 0)); keys.slice(0, keys.length - 24).forEach(k => delete all[k]); }
    localStorage.setItem(TR_CACHE_KEY, JSON.stringify(all));
  } catch (e) {}
}

/* ───────── كشف الكلام من الصوت نفسه ─────────
   بنحسب طاقة الصوت في نوافذ ٢٠ مللي، وبنعرف بداية ونهاية كل كلام.
   ده اللي بيضبط حدود الكابشن وحدود القص، بدل ما نصدّق توقيتات الموديل. */
function speechOnsets(pcm, sr){
  const win = Math.max(1, Math.round(sr * 0.02));
  const n = Math.floor(pcm.length / win);
  const env = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = 0; j < win; j++) { const v = pcm[i * win + j] || 0; sum += v * v; }
    env[i] = Math.sqrt(sum / win);
  }
  const sorted = Array.from(env).sort((a, b) => a - b);
  const floor = sorted[Math.floor(n * 0.15)] || 0.0005;
  const loud = sorted[Math.floor(n * 0.95)] || 0.02;
  const thr = Math.max(floor * 2.2, loud * 0.07);
  const blocks = [];
  let start = -1, gap = 0;
  for (let i = 0; i < n; i++) {
    if (env[i] > thr) {
      if (start < 0) start = i;
      gap = 0;
    } else if (start >= 0) {
      gap++;
      if (gap >= 8) { blocks.push([start * win / sr, (i - gap + 1) * win / sr]); start = -1; gap = 0; }
    }
  }
  if (start >= 0) blocks.push([start * win / sr, n * win / sr]);
  return blocks;
}
/* بنلزّق حدود كل مقطع على أقرب بداية/نهاية كلام حقيقية جوه ±٠٫٦ ثانية */
function refineSegsWithVad(segs, pcm, sr){
  if (!pcm || !pcm.length || !segs || !segs.length) return segs;
  const blocks = speechOnsets(pcm, sr);
  if (!blocks.length) return segs;
  const snap = (t, edge) => {
    let best = t, bestD = 0.6;
    for (const b of blocks) {
      const cand = edge === 'start' ? b[0] : b[1];
      const d = Math.abs(cand - t);
      if (d < bestD) { bestD = d; best = cand; }
    }
    return best;
  };
  return segs.map(sg => ({ ...sg, t0: +snap(sg.t0, 'start').toFixed(3), t1: +snap(sg.t1, 'end').toFixed(3) }))
    .map(sg => (sg.t1 > sg.t0 ? sg : null)).filter(Boolean);
}

/* فيديو → كلام → ريل. كل خطوة بتقول اللي بيحصل، وأي فشل بيطلع برسالة عربية واضحة. */
const LS_LAST = 'laqta.last.v1';

function saveLast(){
  try {
    localStorage.setItem(LS_LAST, JSON.stringify({ script: $('script').value, spec: state.spec || null, themeId: state.themeId || 'laqta', at: Date.now() }));
  } catch (e) {}
}

function vidSay(t, cls){
  const m = $('vid-msg');
  if (!m) return;
  m.className = 'msg' + (cls ? ' ' + cls : '');
  m.textContent = t;
}

const vidIn = $('vid-in');
if (vidIn) vidIn.addEventListener('change', async e => {
  e.preventDefault();
  const f = e.target.files && e.target.files[0];
  if (!f) { vidSay('مفيش فيديو اتاختار. جرّب تاني.', 'err'); return; }

  const mb = f.size / 1048576;
  const fileLine = $('vid-file');
  if (fileLine) fileLine.textContent = 'الفيديو: ' + (f.name || 'مقطع') + ' — ' + mb.toFixed(1) + ' ميجا';
  vidSay('بجهّز الفيديو…');
  try { vidIn.value = ''; } catch (e2) {}

  if (mb > 220) {
    vidSay('الفيديو كبير (' + Math.round(mb) + ' ميجا). صوّر مقطع أقصر من دقيقتين وجرّب تاني.', 'err');
    return;
  }

  state.clipFile = f;
  const msg = $('vid-msg'), prog = $('vid-prog'), bar = $('vid-bar');
  if (prog) { prog.hidden = false; if (bar) bar.style.width = '0'; }

  // لو الخطوة علّقت، منسيبش الشاشة ساكتة
  let stage = 'الفيديو';
  let watch = setTimeout(() => {
    vidSay('الملف واخد وقت أطول من المتوقع. لو الفيديو كبير أو صيغته غريبة، جرّب مقطع أقصر أو MP4.', 'err');
  }, 210000);

  try {
    stage = 'قراية الصوت';
    vidSay('بقرا الصوت من الفيديو…');
    const tr = await transcribeClip(f, vidSay, p => { if (bar) bar.style.width = Math.round(p * 100) + '%'; });
    const res = tr;
    const lines = tr.segments.map(x => x.text).filter(Boolean);
    if (!lines.length) throw new Error('مسمعتش كلام واضح في الفيديو. اتكلم أقرب للموبايل وجرّب تاني.');

    $('script').value = res.text || lines.join('\n');
    estDur();
    state.spec = specFromSegments(res.segments, { mood: state.mood });
    state.specBase = null; state.voice = null; state.voiceSegs = null; state.voiceStale = false;
    renderSpec();
    saveLast();
    go('chat');
    $('chat').innerHTML = '';
    bubble('سمعت الفيديو (' + Math.round(clipSecs) + ' ثانية)، طلعت ' + res.segments.length + ' سطر.');
    bubble('دي كلماتك بالظبط. عدّلها من خانة «اكتب» أو قولي هنا تغيّر إيه.');
    chips(['جريء', 'هادي', 'حماسي', 'خلي اللون برتقالي']);
    vidSay('');
    stage = '';
    if ($('voice-on') && $('voice-on').checked) makeVoice(true);
  } catch (err) {
    stage = '';
    const m = err && err.message ? err.message : 'مش قادر أقرا الفيديو ده.';
    const pr = await audioProbeLine(f);
    vidSay(m + (pr.line ? ' — الصوت اللي في الملف: ' + pr.line + '.' : ''), 'err');
    /* المقطع بيفضل محفوظ: زرار واحد يكمّل من نفس الملف، مش نطلب منه يكتب كلامه بإيده */
    if (msg) {
      const again = document.createElement('button');
      again.type = 'button'; again.className = 'btn'; again.style.marginTop = '10px';
      again.textContent = 'حاول تاني';
      again.onclick = () => {
        try { const dt = new DataTransfer(); dt.items.add(f); vidIn.files = dt.files; vidIn.dispatchEvent(new Event('change')); } catch (e3) {}
      };
      msg.appendChild(again);
    }
  } finally {
    clearTimeout(watch);
    if (prog) prog.hidden = true;
    if (bar) bar.style.width = '0';
  }
});

/* المحلّل: الخدمة الذكية الأول، ولو مش متاحة أو وصلت الحد، المحلّل الأساسي.
   العميل مش محتاج يكتب أي حاجة: كل حاجة بتحصل لوحدها. */
/* وصف الشكل اللي العميل كتبه بيتطبّق على المواصفات، وبنقول له اتطبّق إيه بالظبط */
function applyBrief(spec){
  const el = $('brief');
  const t = el ? String(el.value || '').trim() : '';
  if (!t) return spec;
  try {
    const r = applyMotionBrief(spec, t);
    if (r.applied.length) bubble('طبّقت على الشكل: ' + r.applied.join('، ') + '.');
    else bubble('الوصف مش واضح بالنسبالي، سيبت الشكل زي ما هو.');
    if (r.unsupported.length) bubble('مش متاح في الريل دلوقتي: ' + r.unsupported.join('، ') + '.');
    return r.spec;
  } catch (e) { return spec; }
}

async function analyze(text, opts = {}){
  $('chat').innerHTML = '';
  const b = bubble('بقرا كلامك…');
  try {
    const res = await analyzeWithModel(text, { pace: state.pace, mood: state.mood });
    b.remove();
    state.spec = applyBrief(res.spec);
    renderSpec();
    bubble('قسّمت كلامك ' + res.spec.scenes.length + ' مشاهد، والريل حوالي ' + Math.round(res.spec.meta.duration) + ' ثانية.');
    bubble('تحب أغيّر إيه؟');
    chips(['جريء', 'هادي', 'حماسي', 'خلي اللون برتقالي']);
    if ($('voice-on') && $('voice-on').checked) makeVoice(true);
    return;
  } catch (e) {
    b.remove();
    const msg = e && e.message ? e.message : '';
    bubble(msg.includes('حد') ? msg : 'هنكمل بالطريقة العادية.');
  }

  try {
    state.spec = applyBrief(parseScript(text, { pace: state.pace, mood: state.mood }));
  } catch (e) { return bubble('مش قادر أقرأ السكريبت: ' + e.message); }
  renderSpec();
  startChat(text, false);
}

/* ───────── شات ───────── */
function bubble(text, who = 'a'){
  const d = document.createElement('div');
  d.className = 'bub ' + who;
  d.textContent = text;
  $('chat').appendChild(d);
  $('chat').scrollTop = $('chat').scrollHeight;
  return d;
}
function toastChat(t){ bubble(t, 'a'); }

/* رسالة قصيرة للمستخدم بدل نص المزوّد الخام */
function plainVoiceError(e){
  const raw = String((e && e.message) || '');
  // رسالة الـ Worker بالعربي أصلاً (حد الجهاز / حد الموقع) بنسيبها زي ما هي
  if (/[\u0600-\u06FF]/.test(raw) && raw.length < 100 && /حد|جرّب|مش/.test(raw)) return raw;
  if (/429|quota|rate limit|RESOURCE_EXHAUSTED/i.test(raw)) return 'الصوت مش متاح دلوقتي (خلص حد الصوت النهاردة).';
  if (/502|503|504|network|شبكة|fetch/i.test(raw)) return 'الصوت مش راضي يتعمل دلوقتي (مشكلة اتصال).';
  if (/حد/i.test(raw)) return raw.slice(0, 90);
  return 'الصوت مش راضي يتعمل دلوقتي.';
}

/* ───────── الصوت ───────── */
function voiceText(spec){
  return spec.scenes.map(sc => sc.text).join('\n');
}

async function makeVoice(quiet = false){
  if (!state.spec || state.voiceBusy) return;
  state.voiceBusy = true;
  const msg = $('voice-msg');
  if (msg) msg.textContent = 'بجهّز الصوت…';
  const bubbleEl = quiet ? null : bubble('بسجّل الصوت…');
  try {
    const res = await synthVoice(voiceText(state.spec), { style: 'صوت مصري طبيعي، واثق ومش متكلف' });
    if (bubbleEl) bubbleEl.remove();
    const segs = splitBySilence(res.pcm, res.sr, state.spec.scenes.length, state.spec.scenes.map(sc => sc.text.length));
    state.specBase = JSON.parse(JSON.stringify(state.spec));
    state.voiceSegs = segs;
    state.spec = retimeToVoice(state.spec, segs);
    state.voice = buildTrack(state.spec, segs, res.sr);
    state.voiceStale = false;
    renderSpec();
    drawAt(Math.min(state.t, Math.max(0.35, state.spec.meta.duration - 0.05)));
    if (msg) msg.textContent = 'الصوت جاهز (' + state.spec.meta.duration.toFixed(1) + ' ثانية).';
    if ($('voice-on')) $('voice-on').checked = true;
    if ($('voice-note')) $('voice-note').textContent = 'الريل هينزل بالصوت.';
    state.voiceStale = false;
    return true;
  } catch (e) {
    if (bubbleEl) bubbleEl.remove();
    const why = plainVoiceError(e);
    state.voiceError = why;
    if (msg) msg.textContent = why + ' تقدر تنزّل الريل من غير صوت، أو تجرّب الصوت تاني بعدين.';
    if ($('voice-note')) $('voice-note').textContent = 'الريل هينزل من غير صوت.';
    // مينفعش السويتش يفضل شكله شغّال وفيه مفيش صوت
    if ($('voice-on')) { $('voice-on').checked = false; }
    state.voice = null; state.voiceSegs = null;
    if (state.specBase) { state.spec = state.specBase; renderSpec(); }
    return false;
  } finally {
    state.voiceBusy = false;
  }
}

function noteVoice(){
  const n = $('voice-note');
  if (!n) return;
  if (state.voice && !state.voiceStale) n.textContent = 'الريل هينزل بالصوت.';
  else if (state.voiceStale) n.textContent = 'غيّرت الكلام، والصوت القديم مش مطابق. الريل هينزل من غير صوت لحد ما تجدّده.';
  else n.textContent = 'الريل هينزل من غير صوت.';
}

function dropVoice(){
  state.voice = null;
  state.voiceSegs = null;
  if (state.specBase) { state.spec = state.specBase; renderSpec(); }
  if ($('voice-msg')) $('voice-msg').textContent = 'الصوت مقفول.';
  noteVoice();
  drawAt(Math.min(state.t, Math.max(0.35, (state.spec ? state.spec.meta.duration : 1) - 0.05)));
}

function chips(list){
  const old = document.querySelector('.chiprow');
  if (old) old.remove();
  if (!list.length) return;
  const row = document.createElement('div');
  row.className = 'chiprow row';
  list.forEach(label => {
    const b = document.createElement('button');
    b.className = 'btn ghost';
    b.style.padding = '7px 15px'; b.style.fontSize = '13px';
    b.textContent = label;
    b.onclick = () => { send(label); row.remove(); };
    row.appendChild(b);
  });
  $('chat').after(row);
}

function startChat(text, clear = true){
  if (clear) $('chat').innerHTML = '';
  const s = summarize(state.spec);
  bubble(`قسّمت كلامك ${s.scenes} مشاهد، والريل حوالي ${Math.round(s.duration)} ثانية.`);
  bubble('جهزت أول نسخة. تحب أغيّر إيه؟');
  chips(['جريء', 'هادي', 'حماسي', 'خلي اللون برتقالي', 'المدة 20 ثانية', 'خلفية سودة']);
  state.asked.mood = true;
}

/* رسالة طويلة = سكريبت كامل + طلب. بنفصلهم ونبني مواصفات جديدة. */
const REQUEST_START = /^(عايز|عاوز|عايزة|خلي|خلّي|خلى|اعمل|اعملي|ابني|ابنِ|حول|حوّل|محتاج|عندي|اريد|أريد|خليها|خليه)/;

function splitScriptAndRequest(text){
  // نقسّم على الأسطر ونهايات الجمل، عشان الطلب ممكن يبقى في نفس السطر
  const lines = String(text).replace(/\r/g, '')
    .split(/\n+|(?<=[.!؟?])\s+/)
    .map(x => x.trim()).filter(Boolean);
  if (lines.length < 2) return { script: String(text).trim(), brief: '' };
  const req = [];
  const body = [];
  lines.forEach(l => { (REQUEST_START.test(l) ? req : body).push(l); });
  if (!req.length || !body.length) return { script: String(text).trim(), brief: '' };
  return { script: body.join('\n'), brief: req.join(' ') };
}

async function scriptAndRequest(text){
  const { script, brief } = splitScriptAndRequest(text);
  const b = bubble('بقرا السكريبت كله وأعملك مواصفات جديدة…');
  try {
    const res = await analyzeWithModel(script, { pace: state.pace, mood: state.mood });
    b.remove();
    state.spec = res.spec;
    if (brief) {
      if ($('brief')) $('brief').value = brief;
      state.spec = applyBrief(state.spec);
    }
    state.voice = null; state.voiceSegs = null; state.voiceStale = false; state.specBase = null;
    renderSpec(); saveLast();
    $('script').value = script; estDur();
    bubble('جاهز: ' + state.spec.scenes.length + ' مشهد، والريل حوالي ' + Math.round(state.spec.meta.duration) + ' ثانية.');
    chips(['جريء', 'هادي', 'حماسي', 'المدة 20 ثانية']);
    if ($('voice-on') && $('voice-on').checked) makeVoice(true);
    return true;
  } catch (e) {
    b.remove();
    bubble('الخدمة مش متاحة دلوقتي، هبنيها بالطريقة العادية.');
    return false;
  }
}

function send(text){
  if (words(text).length >= 12) { scriptAndRequest(text).then(ok => { if (!ok && state.spec) sendShort(text); }); return; }
  sendShort(text);
}

function sendShort(text){
  if (!state.spec) return;
  bubble(text, 'u');
  const res = applyCommand(state.spec, text, { pace: state.pace });
  if (res.repace) { state.pace = res.repace; estDur(); bubble(res.reply); return; }
  if (res.rebuilt) {
    // سكريبت جديد كامل
    try {
      state.spec = parseScript(text, { pace: state.pace, mood: state.mood });
      renderSpec();
      bubble(`تمام، بنيت من جديد: ${state.spec.scenes.length} مشاهد، ${Math.round(state.spec.meta.duration)} ثانية.`);
      chips(['جريء', 'هادي', 'خلي اللون برتقالي', 'المدة 20 ثانية']);
    } catch (e) { bubble('مش قادر أبني من الكلام ده: ' + e.message); }
    return;
  }
  if (res.spec) { state.spec = res.spec; renderSpec(); }
  if (state.voice) { state.voiceStale = true; if ($('voice-msg')) $('voice-msg').textContent = 'غيّرت الكلام — اضغط «اسمع الصوت» يتحسب من جديد.'; noteVoice(); }
  bubble(res.reply || 'تمام.');
  if (state.spec) drawAt(state.t);
}

$('chat-form').addEventListener('submit', e => {
  e.preventDefault();
  const v = $('chat-input').value.trim();
  if (!v) return;
  $('chat-input').value = '';
  send(v);
});
$('chat-to-render').addEventListener('click', () => { renderSpec(); go('render'); });

/* ───────── مواصفات ───────── */
const TYPES = { hook: 'هوك', line: 'سطر', list: 'قائمة', stat: 'رقم', quote: 'اقتباس', cta: 'CTA' };
const BGS = { grid: 'شبكة', dots: 'نقط', rays: 'أشعة', solid: 'سادة' };

/* القالب المختار بيفضل مع كل تحديث للمواصفات وللتصدير */
function applyTheme(){
  if (!state.spec) return;
  state.spec.theme = themeToSpec(state.themeId || 'laqta');
}

/* شريط القوالب: مصغّرات حقيقية من نفس الرسم */
function renderTemplates(){
  const strip = $('tpl-strip');
  if (!strip) return;
  strip.innerHTML = '';
  /* مع فيديو العميل، القالب اللي بيشتغل هو الكادر الكامل بس.
     باقي القوالب كروت قديمة (كارت + صندوق صغير) — مش بنعرضها له أصلًا. */
  const withFoot = !!state.video;
  if (withFoot && (state.themeId || 'laqta') !== 'laqta') { state.themeId = 'laqta'; applyTheme(); }
  /* قالب واحد بس متاح مع الفيديو، فالشريط كله مالوش لازمة — بنخفيه */
  const tplBox = $('tpl-box') || (strip.closest ? strip.closest('.box') : null);
  if (tplBox) tplBox.hidden = withFoot;
  /* القوالب القديمة (كارت + صندوق صغير) اتشالت من المنتج: مفيش قالب بيطلع التصميم اللي اترفض.
     الباقي هو الكادر الكامل، فالشريط مالوش لازمة وبيتخفي. */
  const order = ['laqta'];
  for (const id of order) {
    const th = themeById(id);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tpl' + ((state.themeId || 'laqta') === id ? ' is-on' : '');
    btn.dataset.theme = id;
    const c = document.createElement('canvas');
    c.width = 156; c.height = 277;
    btn.appendChild(c);
    const lab = document.createElement('span');
    lab.textContent = th.name;
    btn.appendChild(lab);
    btn.addEventListener('click', () => {
      state.themeId = id;
      applyTheme();
      strip.querySelectorAll('.tpl').forEach(x => x.classList.toggle('is-on', x.dataset.theme === id));
      try { btn.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); } catch (e) {}
      renderSpec();
      seekPreviewTo(state.t);
      drawAt(state.t);
      saveLast();
    });
    strip.appendChild(btn);
    drawThumb(c, th);
  }
}

function drawThumb(canvas, th){
  try {
    const off = document.createElement('canvas');
    off.width = 1080; off.height = 1920;
    const octx = off.getContext('2d');
    const base = state.spec ? JSON.parse(JSON.stringify(state.spec)) : null;
    const demo = {
      version: '1', meta: { duration: 3, fps: 30, title: '' },
      theme: themeToSpec(th.id),
      motion: { ease: 'out', inDur: .5, outDur: .35, scale: 1 },
      footage: { src: 'none', layout: 'none', zoom: 115, offsetX: 0, offsetY: 0, start: 0, scope: 'all' },
      scenes: [{ id: 's1', t0: 0, t1: 3, type: 'hook', bg: 'grid', text: 'ابدأ مشروعك في دقيقة', kicker: 'مثال', emphasis: [], visual: null }],
    };
    const sp = base ? { ...base, theme: themeToSpec(th.id) } : demo;
    const t = base && base.scenes && base.scenes.length ? (base.scenes[0].t0 + base.scenes[0].t1) / 2 : 1.2;
    drawFrame(octx, sp, t, {});
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(off, 0, 0, canvas.width, canvas.height);
  } catch (e) {}
}


/* شكل واحد على الأكثر في كل مشهد، على زمن الكلمة اللي جابته، ومش نفس الشكل ورا بعضه */

/* كلمة معنى → أيقونة. الأيقونات مرسومة على شبكة ٢٤ بنفس سُمك الخط.
   لو الكلمة ملهاش أيقونة، مفيش كارت أصلًا (مفيش شكل احتياطي). */
const CONCEPTS_AR = [
  { id: 'web',     w: ['موقع', 'ويب سايت', 'ويبسايت', 'صفحة', 'لينك', 'رابط', 'website', 'site', 'web'] },
  { id: 'money',   w: ['فلوس', 'سعر', 'اسعار', 'اشتراك', 'جنيه', 'دولار', 'مبلغ', 'ربح', 'دخل', 'price', 'money', 'cost'] },
  { id: 'video',   w: ['فيديو', 'فيديوهات', 'ريل', 'مقطع', 'video', 'reel', 'clip'] },
  { id: 'people',  w: ['متابعين', 'متابعة', 'جمهور', 'ناس', 'اشخاص', 'أشخاص', 'فولو', 'followers', 'follow'] },
  { id: 'work',    w: ['شغل', 'مشروع', 'عميل', 'عملاء', 'شركة', 'work', 'project', 'client'] },
  { id: 'learn',   w: ['تعليم', 'كورس', 'درس', 'اتعلم', 'course', 'learn', 'كتاب'] },
  { id: 'shop',    w: ['شراء', 'اشتري', 'سلة', 'اوردر', 'buy', 'shop', 'order'] },
  { id: 'message', w: ['رسالة', 'رسائل', 'كومنت', 'تعليق', 'message', 'comment', 'reply'] },
  { id: 'mobile',  w: ['موبايل', 'هاتف', 'تليفون', 'phone', 'mobile'] },
  { id: 'growth',  w: ['نمو', 'زيادة', 'اكتر', 'أكتر', 'ضعف', 'growth', 'increase'] },
  { id: 'done',    w: ['خلص', 'جاهز', 'تم', 'done', 'ready', 'finish'] },
  { id: 'time',    w: ['وقت', 'ساعة', 'ميعاد', 'time', 'hour', 'schedule'] },
];
const CONCEPT_LABEL = {
  web: 'موقع', money: 'فلوس', video: 'فيديو', people: 'متابعين', work: 'شغل',
  learn: 'تعليم', shop: 'شراء', message: 'رسائل', mobile: 'موبايل',
  growth: 'نمو', done: 'خلص', time: 'وقت',
};
const normWord = (s) => String(s || '').replace(/[\u064B-\u0652\u0640]/g, '').replace(/[^\u0621-\u064A\u0660-\u0669A-Za-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
function conceptForWord(text){
  const t = ' ' + normWord(text) + ' ';
  for (const row of CONCEPTS_AR) {
    for (const w of row.w) {
      const nw = normWord(w);
      if (nw && t.indexOf(' ' + nw + ' ') > -1) return row.id;
    }
  }
  return null;
}

function attachSceneVisuals(spec){
  if (!spec || !Array.isArray(spec.scenes)) return spec;
  let prev = '';
  for (const sc of spec.scenes) {
    if (sc.visual && sc.visual.keep) continue;            // اتحسب قبل كده
    const words = String(sc.text || '').split(/\s+/).filter(Boolean);
    const dur = Math.max(0.4, (sc.t1 - sc.t0));
    let found = null;
    /* الماركة الأول: لو الجملة فيها «جوجل» يبقى اللوجو هو المطلوب مش أيقونة عامة.
       بنجرّب الكلمة ومعاها اللي بعدها، لأن العربي بيلزق حروف جر: «لجيت هب»، «وبجوجل». */
    for (let i = 0; i < words.length && !found; i++) {
      const two = i + 1 < words.length ? words[i] + ' ' + words[i + 1] : '';
      const v = pickVisual(words[i]) || (two ? pickVisual(two) : null);
      if (v) {
        /* أشكال الواجهات من visuals.js بنحوّلها لأيقونات الكارت عندنا */
        if (v.kind === 'ui') {
          const map = { browser: 'web', chat: 'message', phone: 'mobile', dashboard: 'web', table: 'growth' };
          const id = map[v.id];
          if (id) found = { vis: { kind: 'concept', id, label: CONCEPT_LABEL[id] || '' }, i };
        } else found = { vis: v, i };
      }
    }
    /* مفيش ماركة: نشوف كلمة معنى عندها أيقونة حقيقية */
    if (!found) {
      for (let i = 0; i < words.length && !found; i++) {
        const id = conceptForWord(words[i]) || (i + 1 < words.length ? conceptForWord(words[i] + ' ' + words[i + 1]) : null);
        if (id) found = { vis: { kind: 'concept', id, label: CONCEPT_LABEL[id] || '' }, i };
      }
    }
    /* وبعدها المفهوم العام من visuals.js */
    if (!found) {
      for (let i = 0; i < words.length && !found; i++) {
        const w = words[i];
        if (w.length < 3) continue;
        const v = pickMeaningVisual(w);
        if (v) found = { vis: v, i };
      }
    }
    if (!found) { sc.visual = null; continue; }
    const key = found.vis.kind + ':' + found.vis.id;
    if (key === prev) { sc.visual = null; continue; }
    sc.visual = { vis: found.vis, at: +(sc.t0 + (found.i / Math.max(1, words.length)) * dur).toFixed(2), keep: true };
    prev = key;
  }
  return spec;
}

function renderSpec(){
  try { attachSceneVisuals(state.spec); } catch (e) {}
  applyTheme();
  if (!state.spec) return;
  const s = state.spec;
  const box = $('specsum');
  box.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'srow';
  head.innerHTML = `<div class="n">◆</div>
    <div class="t"><b>${esc(s.meta.title)}</b>
      <em>${s.scenes.length} مشاهد · ${Math.round(s.meta.duration)} ث · ${s.meta.w}×${s.meta.h} · ${s.meta.fps}fps · مزاج ${s.motion.mood}</em>
      <div class="swatch"><i style="background:${s.theme.bg}"></i><i style="background:${s.theme.accent}"></i><i style="background:${s.theme.ink}"></i></div>
    </div><div class="tm">v${s.version}</div>`;
  box.appendChild(head);

  s.scenes.forEach((sc, i) => {
    const d = document.createElement('div');
    d.className = 'srow';
    d.innerHTML = `<div class="n">${i + 1}</div>
      <div class="t">${esc(sc.text)}<em>${TYPES[sc.type] || sc.type} · ${BGS[sc.bg] || sc.bg}${sc.emphasis.length ? ' · تمييز: ' + sc.emphasis.map(esc).join(' ') : ''}</em></div>
      <div class="tm">${sc.t0.toFixed(1)}–${sc.t1.toFixed(1)}s</div>`;
    box.appendChild(d);
  });

  $('spec-json').value = JSON.stringify(s, null, 2);
  $('t-all').textContent = s.meta.duration.toFixed(1);
  $('scrub').max = String(Math.round(s.meta.duration * 1000));
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

$('dl-spec').addEventListener('click', () => download(new Blob([JSON.stringify(state.spec, null, 2)], { type: 'application/json' }), 'spec.json'));
$('load-spec').addEventListener('change', e => {
  const f = e.target.files[0]; if (!f) return;
  const r = new FileReader();
  r.onload = () => { try { applyJSON(String(r.result)); } catch (err) { $('json-msg').textContent = 'ملف مش صالح'; } };
  r.readAsText(f);
});
$('apply-json').addEventListener('click', () => { try { applyJSON($('spec-json').value); $('json-msg').textContent = 'اتطبّق ✓'; } catch (e) { $('json-msg').textContent = 'JSON غلط: ' + e.message; } });
function applyJSON(txt){
  const o = JSON.parse(txt);
  if (!o || typeof o !== 'object') throw new Error('الملف مش كائن JSON');
  if (!Array.isArray(o.scenes) || !o.scenes.length) throw new Error('مفيش مشاهد — لازم scenes فيها مشهد واحد على الأقل');
  const spec = validateSpec(o);           // نفس التحقق اللي بيعدّي عليه رد الموديل
  if (state.video) spec.footage.src = 'upload';
  state.spec = spec;
  renderSpec(); drawAt(0);
}
$('spec-to-render').addEventListener('click', () => go('render'));
const resetFrame = $('f-reset');
if (resetFrame) resetFrame.addEventListener('click', () => { if (state.spec) setFrame(0, 0, 115); });
const footChange = $('foot-change');
if (footChange) footChange.addEventListener('click', () => { const inp = $('footage'); if (inp) inp.click(); });

const resetFrame2 = $('f-reset2');
if (resetFrame2) resetFrame2.addEventListener('click', () => { if (state.spec) setFrame(0, 0, 115); });

/* أدوات الإطار تظهر لما يكون فيه فيديو، والتلميح يظهر أول مرة بس */
function frameTools(on){
  const t = $('frame-tools');
  if (t) t.hidden = !on;
  // زرار الرفع بيفضل مكانه (عشان يقدر يغيّر المقطع)، بنشيل بس التلميح
  // لما المقطع يتحمّل، صندوق التفاصيل يبقى «ظبط مكان الفيديو» بدل «ارفع مقطع»
  const box = $('foot-box');
  if (box) { const sum = box.querySelector('summary'); if (sum) sum.textContent = on ? 'ظبط مكان الفيديو' : 'عايز وشك في الريل؟'; }
  const fh = $('foot-hint');
  if (fh) fh.hidden = !!on;
  const sb = $('silence-box');
  if (sb) sb.hidden = !on;
  const ex = $('extras');
  if (ex) ex.hidden = !on;
  document.body.classList.toggle('framing', !!on);
  const hint = $('stage-hint');
  if (hint && on) {
    let seen = false;
    try { seen = localStorage.getItem('laqta.framehint.v1') === '1'; } catch (e) {}
    hint.style.display = seen ? 'none' : '';
    try { localStorage.setItem('laqta.framehint.v1', '1'); } catch (e) {}
  }
}

const openSpec = $('open-spec');
if (openSpec) openSpec.addEventListener('click', () => { renderSpec(); go('spec'); });
const startOver = $('start-over');
if (startOver) startOver.addEventListener('click', () => { stop(); go('script'); });

/* ───────── معاينة ───────── */
const stage = $('stage');
const sctx = stage.getContext('2d', { alpha: false });
let fontsReady = false;


/* لقطة من مقطعه على كانفس المعاينة — أثناء الانتظار يشوف صورته، مش مربع أسود */
function drawClipStill(){
  try {
    const v = state.video;
    if (!v || !v.videoWidth) return;
    const cw = stage.width, ch = stage.height;
    sctx.fillStyle = '#02462E'; sctx.fillRect(0, 0, cw, ch);
    const sc = Math.max(cw / v.videoWidth, ch / v.videoHeight);
    const w = v.videoWidth * sc, h = v.videoHeight * sc;
    sctx.drawImage(v, (cw - w) / 2, (ch - h) / 2, w, h);
  } catch (e) {}
}

function drawAt(t){
  if (!state.spec) return;
  /* على مسار الفك بالـWebCodecs: بنطلب الإطار من غير ما نستناه، فالرسم
     ما بيتعلقش لو الفك بطيء — بنرسم آخر إطار جاهز ونكمّل. */
  if (state.paintAt && !state._painting) {
    const want = Math.min(Math.max(0, t), Math.max(0, (state.spec.meta.duration || 1) - 0.001));
    /* خطوة الفك في المعاينة: فريم من كل اتنين (١٥ فريم/ث) — المعاينة مش الريل،
       والمهم إن الصورة تتحرك مع الكلام من غير ما تتأخر. */
    const step = state.previewDecodeStep || 2;
    const idx = Math.floor(want * 30);
    if (!state.playing || idx % step === 0) {
      state._painting = true;
      Promise.resolve(state.paintAt(want)).catch(() => {}).then(() => { state._painting = false; });
    }
  }
  const tt = Math.min(Math.max(0, t), Math.max(0, state.spec.meta.duration - 0.001));
  state.t = tt;
  state.paints = (state.paints || 0) + 1;
  drawFrame(sctx, state.spec, tt, { video: state.video, scale: previewScale() });
  $('t-now').textContent = (Number(state.spec && state.spec.meta && state.spec.meta.duration) || 0) > 0 ? tt.toFixed(1) : '0.0';
  // شريط الزمن نسبة من طول الريل (كان بيقيس أول ثانية بس)
  const dur = Math.max(0.001, state.spec.meta.duration || 0);
  $('scrub').value = String(Math.round((tt / dur) * 1000));
}

let raf = 0, t0 = 0;
function play(){
  if (!state.spec) return;
  if (state.playing) { stop(); return; }
  state.playing = true;
  $('play').textContent = '❚❚';
  t0 = performance.now() - state.t * 1000;
  if (state.video) {
    try {
      state.video.muted = false; state.video.volume = 1;
      state.video.currentTime = (Number(state.spec.footage.start) || 0);
      state.video.play();
    } catch (e) {}
  }
  let lastPaint = 0;
  const loop = () => {
    if (!state.playing) return;
    const nowMs = performance.now();
    /* سقف ٣٠ فريم: لو الفريم اللي فات لسه ما خلصش، بنسيب واحد بدل ما نتأخر */
    if (nowMs - lastPaint < 1000 / 30) { raf = requestAnimationFrame(loop); return; }
    lastPaint = nowMs;
    let t = (nowMs - t0) / 1000;
    if (t >= state.spec.meta.duration) {
      const uploadMode = !!(state.video && state.spec.footage.src === 'upload');
      if (uploadMode && !state.autoExported && !state.busy) {
        state.autoExported = true;
        stop();
        drawAt(state.spec.meta.duration - 0.05);
        setTimeout(() => { const ex = $('export'); if (ex && !ex.disabled) ex.click(); }, 400);
        return;
      }
      t = 0; t0 = performance.now(); if (state.video) try { state.video.currentTime = 0; } catch (e) {}
    }
    // لو فيه سكتات مقصوصة، الفيديو بيتنط للفترة اللي المفروض يعرضها
    const cuts = state.spec && state.spec.footage && state.spec.footage.cuts;
    if (cuts && cuts.length && state.video) {
      const w = cuts.find(c => t >= c.outStart && t < c.outStart + (c.srcEnd - c.srcStart)) || cuts[cuts.length - 1];
      const target = w.srcStart + Math.min(w.srcEnd - w.srcStart, Math.max(0, t - w.outStart));
      try {
        if (Math.abs((state.video.currentTime || 0) - target) > 0.18) state.video.currentTime = target;
      } catch (e) {}
    }
    drawAt(t);
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
}
function stop(){
  state.playing = false;
  $('play').textContent = '▶';
  cancelAnimationFrame(raf);
  if (state.video) { try { state.video.pause(); } catch (e) {} }
}
/* تحريك الفيديو بالإصبع وتكبيره باللمس المزدوج — نفس القيم بتتخزن في المواصفات فالتصدير يطابق المعاينة */
const pointers = new Map();
let dragStart = null, pinchStart = null;

function footageActive(){ return !!(state.video && state.spec && state.spec.footage.src === 'upload'); }
function stageNorm(e){
  const r = stage.getBoundingClientRect();
  return { x: (e.clientX - r.left) / Math.max(1, r.width), y: (e.clientY - r.top) / Math.max(1, r.height) };
}
function clampOff(v){ return Math.max(-0.6, Math.min(0.6, v)); }
function setFrame(ox, oy, zoom){
  if (!state.spec) return;
  if (ox != null) state.spec.footage.offsetX = clampOff(ox);
  if (oy != null) state.spec.footage.offsetY = clampOff(oy);
  if (zoom != null) {
    state.spec.footage.zoom = Math.max(100, Math.min(240, Math.round(zoom)));
    if ($('f-zoom')) $('f-zoom').value = String(state.spec.footage.zoom);
  }
  drawAt(state.t);
  saveLast();
}
function pinchDist(){
  const pts = [...pointers.values()];
  if (pts.length < 2) return 0;
  const dx = pts[0].x - pts[1].x, dy = pts[0].y - pts[1].y;
  return Math.hypot(dx, dy);
}

stage.addEventListener('pointerdown', e => {
  if (!footageActive()) return;
  e.preventDefault();
  if ($('stage-hint')) $('stage-hint').style.display = 'none';
  try { stage.setPointerCapture(e.pointerId); } catch (err) {}
  const p = stageNorm(e);
  pointers.set(e.pointerId, p);
  if (pointers.size === 1) {
    dragStart = { x: p.x, y: p.y, ox: Number(state.spec.footage.offsetX) || 0, oy: Number(state.spec.footage.offsetY) || 0 };
    stop();
  } else if (pointers.size === 2) {
    pinchStart = { d: pinchDist(), zoom: Number(state.spec.footage.zoom) || 115 };
    dragStart = null;
  }
});
stage.addEventListener('pointermove', e => {
  if (!pointers.has(e.pointerId)) return;
  e.preventDefault();
  const p = stageNorm(e);
  pointers.set(e.pointerId, p);
  if (pointers.size >= 2 && pinchStart) {
    const d = pinchDist();
    if (pinchStart.d > 0.02) setFrame(null, null, pinchStart.zoom * (d / pinchStart.d));
    return;
  }
  if (dragStart) {
    setFrame(dragStart.ox + (p.x - dragStart.x), dragStart.oy + (p.y - dragStart.y), null);
  }
});
function endPointer(e){
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinchStart = null;
  if (pointers.size === 0) dragStart = null;
}
stage.addEventListener('pointerup', endPointer);
stage.addEventListener('pointercancel', endPointer);
stage.addEventListener('pointerleave', endPointer);

$('play').addEventListener('click', play);
$('scrub').addEventListener('input', e => {
  stop();
  if (!state.spec) return;
  const t = (Number(e.target.value) / 1000) * Math.max(0.001, state.spec.meta.duration || 0);
  seekPreviewTo(t);
  drawAt(t);
  // الفريم الجديد بيوصل بعد لحظة من القفز، فبنعيد الرسم مرة تانية بعده
  clearTimeout(state._scrubT);
  state._scrubT = setTimeout(() => drawAt(t), 220);
});

/* ───────── فيديو المستخدم ───────── */
/* في وضع الفيديو الصوت بييجي من الفيديو نفسه، فمفتاح صوت الموقع بيتقفل */
function lockVoiceForUpload(on){
  const sw = $('voice-on');
  const msg = $('voice-msg');
  const note = $('voice-note');
  if (on) {
    if (sw) { sw.checked = false; sw.disabled = true; }
    if (msg) msg.textContent = 'الصوت هنا من الفيديو نفسه، فصوت الموقع مقفول.';
    if (note) note.textContent = 'الريل هينزل بصوت الفيديو زي ما هو.';
    state.voice = null; state.voiceSegs = null; state.voiceStale = false;
  } else {
    if (sw) sw.disabled = false;
    if (msg) msg.textContent = '';
    noteVoice();
  }
}

/* هل فيه إطار حقيقي نقدر نرسمه؟ (بعض المتصفحات بتقول أبعاد وبترسم فراغ) */
function videoHasFrame(v){
  if (!v || !v.videoWidth || !v.videoHeight || v.readyState < 2) return false;
  try {
    const c = document.createElement('canvas');
    c.width = 8; c.height = 8;
    const x = c.getContext('2d');
    x.drawImage(v, 0, 0, 8, 8);
    const d = x.getImageData(0, 0, 8, 8).data;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 8) return true;
    return false;
  } catch (e) { return false; }
}

/* تحميل مقطع كأساس للريل، مع محاولة إصلاح الصيغة لو المتصفح مش قادر يرسمه */
function loadFootage(f, url, depth){
  return new Promise(resolve => {
  let settled = false;
  const finish = (r) => { if (!settled) { settled = true; clearTimeout(guard); resolve(r); } };
  // لو المتصفح مش قادر يقرا الملف، منسيبش الشاشة سودة للأبد
  const guard = setTimeout(() => finish({ ok: false, reason: 'timeout' }), 14000);
  const v = document.createElement('video');
  v.addEventListener('error', () => finish({ ok: false, reason: 'decode', code: v.error && v.error.code }));
  v.src = url; v.muted = true; v.playsInline = true; v.preload = 'auto'; v.disablePictureInPicture = true;
  v.addEventListener('loadedmetadata', async () => {
    state.video = v;
    if (state.spec) state.spec.footage.src = 'upload';
    $('footage-info').textContent = `تحمّل: ${f.name} — ${v.videoWidth}×${v.videoHeight}، ${v.duration.toFixed(1)} ث.`;
    $('footage-controls').hidden = false;
    // على الموبايل الإطار الأول مش بيبقى جاهز قبل ما الفيديو يتشغّل لحظة
    try {
      await v.play(); await new Promise(r => setTimeout(r, 160)); v.pause();
      v.currentTime = Math.min(0.1, (v.duration || 1) / 2);
    } catch (e) {}
    // الصوت لازم يبقى مفتوح: العنصر ده هو اللي بيسمّع العميل ريله في المعاينة
    try { v.muted = false; v.volume = 1; } catch (e) {}
    await new Promise(r => setTimeout(r, 250));
    const ok = videoHasFrame(v);
    state.footageBroken = !ok;
    if (ok) {
      lockVoiceForUpload(true);
      if (state.spec) state.spec.footage.src = 'upload';
      // قسم تعديل الفيديو: الريل بطول المقطع نفسه
      if (state.section === 'video' && state.spec && isFinite(v.duration) && v.duration > 0.5) {
        const dur = Math.min(90, Math.max(1, v.duration - (Number(state.spec.footage.start) || 0)));
        state.spec.meta.duration = +dur.toFixed(3);
        if (state.spec.scenes.length === 1) {
          state.spec.scenes[0].t0 = 0;
          state.spec.scenes[0].t1 = +dur.toFixed(3);
        } else {
          // نوزّع المشاهد على الطول الجديد
          const n = state.spec.scenes.length;
          state.spec.scenes.forEach((sc, i) => { sc.t0 = +(dur * i / n).toFixed(3); sc.t1 = +(dur * (i + 1) / n).toFixed(3); });
        }
        renderSpec();
        if ($('t-all')) $('t-all').textContent = dur.toFixed(1);
      }
      $('footage-info').textContent += ' — ظاهر ورا الكلام ✓';
      if ($('export-msg')) { $('export-msg').className = 'msg'; $('export-msg').textContent = ''; }
      frameTools(true);
    } else if (depth === 0) {
      // المتصفح مش قادر يرسم الفيديو (HEVC مثلًا) لكنه ممكن يشغّله: نعيد تسجيله بصيغة مقروءة
      $('footage-info').textContent += ' — بصحّح صيغة الفيديو… سيب الصفحة مفتوحة.';
      try {
        const fixed = await reencodeClip(v, p => { $('footage-info').textContent = 'بحوّل الفيديو… ' + Math.round(p * 100) + '%'; });
        if (fixed && fixed.size > 1000) {
          const url2 = URL.createObjectURL(fixed);
          loadFootage(new File([fixed], (f.name || 'clip') + '.mp4', { type: fixed.type }), url2, depth + 1);
          return;
        }
      } catch (e) {}
      if (state.spec) state.spec.footage.src = 'none';
      lockVoiceForUpload(false);
      $('footage-info').textContent += ' — المتصفح مش قادر يعرض الفيديو ده (غالبًا HEVC من الآيفون). حوّله MP4 (H.264) من إعدادات الكاميرا أو من تطبيق تحويل، أو ارفع مقطع تاني.';
      if ($('export-msg')) {
        $('export-msg').className = 'msg err';
        $('export-msg').textContent = 'الفيديو ده مش مقروء في المتصفح، فمش هينزل في الريل. ارفع مقطع MP4 (H.264).';
      }
    } else {
      if (state.spec) state.spec.footage.src = 'none';
      lockVoiceForUpload(false);
      $('footage-info').textContent += ' — لسه مش مقروء بعد التحويل. جرّب مقطع MP4 (H.264).';
    }
    drawAt(state.t);
    resolve({ ok: !state.footageBroken, duration: v.duration || 0 });
  });
  v.addEventListener('error', () => { $('footage-info').textContent = 'المتصفح مش قادر يقرا الفيديو ده — جرّب MP4 (H.264).'; resolve({ ok: false }); });
  v.load();
  });
}

$('footage').addEventListener('change', e => {
  const f = e.target.files[0];
  if (!f) return;
  loadFootage(f, URL.createObjectURL(f), 0).then(r => { if (r && r.ok) { seekPreviewTo(state.t); } });
  decodeClipAudio(f).then(r => { if (r && r.buf) state.clipAudio = r; }).catch(() => {});
});

['f-layout', 'f-zoom', 'f-start', 'f-scope'].forEach(id => {
  const el = $(id);
  if (!el) return;
  el.addEventListener('input', () => {
    if (!state.spec) return;
    if ($('f-layout')) state.spec.footage.layout = $('f-layout').value;
    if ($('f-zoom')) state.spec.footage.zoom = Number($('f-zoom').value);
    if ($('f-start')) state.spec.footage.start = Number($('f-start').value) || 0;
    if ($('f-scope')) state.spec.footage.scope = $('f-scope').value;
    state.spec.footage.src = state.video ? 'upload' : 'none';
    if (state.video) { try { state.video.currentTime = state.spec.footage.start + state.t; } catch (e) {} }
    drawAt(state.t);
  });
});

/* ───────── إعدادات المفتاح ───────── */
const modelAgain = $('model-again');
if (modelAgain) modelAgain.addEventListener('click', () => {
  if (!state.spec) return go('script');
  const text = $('script').value.trim();
  analyze(text);
});

/* ───────── أزرار الصوت ───────── */
const voiceOn = $('voice-on');
if (voiceOn) voiceOn.addEventListener('change', () => {
  if (voiceOn.checked) { if (state.spec && !state.voice) makeVoice(); }
  else dropVoice();
});
const voicePlay = $('voice-play');
if (voicePlay) voicePlay.addEventListener('click', async () => {
  if (!state.spec) return;
  if (!state.voice || state.voiceStale) { const ok = await makeVoice(); if (!ok) return; }
  try {
    const url = URL.createObjectURL(toWav(state.voice, 24000));
    const a = new Audio(url);
    a.play();
    setTimeout(() => URL.revokeObjectURL(url), 20000);
  } catch (e) {}
});

/* ───────── تصدير ───────── */
function download(blob, name){
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}

/* قص السكتات من زمن الكلام اللي الموديل طلعه:
   بنجمّع الجمل اللي بينها وقفة قصيرة، وبنشيل الوقفات الطويلة بس،
   وبنسيب هامش قبل وبعد كل جملة عشان أول كلمة وآخر كلمة مايتقطعوش. */
function cutFromSpeech(segs, total, opts){
  const minPause = Math.max(0.3, Number(opts.minPause) || 0.7);
  const keep = Math.max(0.05, Math.min(0.5, Number(opts.keep == null ? 0.15 : opts.keep)));
  const list = segs.slice().sort((a, b) => a.t0 - b.t0);
  // نجمع الكلام المتصل (الوقفات الأقصر من الحد ما تتقصش)
  const blocks = [];
  for (const sg of list) {
    const last = blocks[blocks.length - 1];
    if (last && sg.t0 - last.end < minPause) last.end = Math.max(last.end, sg.t1);
    else blocks.push({ start: sg.t0, end: sg.t1 });
  }
  const kept = [];
  for (const b of blocks) {
    const s = Math.max(0, b.start - keep);
    const e = Math.min(total, b.end + keep);
    const prev = kept[kept.length - 1];
    if (prev && s <= prev.srcEnd) prev.srcEnd = Math.max(prev.srcEnd, e);
    else kept.push({ srcStart: +s.toFixed(3), srcEnd: +e.toFixed(3) });
  }
  if (!kept.length) return null;
  let out = 0;
  kept.forEach(k => { k.outStart = +out.toFixed(3); out += k.srcEnd - k.srcStart; });
  const cuts = [];
  let cur = 0;
  for (const k of kept) { if (k.srcStart > cur + 0.05) cuts.push({ start: cur, end: k.srcStart }); cur = k.srcEnd; }
  if (cur < total - 0.05) cuts.push({ start: cur, end: total });
  const saved = cuts.reduce((a, c) => a + (c.end - c.start), 0);
  return { cuts, kept, saved: +saved.toFixed(3), total: +total.toFixed(3), out: +out.toFixed(3) };
}

/* إعدادات القص من الاختيارات اللي على الشاشة */
function silenceOpts(){
  return { minPause: Number(($('s-min') || {}).value) || 0.7, keep: Number(($('s-keep') || {}).value) };
}

/* زمن الكلام بعد القص: كل مقطع بيتحرك للزمن الجديد */
function mapSegsToCut(segs, kept){
  return segs.map(sg => ({ ...sg, t0: +remapTime(sg.t0, kept).toFixed(3), t1: +remapTime(sg.t1, kept).toFixed(3) }))
    .filter(sg => sg.t1 - sg.t0 > 0.15);
}

/* القص: بيتاخد الصوت (المنضّف أو الأصلي) وزمن الكلام، ويرجّع صوت مقصوص + نوافذ الزمن */
function buildCut(buf, sr, segs, total, opts, onProg){
  const ch = buf.numberOfChannels;
  const mono = new Float32Array(buf.length);
  for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let i = 0; i < buf.length; i++) mono[i] += d[i] / ch; }
  /* القص من الصوت نفسه: أي سكتة ≥ ٠٫٣ ثانية تتقص، بنحشو ٠٫١٢ ثانية حوالين الكلام
     فمفيش أكتر من ٠٫٢٤ ثانية سكوت بتفضل في أي فجوة. */
  const vadOpts = { minPause: 0.3, keep: 0.12, thresh: (opts && opts.thresh) || undefined };
  let r = analyzeSilences(mono, sr, vadOpts, onProg);
  r.source = 'energy';
  if (!r.cuts.length) return null;
  r.pcm = cutPcm(mono, sr, r.kept);
  return r;
}

/* بنودّي المعاينة على نفس اللحظة من المقطع الأصلي (بعد القص) */
function seekPreviewTo(t){
  if (!state.video || !state.spec) return;
  const cuts = state.spec.footage && state.spec.footage.cuts;
  try {
    if (cuts && cuts.length) {
      const w = cuts.find(c => t >= c.outStart && t < c.outStart + (c.srcEnd - c.srcStart)) || cuts[cuts.length - 1];
      state.video.currentTime = w.srcStart + Math.min(w.srcEnd - w.srcStart, Math.max(0, t - w.outStart));
    } else {
      state.video.currentTime = (Number(state.spec.footage.start) || 0) + t;
    }
    // بنعيد الرسم بعد ما المتصفح يعرض الإطار الجديد فعلاً (مش قبلها)
    if (typeof state.video.requestVideoFrameCallback === 'function') {
      state.video.requestVideoFrameCallback(() => { drawAt(state.t); });
    }
  } catch (e) {}
}

/* ───────── قص السكتات ───────── */
async function clipMono(original){
  let a = state.clipAudio;
  if (!a && state.clipFile) { a = await decodeClipAudio(state.clipFile); if (a) state.clipAudio = a; }
  if (!a || !a.buf) return null;
  const src = a.buf, ch = src.numberOfChannels;
  const mono = new Float32Array(src.length);
  for (let c = 0; c < ch; c++) { const d = src.getChannelData(c); for (let i = 0; i < src.length; i++) mono[i] += d[i] / ch; }
  if (!original && state.audioClean) return { pcm: state.audioClean.pcm, sr: src.sampleRate };
  return { pcm: mono, sr: src.sampleRate };
}


/* ───────── كابشن البوست وصورة الغلاف ───────── */
const hexA = (hex, a) => {
  const h = String(hex || '#000').replace('#', '');
  const n = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
  const r = parseInt(n.slice(0, 2), 16) || 0, g = parseInt(n.slice(2, 4), 16) || 0, b = parseInt(n.slice(4, 6), 16) || 0;
  return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
};

/* الكابشن من كلام المقطع نفسه (النص اللي اتفك من الصوت)، مش سطر جاهز:
   هوك قصير من أهم جملة، سطرين توضيح، وهاشتاجات من الكلمات المتكررة. */
const STOP = new Set(('في من على عن مع بعد قبل بين عند حتى خلال ده دي دا اللي اللي هو هي انا أنا احنا إحنا انت أنت كنت كان كانت يكون تكون مش مش عايز عاوز عشان علشان كمان برضه تاني بس زي كده كدا ازاي إزاي فيه فيها اللي كل بعض غير جدا قوي أوي اوي').split(/\s+/));
function keywordsFrom(text, n = 5){
  const words = String(text || '').replace(/[^\u0600-\u06FF\s]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w));
  const c = new Map();
  for (const w of words) c.set(w, (c.get(w) || 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length).slice(0, n).map(x => x[0]);
}
/* هاشتاجات حقيقية الناس بتدور بيها في السوق المصري، مش كلمات مقتطعة من الجملة.
   بنختارها بحسب موضوع الكلام: موقع/مشروع، محتوى، تسويق، أو عام. */
const TAG_SETS = [
  { keys: ['موقع', 'سايت', 'ويب', 'صفحة', 'لاندنج', 'دومين', 'استضافة'], tags: ['#تصميم_مواقع', '#مواقع_ويب', '#مشاريع_صغيرة', '#برمجة_مواقع', '#ريادة_أعمال'] },
  { keys: ['سعر', 'تكلفة', 'فلوس', 'ببلاش', 'مجان', 'اشتراك', 'دفع'], tags: ['#توفير_فلوس', '#مشاريع_ناشئة', '#ادارة_مشروع', '#تسويق_رقمي'] },
  { keys: ['ريل', 'فيديو', 'محتوى', 'تصوير', 'مونتاج', 'كابشن'], tags: ['#صناعة_محتوى', '#مونتاج', '#ريلز', '#تسويق_بالمحتوى', '#سوشيال_ميديا'] },
  { keys: ['عملاء', 'بيع', 'تسويق', 'براند', 'اعلان', 'ماركتنج'], tags: ['#تسويق_رقمي', '#زيادة_المبيعات', '#براندنج', '#سوشيال_ميديا_ماركتنج'] },
  { keys: ['قهوة', 'مطعم', 'اكل', 'كافيه', 'حلويات'], tags: ['#مطاعم_مصر', '#كافيهات', '#اكل_بيت', '#تجارب_مصر'] },
  { keys: ['تعليم', 'كورس', 'شرح', 'اتعلم', 'تدريب'], tags: ['#تعلم_اونلاين', '#كورسات_مجانية', '#تطوير_الذات'] },
];
const TAG_GENERAL = ['#مصر', '#مشاريع_صغيرة', '#صناعة_محتوى', '#ريادة_أعمال', '#تسويق_رقمي'];
function pickTags(text){
  const t = String(text || '');
  const hit = TAG_SETS.filter(s => s.keys.some(k => t.includes(k)));
  const out = [];
  for (const h of hit) for (const tag of h.tags) if (!out.includes(tag)) out.push(tag);
  for (const tag of TAG_GENERAL) if (out.length < 5 && !out.includes(tag)) out.push(tag);
  return out.slice(0, 5);
}

function captionFromClip(){
  const tr = (state.transcript || '').trim();
  const scenes = (state.spec && state.spec.scenes) || [];
  const sceneText = scenes.map(x => x.text).filter(Boolean).join(' ');
  const base = tr || sceneText;
  if (!base) return null;
  // الكلام اللي طالع من الصوت مفيش فيه نقط، فبنقسّمه لسطور قصيرة بنفسه
  const ws = base.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const DANGLE = /^(في|فى|من|على|علي|عن|مع|بعد|قبل|بين|عند|حتى|خلال|أو|او|و|ثم|لكن|أن|ان|إن|اللي|الذي|التي|زي|زى|عشان|علشان|غير|كل|بعض|أي|اي)$/;
  const chunk = (from, want) => {
    let n = Math.min(want, ws.length - from);
    const clean = w => !DANGLE.test(String(w || '').replace(/[^\u0621-\u064A\w]/g, ''));
    while (n > 2 && !clean(ws[from + n - 1]) && from + n < ws.length && n < want + 3) n++;
    return ws.slice(from, from + n).join(' ');
  };
  const hook = chunk(0, 6);
  const l2 = ws.length > 7 ? chunk(hook.split(' ').length, 8) : '';
  const used = hook.split(' ').length + (l2 ? l2.split(' ').length : 0);
  const l3 = ws.length > used + 2 ? chunk(used, 8) : '';
  const tags = pickTags(base);
  const lines = [hook];
  if (l2) lines.push(l2);
  if (l3) lines.push(l3);
  if (tags.length) lines.push('', tags.join(' '));
  return { text: lines.join('\n'), hook, tags };
}
const capBtn = $('caption-btn');
if (capBtn) capBtn.addEventListener('click', async () => {
  const msg = $('caption-msg'), out = $('caption-out'), tx = $('caption-text');
  capBtn.disabled = true;
  msg.className = 'msg'; msg.textContent = 'بقرا كلام المقطع وأكتب الكابشن…';
  try {
    await new Promise(r => setTimeout(r, 30));
    const c = captionFromClip();
    if (!c) throw new Error('لسه مفيش كلام في المقطع. ارفع الفيديو الأول.');
    tx.textContent = c.text;
    out.hidden = false;
    msg.textContent = 'الكابشن من كلام المقطع نفسه. تقدر تعدّله قبل ما تنشره.';
  } catch (e) {
    msg.className = 'msg err';
    msg.textContent = e && e.message ? e.message : 'مش قادر أكتب الكابشن.';
  } finally { capBtn.disabled = false; }
});
const capCopy = $('caption-copy');
if (capCopy) capCopy.addEventListener('click', async () => {
  const t = $('caption-text').textContent || '';
  try { await navigator.clipboard.writeText(t); $('caption-msg').textContent = 'اتنسخ. جاهز للصق.'; }
  catch (e) { $('caption-msg').textContent = 'حدّد النص وانسخه بإيدك.'; }
});

const COVER_SERVICE = 'https://laqta-proxy.meshokomsan1999.workers.dev';
/* بنطلب صورة من الخدمة. أي فشل أو تأخير = null، والغلاف المرسوم بيكمّل. */
async function aiCoverImage(){
  try {
    const topic = [state.transcript || '', (state.spec && state.spec.meta && state.spec.meta.title) || '']
      .join(' ').replace(/\s+/g, ' ').trim().slice(0, 180);
    if (!topic) return null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25000);
    let res = null;
    try {
      res = await fetch(COVER_SERVICE + '/api/cover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-laqta-device': deviceId() },
        signal: ctrl.signal,
        body: JSON.stringify({ topic }),
      });
    } finally { clearTimeout(timer); }
    if (!res || !res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data || !data.ok || !data.image) return null;
    return await new Promise(r => { const im = new Image(); im.onload = () => r(im); im.onerror = () => r(null); im.src = data.image; });
  } catch (e) { return null; }
}

/* صورة الغلاف: بنصوّر إطار من الفيديو نفسه ونبني عليه غلاف بمقاس الريل،
   بنفس هوية القالب — من غير أي خدمة توليد صور مدفوعة. */
const coverBtn = $('cover-btn');
if (coverBtn) coverBtn.addEventListener('click', async () => {
  const msg = $('cover-msg'), out = $('cover-out');
  if (!state.spec) { msg.className = 'msg err'; msg.textContent = 'مفيش ريل لسه.'; return; }
  coverBtn.disabled = true;
  msg.className = 'msg'; msg.textContent = 'بجهّز صورة الغلاف…';
  try {
    await ensureFonts();
    /* بنجرّب صورة مولّدة من الخدمة الأول (حصة يومية مجانية).
       لو خلصت الحصة أو الخدمة مش متاحة، بنكمّل بالغلاف المرسوم من إطار الفيديو —
       من غير أي رسالة عن حصص أو حدود في الواجهة. */
    const aiImg = await aiCoverImage();
    const cw = 1080, ch = 1350;
    const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
    const c = cv.getContext('2d');
    const th = state.spec.theme || {};
    const bgc = th.bg || '#02462E', ink = th.ink || '#F6F1E4', acc = th.accent || '#FEC700';
    c.fillStyle = bgc; c.fillRect(0, 0, cw, ch);
    if (aiImg) {
      // صورة مولّدة: بنغطّي بيها الغلاف كله وبعدين نكتب العنوان فوقها
      const s2 = Math.max(cw / aiImg.width, (ch * 0.72) / aiImg.height);
      const dw2 = aiImg.width * s2, dh2 = aiImg.height * s2;
      try { c.drawImage(aiImg, (cw - dw2) / 2, Math.min(0, (ch * 0.72 - dh2) / 2), dw2, dh2); } catch (e) {}
      const g2 = c.createLinearGradient(0, ch * 0.34, 0, ch * 0.68);
      g2.addColorStop(0, 'rgba(0,0,0,0)'); g2.addColorStop(1, hexA(bgc, .96));
      c.fillStyle = g2; c.fillRect(0, ch * 0.34, cw, ch * 0.34);
    }
    // إطار من الفيديو (لو موجود) في نص الغلاف
    if (!aiImg && state.video && state.video.videoWidth) {
      const v = state.video, dur = isFinite(v.duration) ? v.duration : 0;
      const at = Math.min(Math.max(0.2, dur * 0.35), Math.max(0.2, dur - 0.2));
      try { v.currentTime = (Number(state.spec.footage && state.spec.footage.start) || 0) + at; } catch (e) {}
      await new Promise(r => {
        let done = false;
        const fin = () => { if (!done) { done = true; r(); } };
        if (typeof v.requestVideoFrameCallback === 'function') v.requestVideoFrameCallback(fin);
        setTimeout(fin, 700);
      });
      const vw = v.videoWidth, vh = v.videoHeight;
      const s = Math.max(cw / vw, (ch * 0.62) / vh);
      const dw = vw * s, dh = vh * s;
      c.save(); c.beginPath(); c.rect(0, 0, cw, ch * 0.62); c.clip();
      try { c.drawImage(v, (cw - dw) / 2, (ch * 0.62 - dh) / 2, dw, dh); } catch (e) {}
      c.restore();
      const g = c.createLinearGradient(0, ch * 0.3, 0, ch * 0.66);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, hexA(bgc, 1));
      c.fillStyle = g; c.fillRect(0, ch * 0.3, cw, ch * 0.36);
    }
    /* العنوان هو البطل: بلوك وسط الإطار، كبير، والأصفر بيبني التركيب مش بيزوقه.
       الغلاف: شريط أصفر رفيع فوق، العنوان في وسط الإطار، سطر صغير تحته. */
    const MARGIN = 88, maxW = cw - MARGIN * 2;
    const title = (state.spec.meta && state.spec.meta.title) || (state.spec.scenes[0] && state.spec.scenes[0].text) || 'ريل جديد';
    c.direction = 'rtl';
    const words = String(title).split(/\s+/).filter(Boolean);
    const layoutTitle = () => {
      for (let size = 148; size >= 56; size -= 4) {
        c.font = '800 ' + size + 'px Changa, sans-serif';
        const out = []; let line = '';
        for (const w of words) {
          const t2 = line ? line + ' ' + w : w;
          if (c.measureText(t2).width > maxW && line) { out.push(line); line = w; } else line = t2;
        }
        if (line) out.push(line);
        if (out.length <= 4) return { size, lines: out };
      }
      return { size: 64, lines: [words.slice(0, 8).join(' ')] };
    };
    const panelTop = ch * 0.52;
    const areaTop = panelTop + 78, areaH = ch - areaTop - 150;
    // بنختار أكبر حجم يدخل كله جوّه اللوحة — العنوان بيملك الإطار من غير ما يطلع بره
    let L = null;
    for (let size = 148; size >= 54; size -= 4) {
      c.font = '800 ' + size + 'px Changa, sans-serif';
      const out = []; let line = '';
      for (const w of words) {
        const t2 = line ? line + ' ' + w : w;
        if (c.measureText(t2).width > maxW && line) { out.push(line); line = w; } else line = t2;
      }
      if (line) out.push(line);
      if (out.length <= 3 && out.length * size * 1.12 <= areaH) { L = { size, lines: out }; break; }
    }
    if (!L) L = { size: 54, lines: [words.slice(0, 7).join(' ')] };
    /* لوحة لون صلبة تحت الصورة: النص عليها دايمًا مقروء، والتركيب واضح */
    c.fillStyle = bgc; c.fillRect(0, panelTop, cw, ch - panelTop);
    c.fillStyle = acc; c.fillRect(0, panelTop, cw, 14);
    const lh = L.size * 1.12;
    const blockH = L.lines.length * lh;
    const topY = areaTop + Math.max(0, (areaH - blockH) / 2);
    c.textAlign = 'center'; c.textBaseline = 'top';
    c.font = '800 ' + L.size + 'px Changa, sans-serif';
    c.fillStyle = ink;
    L.lines.forEach((line, i) => c.fillText(line, cw / 2, topY + i * lh));
    // سطر صغير بلون الأكسنت تحت البلوك
    c.font = '600 36px "IBM Plex Sans Arabic", sans-serif';
    c.fillStyle = acc;
    c.fillText('ريل جاهز للنشر', cw / 2, ch - 92);
    const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
    if (!blob) throw new Error('مش قادر أعمل الصورة.');
    const url = URL.createObjectURL(blob);
    out.innerHTML = '';
    const img = document.createElement('img'); img.src = url; img.alt = 'صورة الغلاف';
    const a = document.createElement('a'); a.href = url; a.download = 'laqta-cover.png'; a.textContent = 'نزّل صورة الغلاف'; a.className = 'btn ghost';
    out.appendChild(img); out.appendChild(a);
    out.hidden = false;
    msg.textContent = aiImg
      ? 'صورة الغلاف جاهزة 1080×1350 من موضوع الفيديو.'
      : 'صورة الغلاف جاهزة 1080×1350 من إطار الفيديو.';
  } catch (e) {
    msg.className = 'msg err';
    msg.textContent = e && e.message ? e.message : 'مش قادر أعمل صورة الغلاف.';
  } finally { coverBtn.disabled = false; }
});

/* ───────── تنضيف الصوت ───────── */
$('clean-audio').addEventListener('click', async () => {
  const btn = $('clean-audio'), msg = $('clean-msg');
  if (!state.spec) return;
  btn.disabled = true;
  msg.className = 'msg';
  msg.textContent = 'بنشيل الضوضاء… سيب الصفحة مفتوحة.';
  SL.start('بنشيل الضوضاء…');
  try {
    const src = await clipMono(true);          // الأصل دايمًا
    if (!src) throw new Error('مش قادر أقرا صوت المقطع.');
    SL.set(0.04, 'بنشيل الضوضاء…');
    const before = noiseFloorDb(src.pcm, src.sr);
    const clean = denoise(src.pcm, src.sr, 1.3, p => SL.set(0.04 + 0.86 * p, 'بنشيل الضوضاء…'));
    const after = noiseFloorDb(clean, src.sr);
    state.audioClean = { pcm: clean, sr: src.sr, before, after };
    state.cleanBase = true;
    $('clean-undo').hidden = false;
    msg.className = 'msg';
    state.cleanStats = { before, after };
    const drop = before - after;
    msg.textContent = drop >= 6
      ? 'الصوت بقى أنضف: ضوضاء الخلفية اختفت تقريبًا، وصوتك زي ما هو.'
      : 'الصوت اتنضّف شوية. المقطع ده أصلاً مفيهوش ضوضاء كتير.';
    SL.set(0.95, 'بنعيد بناء الريل…');
    await rebuildReel();
    await SL.end();
  } catch (e) {
    msg.className = 'msg err';
    msg.textContent = e && e.message ? e.message : 'مش قادر أنضّف الصوت.';
  } finally { btn.disabled = false; await SL.end(); }
});

$('clean-undo').addEventListener('click', async () => {
  state.audioClean = null;
  $('clean-undo').hidden = true;
  $('clean-msg').textContent = 'رجّعنا الصوت الأصلي.';
  await rebuildReel();
});

/* بنلزّق بداية ونهاية كل كابشن على الكلام الحقيقي في الصوت المقصوص،
   عشان العنوان يظهر مع أول كلمة بالظبط مش قبلها بكتير. */
function snapScenesToAudio(spec, pcm, sr){
  if (!pcm || !pcm.length) return;
  const step = 0.02, win = Math.round(step * sr);
  const n = Math.floor(pcm.length / win);
  if (!n) return;
  const rms = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = 0; j < win; j++) { const v = pcm[i * win + j]; sum += v * v; }
    rms[i] = Math.sqrt(sum / win);
  }
  const sorted = Array.from(rms).sort((a, b) => a - b);
  const floor = sorted[Math.floor(n * 0.2)] || 0.0005;
  const loud = sorted[Math.floor(n * 0.92)] || 0.02;
  const thr = Math.max(floor * 3, loud * 0.10);
  const active = i => i >= 0 && i < n && rms[i] > thr;
  spec.scenes.forEach(sc => {
    const lo = Math.max(0, Math.round((sc.t0 - 0.25) / step));
    const hi = Math.min(n - 1, Math.round((sc.t1 + 0.25) / step));
    let a = Math.max(lo, Math.round(sc.t0 / step));
    let b = Math.min(hi, Math.round(sc.t1 / step));
    while (a < hi && !active(a)) a++;
    while (b > lo && !active(b)) b--;
    if (a < b) { sc.t0 = +(a * step).toFixed(3); sc.t1 = +(Math.min(n - 1, b + 1) * step).toFixed(3); }
  });
  // من غير فجوات: كل مشهد بيوصل لبداية اللي بعده، والأخير للنهاية
  for (let i = 0; i < spec.scenes.length - 1; i++) spec.scenes[i].t1 = spec.scenes[i + 1].t0;
  if (spec.scenes.length) spec.scenes[spec.scenes.length - 1].t1 = +spec.meta.duration.toFixed(3);
}

/* بعد أي تغيير في الصوت: نقص السكتات من الأول، وبعدين نبني الكابشن من الزمن المقصوص */
async function rebuildReel(onProg){
  if (!state.spec || !state.clipAudio || !state.speechSegs) return;
  const sr = state.clipAudio.buf.sampleRate;
  const total = state.clipAudio.buf.duration;
  const baseBuf = state.clipAudio.buf;
  const opts = silenceOpts();
  let segs = state.speechSegs;
  const c = buildCut(baseBuf, sr, state.speechSegs, total, opts, onProg);
  if (c) {
    if (state.audioClean) {
      // القص على الصوت المنضّف
      const keptPcm = cutPcm(state.audioClean.pcm, sr, c.kept);
      state.clipCut = { pcm: keptPcm, sr, kept: c.kept, saved: c.saved };
    } else {
      state.clipCut = { pcm: c.pcm, sr, kept: c.kept, saved: c.saved };
    }
    state.cutInfo = c;
    segs = mapSegsToCut(state.speechSegs, c.kept);
  } else {
    state.clipCut = null; state.cutInfo = null;
  }
  state.spec = specFromSpeech(segs.length ? segs : state.speechSegs, { mood: state.mood, maxWords: 7, minScene: 0.6 });
  state.spec.footage.src = 'upload';
  state.spec.meta.duration = c ? +c.out.toFixed(3) : +total.toFixed(3);
  if (c) state.spec.footage.cuts = c.kept;
  snapScenesToAudio(state.spec, state.clipCut ? state.clipCut.pcm : null, sr);
  lockVoiceForUpload(true);
  renderSpec();
  if ($('t-all')) $('t-all').textContent = state.spec.meta.duration.toFixed(1);
  seekPreviewTo(Math.min(state.t, state.spec.meta.duration - 0.1));
  drawAt(state.t);
  renderTemplates();
  if (c && $('silence-msg')) $('silence-msg').textContent = 'قصّينا ' + c.saved.toFixed(1) + ' ثانية سكتة. الريل بقى ' + c.out.toFixed(1) + ' ثانية.';
}

$('cut-silence').addEventListener('click', async () => {
  const btn = $('cut-silence'), msg = $('silence-msg');
  if (!state.spec) return;
  btn.disabled = true;
  msg.className = 'msg';
  msg.textContent = 'بسمع المقطع وبشوف السكتات…';
  SL.start('بسمع المقطع وبشوف السكتات…');
  try {
    if (!state.clipAudio) {
      const src = await clipMono();
      if (!src) throw new Error('مش قادر أقرا صوت المقطع.');
    }
    await rebuildReel(p => SL.set(0.05 + 0.85 * p, 'بسمع المقطع وبشوف السكتات…'));
    SL.set(0.95, 'بنعيد بناء الريل…');
    const c = state.cutInfo;
    if (!c || !c.cuts.length) msg.textContent = 'مفيش سكتات أطول من ' + silenceOpts().minPause + ' ثانية في المقطع.';
    else msg.textContent = 'قصّينا ' + c.saved.toFixed(1) + ' ثانية سكتة. الريل بقى ' + c.out.toFixed(1) + ' ثانية.';
    $('silence-undo').hidden = false;
    await SL.end();
  } catch (e) {
    msg.className = 'msg err';
    msg.textContent = e && e.message ? e.message : 'مش قادر أقص السكتات.';
  } finally { btn.disabled = false; await SL.end(); }
});

$('silence-undo').addEventListener('click', () => {
  if (!state.silenceBase) return;
  state.spec.scenes = JSON.parse(JSON.stringify(state.silenceBase.scenes));
  state.spec.meta.duration = state.silenceBase.duration;
  state.spec.footage.cuts = null;
  state.clipCut = null;
  state.silenceBase = null;
  $('silence-undo').hidden = true;
  $('silence-msg').textContent = 'رجّعنا المقطع زي ما كان.';
  renderSpec(); drawAt(0.35);
  $('t-all').textContent = state.spec.meta.duration.toFixed(1);
});

/* الصفحة لما ترجع من الخلفية الكانفس بيتفضّى على أندرويد، فبنعيد الرسم */
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.spec) { ensureFonts().then(() => drawAt(state.t)); }
});
window.addEventListener('pageshow', () => { if (state.spec) ensureFonts().then(() => drawAt(state.t)); });
window.addEventListener('resize', () => { if (state.spec) drawAt(state.t); });

const exportSilent = $('export-silent');
if (exportSilent) exportSilent.addEventListener('click', () => {
  if ($('voice-on')) $('voice-on').checked = false;
  if ($('voice-note')) $('voice-note').textContent = 'الريل هينزل من غير صوت.';
  exportSilent.hidden = true;
  const ex = $('export'); if (ex && !ex.disabled) ex.click();
});

/* الموسيقى والمؤثرات بتتخلط على الصوت النهائي قبل الترميز — لو الاتنين مقفولين، الصوت زي ما هو */
function withSoundtrack(pcm, sr){
  try {
    if (!pcm || !pcm.length) return pcm;
    const musicOn = !($('music-on') && $('music-on').value === '0');
    const sfxOn = !($('sfx-on') && $('sfx-on').value === '0');
    if (!musicOn && !sfxOn) return pcm;
    return mixSoundtrack(pcm, sr, state.spec, { music: musicOn, sfx: sfxOn });
  } catch (e) { return pcm; }
}

$('export').addEventListener('click', async () => {
  if (!state.spec || state.busy) return;
  state.busy = true;
  stop();
  const btn = $('export');
  btn.disabled = true;
  $('progress').hidden = false;
  $('export-msg').className = 'msg';
  $('export-msg').textContent = 'بنجهّز الريل… سيب الصفحة مفتوحة.';
  $('export-out').innerHTML = '';
  SL.start('بنجهّز الريل…');
  try {
    await ensureFonts();
    if (state.footageBroken) {
      $('export-msg').className = 'msg err';
      $('export-msg').textContent = 'الفيديو اللي رفعته مش مقروء في المتصفح ده، فمش هينفع ننزّل ريل بيه. حوّله MP4 (H.264) أو ارفع مقطع تاني.';
      state.busy = false; btn.disabled = false; $('progress').hidden = true;
      return;
    }
    if (state.video && state.spec && state.spec.footage.src === 'upload') {
      if (!videoHasFrame(state.video)) {
        $('export-msg').className = 'msg err';
        $('export-msg').textContent = 'الفيديو اللي رفعته مش ظاهر في المتصفح، فالريل هينزل من غير فيديو. جرّب MP4 (H.264) أو ارفعه تاني.';
      }
    }
    if (state.video) { try { state.video.pause(); } catch (e) {} }

    let audio = null;
    let audioWhy = '';
    const uploadMode = !!(state.video && state.spec && state.spec.footage.src === 'upload');
    if (uploadMode && state.clipCut && state.clipCut.pcm) {
      try {
        audio = await encodeTrack(withSoundtrack(state.clipCut.pcm, state.clipCut.sr), state.clipCut.sr);
        if (!audio) audioWhy = 'ترميز الصوت فشل بعد القص';
      } catch (e) { audioWhy = 'خطأ في صوت القص: ' + (e && e.message ? e.message : e); }
      state.audioDiag = { uploadMode, source: 'cut', why: audioWhy || 'ok', got: !!audio, codec: audio ? audio.codec : null, rate: audio ? audio.sampleRate : null };
      if (!audio) $('export-msg').textContent = 'مش قادر أستخدم صوت المقطع، الريل هينزل صامت.';
    } else if (uploadMode && state.clipAudio && state.clipAudio.buf) {
      // الصوت من الملف نفسه، مقصوص بالظبط على نفس اللحظة اللي بتبدأ منها الصورة
      try {
        const src = state.clipAudio.buf, sr = src.sampleRate;
        const start = Math.max(0, Number(state.spec.footage.start) || 0);
        const dur = Math.max(0.2, state.spec.meta.duration || 0);
        const from = Math.min(src.length, Math.round(start * sr));
        const to = Math.min(src.length, Math.round((start + dur) * sr));
        const n = Math.max(0, to - from);
        if (n > 0) {
          const mono = new Float32Array(n);
          const ch = src.numberOfChannels;
          for (let c = 0; c < ch; c++) {
            const d = src.getChannelData(c);
            for (let i = 0; i < n; i++) mono[i] += d[from + i] / ch;
          }
          audio = await encodeTrack(mono, sr);
          if (!audio) audioWhy = 'ترميز الصوت فشل (معدل ' + sr + ')';
        } else audioWhy = 'المقطع أقصر من طول الريل';
      } catch (e) { audioWhy = 'خطأ في قص الصوت: ' + (e && e.message ? e.message : e); }
      state.audioDiag = { uploadMode, source: 'file', why: audioWhy || 'ok', got: !!audio, codec: audio ? audio.codec : null, rate: audio ? audio.sampleRate : null };
      if (!audio) $('export-msg').textContent = 'مش قادر أستخدم صوت الفيديو، الريل هينزل صامت.';
    } else if (uploadMode) {
      $('export-msg').textContent = 'بسجّل صوت الفيديو…';
      try {
        const cap = await captureFromVideoElement(state.video, p => { $('bar').style.width = Math.round(p * 100) + '%'; }, state.spec.footage.start || 0);
        if (cap && cap.pcm && cap.pcm.length) {
          // نقصّ الصوت على طول الريل بالظبط عشان الصورة والصوت يخلصوا مع بعض
          const want = Math.round((state.spec.meta.duration + 0.05) * cap.sr);
          const pcm2 = cap.pcm.length > want ? cap.pcm.subarray(0, want) : cap.pcm;
          audio = await encodeTrack(pcm2, cap.sr);
          if (!audio) audioWhy = 'ترميز الصوت فشل (معدل ' + cap.sr + ')';
          else audioWhy = '';
        } else {
          audioWhy = 'مسجّلش صوت من الفيديو';
        }
        if (!audio) $('export-msg').textContent = 'مش لاقي صوت في الفيديو ده، الريل هينزل صامت.';
      } catch (e) { audioWhy = 'خطأ في قراءة الصوت: ' + (e && e.message ? e.message : e); }
      if (!audio && state.clipFile) {
        try {
          const pr = await audioProbeLine(state.clipFile);
          if (pr.line) audioWhy += ' — الصوت اللي في الملف: ' + pr.line;
        } catch (e) {}
      }
      state.audioDiag = { uploadMode, why: audioWhy || 'ok', got: !!audio, codec: audio ? audio.codec : null, rate: audio ? audio.sampleRate : null };
    } else if (voiceOn && voiceOn.checked && state.spec) {
      while (state.voiceBusy) {
        $('export-msg').textContent = 'بستنى الصوت يخلص…';
        await new Promise(r => setTimeout(r, 400));
      }
      if (!state.voice || state.voiceStale) {
        $('export-msg').textContent = 'بجهّز الصوت…';
        const ok = await makeVoice(true);
        if (!ok) {
          // مفيش تنزيل صامت من غير ما العميل يختار
          const why = state.voiceError || 'الصوت مش جاهز دلوقتي.';
          $('export-msg').className = 'msg err';
          $('export-msg').textContent = why + ' الريل مش هينزل من غير صوت لوحده — لو عايز، اضغط «نزّل من غير صوت».';
          if ($('export-silent')) $('export-silent').hidden = false;
          state.busy = false; btn.disabled = false; $('progress').hidden = true;
          await SL.end();
          return;
        }
      }
      if (state.voice) {
        audio = await encodeTrack(withSoundtrack(state.voice, 24000), 24000);
        if (!audio) $('export-msg').textContent = 'المتصفح ده مش بيدعم تسجيل الصوت، فهننزّل من غير صوت.';
      }
    }

    const res = await exportVideo(state.spec, { video: state.paintAt ? null : state.video, paintAt: state.paintAt || null, frameCanvas: state.paintAt ? state.video : null, audio, audioPcm: state.voice, audioSampleRate: 24000, cuts: state.spec.footage && state.spec.footage.cuts || null }, {
      onProgress: (f, label) => {
        $('bar').style.width = Math.round(f * 100) + '%';
        /* سطر الفك بيبان مع التصدير: القراءة من الفيديو بتشتغل، مش واقف */
        const dec = state.paintAt && state.decodeDur
          ? ' · فك الفيديو ' + (state.decodeAt || 0).toFixed(1) + ' من ' + state.decodeDur.toFixed(1) + ' ث'
          : '';
        $('export-msg').textContent = label + dec + ' — ' + Math.round(f * 100) + '%';
        SL.set(f, 'بنجهّز الريل…' + dec);
      },
    });
    const name = 'laqta-' + (state.spec.meta.title || 'reel').replace(/[^\u0621-\u064A0-9A-Za-z]+/g, '-').slice(0, 30) + '.' + res.ext;
    download(res.blob, name);
    const mb = (res.blob.size / 1048576).toFixed(1);
    $('export-msg').className = 'msg';
    const noSound = !res.audio;
    const oddCodec = !!(audio && audio.codec && audio.codec !== 'aac');
    $('export-msg').className = 'msg' + (noSound && uploadMode ? ' err' : '');
    $('export-msg').textContent = `الريل جاهز (${mb} ميجا)${res.audio ? ' بالصوت' : ''}. لو مش نزل لوحده، اضغط الزرار تحت.`
      + (noSound && uploadMode ? ' — بس نزل من غير صوت: ' + (audioWhy || 'المتصفح مش قادر يقرا صوت الفيديو ده') + '. جرّب مقطع MP4 (H.264 + AAC).' : '')
      + (oddCodec ? ' — الصوت اتسجل بصيغة ' + audio.codec + ' لأن المتصفح ده مش بيدعم AAC. لو الملف مش بيشتغل بصوت على تليفونك، ده السبب.' : '');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(res.blob);
    a.download = name;
    a.textContent = '⬇ نزّل الريل تاني';
    a.className = 'btn primary';
    $('export-out').appendChild(a);
  } catch (e) {
    $('export-msg').className = 'msg err';
    $('export-msg').textContent = 'التحميل وقف: ' + (e && e.message ? e.message : e);
  } finally {
    state.busy = false;
    btn.disabled = false;
    $('progress').hidden = true;
    $('bar').style.width = '0';
    if (state.spec) drawAt(state.t);
  }
});



/* ───────── إقلاع ───────── */
(async function boot(){
  await ensureFonts();
  // لو المتصفح أعاد تحميل الصفحة (بيحصل على الموبايل مع فيديو كبير) نرجّع آخر شغل
  try {
    const raw = localStorage.getItem(LS_LAST);
    if (raw) {
      const saved = JSON.parse(raw);
      if (saved && typeof saved.script === 'string' && saved.script.trim() && !$('script').value) {
        $('script').value = saved.script;
        if (saved.spec && Array.isArray(saved.spec.scenes) && saved.spec.scenes.length) {
          try { state.spec = validateSpec(saved.spec); renderSpec(); } catch (e) { state.spec = null; }
        }
        estDur();
      }
    }
  } catch (e) {}
  fontsReady = true;
  try { state.themeId = (JSON.parse(localStorage.getItem(LS_LAST) || '{}').themeId) || 'laqta'; } catch (e) { state.themeId = 'laqta'; }
  estDur();
  deviceId();
  if (!supportsWebCodecs() && $('render-lead')) {
    $('render-lead').textContent = 'متصفحك قديم شوية، هينزّل الملف بصيغة WebM. افتح الصفحة في Chrome أو Safari حديث لملف MP4.';
  }
  setSection('video');
  // مثال جاهز في أول تحميل
  if (!state.spec && !$('script').value) { /* المستخدم يكتب */ }
})();

window.LAQTA = { state, parseScript, applyCommand, normalize, drawAt, go, exportPNG, renderTemplates, attachVisuals: attachSceneVisuals, renderSpec, measurePreviewAt, choosePreviewSize };
