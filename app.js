/* app.js — واجهة لقطة: سكريبت ← شات ← مواصفات ← ريل. */

import { parseScript, applyCommand, normalize, summarize, segment, words, VERSION } from './spec.js';
import { drawFrame, ensureFonts, W, H } from './render.js';
import { exportVideo, exportPNG, supportsWebCodecs } from './exporter.js';
import { analyzeWithModel, getConfig, saveConfig, clearConfig, hasToken, testConnection, validateSpec, DEFAULT_ENDPOINT } from './llm.js';

const $ = id => document.getElementById(id);
const state = {
  spec: null,
  mood: 'bold',
  pace: 2.6,
  video: null,
  t: 0,
  playing: false,
  busy: false,
  asked: { mood: false, foot: false },
};

/* ───────── تنقّل ───────── */
const panels = { script: 'panel-script', chat: 'panel-chat', spec: 'panel-spec', render: 'panel-render' };
function go(step){
  Object.entries(panels).forEach(([k, id]) => $(id).classList.toggle('is-on', k === step));
  document.querySelectorAll('.step').forEach(b => {
    b.classList.toggle('is-on', b.dataset.step === step);
    b.classList.toggle('is-done', b.dataset.step !== step);
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (step === 'render') { ensureFonts().then(() => drawAt(state.t)); }
}
document.querySelectorAll('.step').forEach(b => b.addEventListener('click', () => {
  if (!state.spec && b.dataset.step !== 'script') return toastChat('اكتب السكريبت الأول');
  go(b.dataset.step);
}));

/* ───────── سكريبت ───────── */
function estDur(){
  const n = words($('script').value).length;
  $('script-words').textContent = n;
  $('script-dur').textContent = Math.max(0, Math.round(n / state.pace * 10) / 10);
}
$('script').addEventListener('input', estDur);
$('pace').addEventListener('change', e => { state.pace = Number(e.target.value); estDur(); });
$('mood').addEventListener('change', e => { state.mood = e.target.value; });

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
  if (words(text).length < 3) return toastChat('اكتب سطرين على الأقل عشان أقدر أشتغل');
  go('chat');
  await analyze(text);
});

/* المحلّل: الموديل لو فيه مفتاح، وإلا (أو لو فشل) القواعد الثابتة */
async function analyze(text, opts = {}){
  const cfg = getConfig();
  const useModel = cfg.token && cfg.token.length >= 6;

  if (useModel) {
    const b = bubble('بقرا السكريبت بالذكاء الاصطناعي…');
    b.dataset.pending = '1';
    try {
      const res = await analyzeWithModel(text, { pace: state.pace, mood: state.mood });
      b.remove();
      state.spec = res.spec;
      renderSpec();
      bubble('الـ AI قرا السكريبت وقسّمه ' + res.spec.scenes.length + ' مشاهد على ' + Math.round(res.spec.meta.duration) + ' ثانية (' + res.provider + ' · ' + res.model + (res.cap ? ' · ' + res.used + '/' + res.cap + ' النهارده' : '') + ').');
      bubble('المشاهد بقت بفهمه للكلام مش بقاعدة عدّ الكلمات. عدّل براحتك أو قول لي.');
      chips(['جريء', 'نظيف', 'حماسي', 'خلي اللون برتقالي', 'شوف المواصفات']);
      return;
    } catch (e) {
      b.remove();
      bubble('التحليل بالـ AI ما اشتغلش: ' + (e && e.message ? e.message : e));
      bubble('رجعت للمحلّل الثابت (قواعد، بدون AI) عشان متقفش. راجع التوكن في الإعدادات لو المشكلة فيه.');
    }
  }

  try {
    state.spec = parseScript(text, { pace: state.pace, mood: state.mood });
  } catch (e) { return bubble('مش قادر أقرأ السكريبت: ' + e.message); }
  renderSpec();
  startChat(text, !useModel);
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
  bubble(`قريت السكريبت. طلعت ${s.scenes} مشاهد، المدة حوالي ${Math.round(s.duration)} ثانية، ${s.size} و${s.fps} إطار/ث.`);
  bubble('عملت أول نسخة من المواصفات: كل مشهد له مدة، نوع، خلفية، وكلمات مميزة بلون. المزاج اللي اخترته: ' + ({ bold: 'جريء', clean: 'نظيف', punch: 'حماسي' })[state.spec.motion.mood] + '.');
  bubble('تحب أظبط إيه؟');
  chips(['جريء', 'نظيف', 'حماسي', 'خلي اللون برتقالي', 'المدة 20 ثانية', 'خلفية سودة']);
  state.asked.mood = true;
}

function send(text){
  if (!state.spec) return;
  bubble(text, 'u');
  const res = applyCommand(state.spec, text, { pace: state.pace });
  if (res.repace) { state.pace = res.repace; $('pace').value = String(res.repace); estDur(); bubble(res.reply); return; }
  if (res.rebuilt) {
    // سكريبت جديد كامل
    try {
      state.spec = parseScript(text, { pace: state.pace, mood: state.mood });
      renderSpec();
      bubble(`تمام، بنيت من جديد: ${state.spec.scenes.length} مشاهد، ${Math.round(state.spec.meta.duration)} ثانية.`);
      chips(['جريء', 'نظيف', 'خلي اللون برتقالي', 'شوف المواصفات']);
    } catch (e) { bubble('مش قادر أبني من الكلام ده: ' + e.message); }
    return;
  }
  if (res.spec) { state.spec = res.spec; renderSpec(); }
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
$('chat-to-spec').addEventListener('click', () => { renderSpec(); go('spec'); });

/* ───────── مواصفات ───────── */
const TYPES = { hook: 'هوك', line: 'سطر', list: 'قائمة', stat: 'رقم', quote: 'اقتباس', cta: 'CTA' };
const BGS = { grid: 'شبكة', dots: 'نقط', rays: 'أشعة', solid: 'سادة' };

function renderSpec(){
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

$('copy-spec').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('spec-json').value); $('json-msg').textContent = 'اتنسخ ✓'; }
  catch (e) { $('json-msg').textContent = 'مش قادر أنسخ — اختار النص وانسخه يدوي'; }
  setTimeout(() => $('json-msg').textContent = '', 2500);
});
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

/* ───────── معاينة ───────── */
const stage = $('stage');
const sctx = stage.getContext('2d', { alpha: false });
let fontsReady = false;

function drawAt(t){
  if (!state.spec) return;
  const tt = Math.min(Math.max(0, t), Math.max(0, state.spec.meta.duration - 0.001));
  state.t = tt;
  drawFrame(sctx, state.spec, tt, { video: state.video });
  $('t-now').textContent = tt.toFixed(1);
  $('scrub').value = String(Math.round(tt * 1000));
}

let raf = 0, t0 = 0;
function play(){
  if (!state.spec) return;
  if (state.playing) { stop(); return; }
  state.playing = true;
  $('play').textContent = '❚❚';
  t0 = performance.now() - state.t * 1000;
  if (state.video) { try { state.video.currentTime = (Number(state.spec.footage.start) || 0); state.video.play(); } catch (e) {} }
  const loop = () => {
    if (!state.playing) return;
    let t = (performance.now() - t0) / 1000;
    if (t >= state.spec.meta.duration) { t = 0; t0 = performance.now(); if (state.video) try { state.video.currentTime = 0; } catch (e) {} }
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
$('play').addEventListener('click', play);
$('scrub').addEventListener('input', e => {
  stop();
  if (!state.spec) return;
  const t = Number(e.target.value) / 1000;
  if (state.video) { try { state.video.currentTime = (Number(state.spec.footage.start) || 0) + t; } catch (err) {} }
  drawAt(t);
});

/* ───────── فيديو المستخدم ───────── */
$('footage').addEventListener('change', async e => {
  const f = e.target.files[0];
  if (!f) return;
  const url = URL.createObjectURL(f);
  const v = document.createElement('video');
  v.src = url; v.muted = true; v.playsInline = true; v.preload = 'auto'; v.crossOrigin = 'anonymous';
  v.addEventListener('loadedmetadata', () => {
    state.video = v;
    if (state.spec) state.spec.footage.src = 'upload';
    $('footage-info').textContent = `تحمّل: ${f.name} — ${v.videoWidth}×${v.videoHeight}، ${v.duration.toFixed(1)} ث.`;
    $('footage-controls').hidden = false;
    drawAt(state.t);
  });
  v.addEventListener('error', () => { $('footage-info').textContent = 'المتصفح مش قادر يقرا الفيديو ده — جرّب MP4 (H.264).'; });
  v.load();
});
['f-layout', 'f-zoom', 'f-start', 'f-scope'].forEach(id => {
  $(id).addEventListener('input', () => {
    if (!state.spec) return;
    state.spec.footage.layout = $('f-layout').value;
    state.spec.footage.zoom = Number($('f-zoom').value);
    state.spec.footage.start = Number($('f-start').value) || 0;
    state.spec.footage.scope = $('f-scope').value;
    state.spec.footage.src = state.video ? 'upload' : 'none';
    if (state.video) { try { state.video.currentTime = state.spec.footage.start + state.t; } catch (e) {} }
    drawAt(state.t);
  });
});

/* ───────── إعدادات المفتاح ───────── */
function syncSettingsUI(){
  const cfg = getConfig();
  $('token').value = cfg.token;
  $('endpoint').value = cfg.endpoint || DEFAULT_ENDPOINT;
  const on = cfg.token && cfg.token.length >= 6;
  $('key-msg').textContent = on ? 'التوكن محفوظ على الجهاز — التحليل بالـ AI شغّال' : 'من غير توكن — المحلّل الثابت شغّال';
  $('key-msg').className = 'msg';
}
$('save-key').addEventListener('click', () => {
  const token = $('token').value.trim();
  const endpoint = $('endpoint').value.trim() || DEFAULT_ENDPOINT;
  if (token.length < 6) { $('key-msg').textContent = 'التوكن قصير أو فاضي'; $('key-msg').className = 'msg err'; return; }
  saveConfig({ token, endpoint });
  syncSettingsUI();
});
$('clear-key').addEventListener('click', () => {
  clearConfig();
  $('token').value = '';
  $('endpoint').value = DEFAULT_ENDPOINT;
  syncSettingsUI();
});
$('test-key').addEventListener('click', async () => {
  const cfg = getConfig();
  if (!cfg.token) { $('key-msg').textContent = 'احفظ التوكن الأول'; $('key-msg').className = 'msg err'; return; }
  $('key-msg').className = 'msg';
  $('key-msg').textContent = 'بختبر الاتصال…';
  try {
    const r = await testConnection();
    $('key-msg').textContent = 'الخدمة شغّالة' + (r.model ? ' (' + r.model + ')' : '');
  } catch (e) {
    $('key-msg').textContent = e.message;
    $('key-msg').className = 'msg err';
  }
});
$('model-again').addEventListener('click', () => {
  if (!state.spec) return toastChat('اكتب السكريبت الأول');
  const text = $('script').value.trim();
  if (!hasToken()) {
    bubble('مفيش توكن محفوظ. افتح «توكن الوصول» في خطوة السكريبت وحط التوكن بتاعك، وبعدها اضغط الزرار ده تاني.');
    return;
  }
  analyze(text);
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

$('export').addEventListener('click', async () => {
  if (!state.spec || state.busy) return;
  state.busy = true;
  stop();
  const btn = $('export');
  btn.disabled = true;
  $('progress').hidden = false;
  $('export-msg').className = 'msg';
  $('export-msg').textContent = 'بصدّر… سيب الصفحة مفتوحة.';
  $('export-out').innerHTML = '';
  try {
    await ensureFonts();
    if (state.video) { try { state.video.pause(); } catch (e) {} }
    const res = await exportVideo(state.spec, { video: state.video }, {
      onProgress: (f, label) => {
        $('bar').style.width = Math.round(f * 100) + '%';
        $('export-msg').textContent = label + ' — ' + Math.round(f * 100) + '%';
      },
    });
    const name = 'laqta-' + (state.spec.meta.title || 'reel').replace(/[^\u0621-\u064A0-9A-Za-z]+/g, '-').slice(0, 30) + '.' + res.ext;
    download(res.blob, name);
    const mb = (res.blob.size / 1048576).toFixed(1);
    $('export-msg').className = 'msg';
    $('export-msg').textContent = `جاهز: ${name} — ${res.frames} إطار، ${mb} ميجا، ${res.blob.type || res.ext}.`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(res.blob);
    a.download = name;
    a.textContent = '⬇ نزّل تاني';
    a.className = 'btn primary';
    $('export-out').appendChild(a);
  } catch (e) {
    $('export-msg').className = 'msg err';
    $('export-msg').textContent = 'التصدير وقف: ' + (e && e.message ? e.message : e);
  } finally {
    state.busy = false;
    btn.disabled = false;
    $('progress').hidden = true;
    $('bar').style.width = '0';
    if (state.spec) drawAt(state.t);
  }
});

$('export-png').addEventListener('click', async () => {
  if (!state.spec) return;
  await ensureFonts();
  const blob = await exportPNG(state.spec, state.t, { video: state.video });
  download(blob, 'laqta-frame.png');
});

/* ───────── إقلاع ───────── */
(async function boot(){
  await ensureFonts();
  fontsReady = true;
  estDur();
  syncSettingsUI();
  const wc = supportsWebCodecs();
  const note = $('export-note');
  if (!wc) {
    note.textContent = 'المتصفح ده مش بيدعم WebCodecs — التصدير هينزل WebM بجودة أقل. افتح الصفحة في Chrome أو Safari حديث لـ MP4 حقيقي.';
    note.style.color = '#FEC700';
  }
  // مثال جاهز في أول تحميل
  if (!state.spec && !$('script').value) { /* المستخدم يكتب */ }
})();

window.LAQTA = { state, parseScript, applyCommand, normalize, drawAt, go, exportPNG };
