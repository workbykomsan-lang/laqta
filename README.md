# لقطة (LAQTA)

سكريبت عربي → مواصفات موشن جرافيك → ريل 1080×1920 من المتصفح.

- الموقع: https://workbykomsan-lang.github.io/laqta/
- المواصفات هي العقد: نفس `spec.json` = نفس الفيديو.
- التصدير: WebCodecs + mp4-muxer، بدون سيرفر وبدون مفتاح في الصفحة.
- التحليل بالـ AI يمر على وسيط Cloudflare Worker (`laqta-worker.js`) بتوكن لكل عميل.

## الملفات

`index.html` · `styles.css` · `app.js` (الواجهة) · `spec.js` (المحلّل والمواصفات) · `render.js` (الرسم) · `exporter.js` (التصدير) · `llm.js` (عميل الوسيط) · `mp4-muxer.mjs` (MIT) · `laqta-worker.js` (الوسيط)
