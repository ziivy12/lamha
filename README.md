<div align="center">

<img src="public/icons/icon.svg" width="84" alt="">

# لمحة · Lamha

**وجّه كاميرا الجوال على ورقة الإجابة، وخذ الدرجة.**<br>
Point a phone at a bubble sheet and get the mark.

### [ziivy12.github.io/lamha](https://ziivy12.github.io/lamha/)

[![Test and deploy](https://github.com/ziivy12/lamha/actions/workflows/deploy.yml/badge.svg)](https://github.com/ziivy12/lamha/actions/workflows/deploy.yml)

<img src="docs/img/landing.png" width="860" alt="الصفحة الرئيسية وفيها ورقة إجابة مصحّحة">

</div>

<div dir="rtl">

## ما هي لمحة؟

موقع مجاني للمعلّمين يصحّح أوراق التظليل بالكاميرا. لا حساب، ولا تطبيق من المتجر، ولا جهاز خاص. التصحيح كله يجري داخل المتصفح، فلا تُرفع أوراق الطلاب إلى أي خادم.

1. **جهّز الاختبار:** العنوان، وعدد الأسئلة (حتى 100)، والصق أسماء الصف أو ارفع ملف Excel.
2. **اطبع:** ورقة باسم كل طالب، أو ورقة واحدة تُصوَّر على آلة النسخ. صفحة كاملة أو نصف صفحة، ونموذج واحد أو أربعة.
3. **صوّر:** وجّه الجوال على الأوراق واحدة بعد الأخرى، أو ارفع ملف PDF من ماسح المدرسة.
4. **راجع واستفد:** الإجابات غير الواضحة تُعرض عليك، ثم ترى تحليل كل سؤال وتصدّر الدرجات إلى Excel.

### ما الذي يميّزها؟

- **لا تخمّن.** التظليل الخفيف والمزدوج والممسوح يُعرض عليك مكبّراً، والقرار لك.
- **تفهم الورقة المجعّدة والمائلة** والتي نصفها في الظل.
- **تكشف المفتاح الخاطئ.** إذا اتفق أغلب الصف على إجابة تخالف المفتاح، تنبّهك.
- **الجوال يصوّر والحاسوب يستقبل.** امسح رمزاً فتظهر الدرجات على الحاسوب مباشرة، مشفّرة بينهما.
- **تعمل بلا إنترنت** بعد أول زيارة، بالعربية والإنجليزية، وبمظهر فاتح وداكن.

> [!IMPORTANT]
> اختُبر المحرك على أوراق وصور مولّدة بالحاسوب، لا على طابعات وكاميرات حقيقية بعد. جرّب ورقة واحدة من طابعتك قبل أول اختبار رسمي.

</div>

<div align="center">
<img src="docs/img/live.png" width="300" alt="التصحيح المباشر بكاميرا الجوال">
<img src="docs/img/analysis.png" width="560" alt="تحليل أسئلة الاختبار">
<br><sub>The phone picture is a simulated photograph; the marking on it is the app's own.</sub>
</div>

---

## In English

Lamha is a free optical mark reader for teachers that runs entirely in the browser. Print answer sheets on any printer, let students fill them in, then grade them with a phone camera, photos, or one PDF from the school scanner. You get marks, item analysis and an Excel file. Nothing is uploaded.

### How a sheet is read

There is no machine-learning model and no computer-vision library, about 1,300 lines of TypeScript in [`src/core`](src/core):

1. **Find the corners.** Adaptive thresholding and connected components pick out the four bullseyes at any rotation ([`vision.ts`](src/core/vision.ts)).
2. **Identify the sheet.** A homography from the corners leads to a data strip holding the test, student, form and layout. It carries a CRC and Reed–Solomon parity, so two damaged bytes are repaired ([`code.ts`](src/core/code.ts)).
3. **Follow the paper.** Small squares along the sheet are located and a thin-plate spline bends the grid to match curled paper ([`geometry.ts`](src/core/geometry.ts)). If those squares do not line up, the sheet is refused rather than misread.
4. **Measure ink, then decide.** Each bubble's coverage is measured against its own surroundings, and the threshold adapts to how heavily that student marks. Faint, double and half-erased marks go to the teacher ([`decide.ts`](src/core/decide.ts)).

The live camera averages several frames before accepting a sheet. The printer and the scanner share one layout function ([`layout.ts`](src/core/layout.ts)), so they cannot disagree.

### Accuracy

Measured on 2,400 **simulated** photographs of random sheets, 72,265 answers in all. A virtual camera adds perspective, curled paper, shadows, blur and noise.

| Condition | Sheets | Found in one frame | Answers | Read correctly | Sent to review | Read wrongly | Median time |
|---|---|---|---|---|---|---|---|
| Good light, held roughly level | 600 | 100% | 18,225 | 98.178% | 1.822% | 0 (0%) | 51 ms |
| Classroom: tilt, shadow, curled paper | 600 | 100% | 17,780 | 98.183% | 1.817% | 0 (0%) | 47 ms |
| Hard: steep tilt, dark shadow, strong curl, blur | 600 | 99% | 18,290 | 97.939% | 2.061% | 0 (0%) | 52 ms |
| Ticks and crosses instead of filled circles | 600 | 100% | 17,970 | 96.433% | 3.561% | 1 (0.006%) | 44 ms |

- About 2% of the answers are double-marked on purpose, and those should go to review. That is most of the "sent to review" column.
- "Read wrongly" means a wrong answer that was accepted without asking. It happened once, on a sheet marked with crosses.
- Only framings with all four corners in view are counted. The app asks for the corners when one is cut off.
- The time is for one frame on a computer, not a phone.

These numbers say the engine is sound. They do not replace trying one sheet from your own printer. Repeat them with `npm run bench`; the code is in [`tests/bench`](tests/bench).

### Privacy

Tests, results and pictures live in the browser's IndexedDB. When a phone is linked to a computer, messages pass through a public relay ([Supabase Realtime](https://supabase.com/docs/guides/realtime)) encrypted end to end with AES-GCM. The key travels only in the QR code, after the `#`, which browsers never send to a server. The relay stores nothing.

### Development

```sh
npm install
npm run dev       # local server
npm test          # engine and data tests
npm run bench     # accuracy benchmark, takes a while
npm run build && npm run e2e
```

The end-to-end tests photograph the pages the app prints, fill in the bubbles, feed them back as a PDF, a photo and a fake camera, and check every mark. Pushing to `main` runs everything and deploys to GitHub Pages.

Built with [Preact](https://preactjs.com), [Vite](https://vite.dev), [fflate](https://github.com/101arrowz/fflate), [PDF.js](https://mozilla.github.io/pdf.js/) and [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator).

### Licence

The code is under the [MIT licence](LICENSE). Two things are not covered by it: the icons, adapted from [Solar](https://www.figma.com/community/file/1166831539721848736) by 480 Design (CC BY 4.0), and the [Thmanyah typeface](https://font.thmanyah.com), which has its own terms.
