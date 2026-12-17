// Сборка в автономный HTML (формулы KaTeX пререндерены, SVG и шрифты встроены).
//   lectures/lecNN/lecNN.md                       -> html/lecNN.html    (одна лекция)
//   lectures/<серия>/index.md + <серия>/lecNN/lecNN.md -> html/<серия>.html (вся серия одной страницей с оглавлением)
//   quizzes/quizNN.md                             -> html/quizzes/quizNN.html (материалы к летучкам)
//   quizzes/tests.md (с заголовком #)              -> html/quizzes/tests.html (ответы с оглавлением)
//   readings/book.md                              -> html/readings/book.html (книга с оглавлением)
// Запуск: node build.mjs [lectures/lec01/lec01.md | lectures/notes | quizzes/quiz01.md ...]  (без аргументов — всё)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { Marked } from 'marked';
import markedKatex from 'marked-katex-extension';
import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const katexDir = path.dirname(require.resolve('katex/package.json'));

// katex.min.css со шрифтами woff2, встроенными как data: URI
function katexCss() {
  const css = fs.readFileSync(path.join(katexDir, 'dist/katex.min.css'), 'utf8');
  return css
    .replace(/,url\(fonts\/[^)]+\.woff\)[^,;}]*|,url\(fonts\/[^)]+\.ttf\)[^,;}]*/g, '')
    .replace(/url\((fonts\/[^)]+\.woff2)\)/g, (_, f) =>
      `url(data:font/woff2;base64,${fs.readFileSync(path.join(katexDir, 'dist', f)).toString('base64')})`);
}

const STYLE = `
:root{--bg:#fbfaf7;--fg:#1f2937;--muted:#6b7280;--rule:#e5e2da;--accent:#2b59c3;--card:#f3f1ec}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#15171b;--fg:#e5e7eb;--muted:#9ca3af;--rule:#2d3139;--accent:#7aa2ff;--card:#1d2026}}
:root[data-theme="dark"]{--bg:#15171b;--fg:#e5e7eb;--muted:#9ca3af;--rule:#2d3139;--accent:#7aa2ff;--card:#1d2026}
body{background:var(--bg);color:var(--fg);font:17px/1.6 Georgia,"PT Serif","Times New Roman",serif;padding-inline:16px;padding-block:24px 64px}
main{max-width:720px;margin:0 auto}
h1{font-size:1.35em;line-height:1.3;margin:0 0 .3em}
h2{font-size:1.25em;margin:2em 0 .6em;padding-bottom:.25em;border-bottom:1px solid var(--rule)}
h3{font-size:1.05em;margin:1.6em 0 .4em}
h4{font-size:1em;margin:1.3em 0 .3em}
h2,h3,h4{scroll-margin-top:12px}
h1+p{color:var(--muted);margin-top:0}
a{color:var(--accent)}
hr{border:0;border-top:1px solid var(--rule);margin:2em 0}
ul,ol{padding-left:1.2em}
blockquote{margin:1em 0;padding:.6em .9em;background:var(--card);border-left:3px solid var(--accent);border-radius:4px}
blockquote p{margin:0}
.katex-display{overflow-x:auto;overflow-y:hidden;padding:.3em 0;margin:.8em 0}
.katex{font-size:1.08em}
@media (max-width:480px){.katex-display>.katex{font-size:.98em}}
figure{margin:1.2em 0;text-align:center}
figure svg{width:100%;max-width:420px;height:auto;color:var(--fg)}
figure svg .acc{stroke:var(--accent)}
figure svg .accf{fill:var(--accent)}
figcaption{font-size:.85em;color:var(--muted);margin-top:.3em}
.toc{background:var(--card);border-radius:8px;padding:.8em 1em;margin:1.5em 0 2.5em}
.toc>h2{margin:0 0 .4em;border:0;padding:0;font-size:1.1em}
.toc ol{margin:0;padding-left:1.4em}
.toc ul{margin:.2em 0 .5em;padding-left:1.1em;font-size:.92em}
.toc li{margin:.25em 0}
.toc a{text-decoration:none}
.toc summary{cursor:pointer}
.lecture+.lecture{margin-top:3em}
.totop{position:fixed;right:14px;bottom:calc(14px + env(safe-area-inset-bottom,0px));width:44px;height:44px;border-radius:22px;
  display:flex;align-items:center;justify-content:center;background:var(--card);color:var(--fg);border:1px solid var(--rule);
  text-decoration:none;font-size:20px;box-shadow:0 2px 8px rgb(0 0 0/.15)}
@page{size:A4;margin:18mm 16mm}
@media print{
  :root,:root[data-theme="dark"]{--bg:#fff;--fg:#111;--muted:#555;--rule:#ccc;--accent:#234b99;--card:#f5f5f5}
  body{margin:0;padding:0;font-size:11pt;background:#fff}
  main{max-width:none}
  h1,h2,h3,h4{break-after:avoid}
  p{orphans:3;widows:3}
  figure,.katex-display,blockquote{break-inside:avoid}
  .katex-display{overflow:visible}
  figure svg{max-width:95mm;max-height:160mm}
  .totop{display:none}
  .lecture+.lecture{break-before:page;margin-top:0}
  .reading{font-size:10.5pt;line-height:1.5}
  .reading .toc{font-size:10pt}
  .reading .lecture{break-before:page}
  .study .lecture+.lecture{break-before:auto;margin-top:2em}
  .study .answer{break-inside:avoid}
  a{text-decoration:none}
}
`;
const outputs = [];

// сколько раз каждый SVG уже встроен: при повторной вставке id внутри него нужно переименовать
const svgUses = new Map();

// marked для одного md: KaTeX, встраивание SVG относительно dir, id у заголовков (token.id)
function makeMarked(dir) {
  const marked = new Marked();
  // output: 'html' — без дублирующей MathML-разметки, иначе страница серии вдвое тяжелее
  marked.use(markedKatex({ throwOnError: true, nonStandard: true, output: 'html' }));
  marked.use({
    renderer: {
      heading(token) {
        const id = token.id ? ` id="${token.id}"` : '';
        return `<h${token.depth}${id}>${this.parser.parseInline(token.tokens)}</h${token.depth}>\n`;
      },
      // картинка .svg -> встроенный <figure> (цвета берутся из темы)
      image({ href, text }) {
        if (!href.endsWith('.svg')) return false;
        const file = path.resolve(dir, href);
        // ключ — имя файла: один рисунок может лежать копиями в fig/ разных лекций серии
        const n = (svgUses.get(path.basename(file)) ?? 0) + 1;
        svgUses.set(path.basename(file), n);
        let svg = fs.readFileSync(file, 'utf8')
          .replace(/<!--[\s\S]*?-->/g, '')
          .replace(/ color="[^"]*"/, '')
          .replace('<svg ', `<svg role="img" aria-label="${text}" `);
        if (n > 1) svg = svg.replace(/id="([^"]+)"/g, `id="$1-${n}"`).replace(/url\(#([^)]+)\)/g, `url(#$1-${n})`);
        return `<figure>${svg}<figcaption>${text}</figcaption></figure>`;
      },
      // абзац из одной картинки не оборачиваем в <p>
      paragraph({ tokens }) {
        const html = this.parser.parseInline(tokens);
        return html.startsWith('<figure>') ? html + '\n' : `<p>${html}</p>\n`;
      },
    },
  });
  return marked;
}

function write(name, title, body, outDir = 'html') {
  const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${katexCss()}${STYLE}</style>
</head><body><main>
${body}</main></body></html>
`;
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, `${name}.html`);
  fs.writeFileSync(out, html);
  outputs.push(out);
  console.log(`${out}: ${(html.length / 1024).toFixed(0)} KB`);
}

function buildLecture(mdFile, outDir) {
  const md = fs.readFileSync(mdFile, 'utf8');
  const title = (md.match(/^## (.+)$/m) || md.match(/^# (.+)$/m))[1];
  write(path.basename(mdFile, '.md'), title, makeMarked(path.dirname(mdFile)).parse(md), outDir);
}

function renderToc(toc, expanded = false) {
  const link = i => `<a href="#${i.id}">${i.html}</a>`;
  return `<nav class="toc" id="toc"><h2>Оглавление</h2><ol>\n${toc.map(l => l.children.length
    ? `<li><details${expanded ? ' open' : ''}><summary>${link(l)}</summary><ul>${l.children.map(c => `<li>${link(c)}</li>`).join('')}</ul></details></li>`
    : `<li>${link(l)}</li>`).join('\n')}\n</ol></nav>\n`;
}

// Единый документ: вступление до первого раздела, разделы — заголовки второго уровня.
function buildReading(mdFile, outDir = path.join('html', 'readings'), layout = 'reading') {
  const marked = makeMarked(path.dirname(mdFile));
  const tokens = marked.lexer(fs.readFileSync(mdFile, 'utf8'));
  const title = tokens.find(t => t.type === 'heading' && t.depth === 1).text;
  const intro = [];
  const chapters = [];
  const toc = [];
  let n = 0;
  for (const t of tokens) {
    if (t.type === 'heading' && t.depth === 2) chapters.push([]);
    if (t.type === 'heading' && (t.depth === 2 || t.depth === 3)) {
      t.id = `h${++n}`;
      const item = { id: t.id, html: marked.parseInline(t.text), children: [] };
      if (t.depth === 2) toc.push(item);
      else toc.at(-1)?.children.push(item);
    }
    (chapters.at(-1) ?? intro).push(t);
  }
  const sections = chapters.map(chapter => {
    let body;
    if (layout === 'study') {
      const header = [];
      const answers = [];
      for (const t of chapter) {
        if (t.type === 'heading' && t.depth === 3) answers.push([]);
        (answers.at(-1) ?? header).push(t);
      }
      body = marked.parser(header) + answers.map(answer =>
        `<section class="answer">\n${marked.parser(answer)}</section>\n`).join('');
    } else body = marked.parser(chapter);
    return `<section class="lecture">\n${body}</section>\n`;
  });
  write(path.basename(mdFile, '.md'), title,
    `<div class="${layout}">${marked.parser(intro)}${renderToc(toc, layout === 'study')}${sections.join('')}<a class="totop" href="#toc" aria-label="К оглавлению">☰</a></div>\n`,
    outDir);
}

// серия: index.md (заголовок и вступление) + оглавление + все лекции подряд
function buildSeries(seriesDir) {
  const lectures = fs.readdirSync(seriesDir).sort()
    .map(d => path.join(seriesDir, d, `${d}.md`)).filter(f => fs.existsSync(f));
  const indexMd = fs.readFileSync(path.join(seriesDir, 'index.md'), 'utf8');
  const title = indexMd.match(/^# (.+)$/m)[1];

  let n = 0;
  const toc = [];
  const sections = lectures.map(file => {
    const marked = makeMarked(path.dirname(file));
    const tokens = marked.lexer(fs.readFileSync(file, 'utf8'));
    for (const t of tokens) {
      if (t.type !== 'heading' || t.depth > 3) continue;
      t.id = `h${++n}`;
      const item = { id: t.id, html: marked.parseInline(t.text), children: [] };
      if (t.depth === 2) toc.push(item);
      else toc.at(-1)?.children.push(item);
    }
    return `<section class="lecture">\n${marked.parser(tokens)}</section>\n`;
  });

  const tocHtml = renderToc(toc);

  const intro = makeMarked(seriesDir).parse(indexMd);
  write(path.basename(seriesDir), title,
    `${intro}${tocHtml}${sections.join('')}<a class="totop" href="#toc" aria-label="К оглавлению">☰</a>\n`);
}

const EXAM_STYLE = `
@page { size: A4; margin: 10mm 13mm 12mm 13mm; }
* { box-sizing: border-box; }
:root {
  --bg: #f8fafc; --page-bg: #ffffff; --fg: #1e293b; --title: #0f172a;
  --navy: #1e3a8a; --accent: #2563eb; --accent-dark: #1d4ed8;
  --muted: #64748b; --rule: #e2e8f0; --rule-strong: #cbd5e1;
  --card: #f8fafc; --tint: #eff6ff; --tint-border: #bfdbfe;
  --th-bg: #f1f5f9;
}
html, body {
  margin: 0; padding: 0;
  background: var(--bg); color: var(--fg);
  font-family: "DejaVu Sans", "Liberation Sans", system-ui, -apple-system, sans-serif;
  font-size: 9pt; line-height: 1.4;
  -webkit-print-color-adjust: exact; print-color-adjust: exact;
}
main { max-width: 820px; margin: 16px auto 48px; padding: 0 12px; }
.toc-page, .q-page {
  background: var(--page-bg);
  border: 1px solid var(--rule);
  border-radius: 10px;
  padding: 20px 24px;
  margin-bottom: 18px;
}
.kicker { font-size: 8pt; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--accent); margin-bottom: 4px; }
.cover-title { font-size: 19pt; font-weight: 700; color: var(--title); margin: 0 0 4px; line-height: 1.15; }
.cover-sub { font-size: 9pt; color: var(--muted); margin: 0 0 10px; }
.blue-rule { height: 2px; background: var(--accent); border: 0; margin: 0 0 10px; }
.toc-section { font-size: 10pt; font-weight: 700; color: var(--navy); margin: 10px 0 3px; break-after: avoid; }
.toc-list { list-style: none; margin: 0; padding: 0; }
.toc-item { border-bottom: 1px solid var(--rule); break-inside: avoid; }
.toc-item a { display: flex; align-items: baseline; gap: 7px; padding: 3.5px 2px; text-decoration: none; color: var(--fg); }
.toc-item a:hover { background: var(--tint); border-radius: 4px; }
.toc-num { font-weight: 700; color: var(--accent); min-width: 24px; flex-shrink: 0; }
.toc-text { flex: 1; }
.toc-page-num { font-family: "DejaVu Sans Mono", monospace; font-size: 8pt; color: var(--muted); white-space: nowrap; margin-left: 8px; }
.q-topbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 4px; flex-wrap: wrap; }
.q-pill { display: inline-block; font-size: 7.5pt; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--accent-dark); background: var(--tint); border: 1px solid var(--tint-border); border-radius: 5px; padding: 2px 8px; }
.q-meta-right { display: flex; align-items: center; gap: 10px; font-size: 7.7pt; color: var(--muted); }
.q-back { color: var(--accent); text-decoration: none; font-weight: 700; white-space: nowrap; }
.q-title { font-size: 14.5pt; font-weight: 700; color: var(--title); margin: 0 0 5px; line-height: 1.2; }
.q-title-num { color: var(--accent); margin-right: 4px; }
.q-rule { height: 1.5px; background: var(--accent); border: 0; margin: 0 0 7px; }
.q-page h2 { font-size: 9.8pt; font-weight: 700; color: var(--navy); margin: 7px 0 4px; padding-bottom: 2px; border-bottom: 1px solid var(--rule); break-after: avoid; }
.q-page h3 { font-size: 9pt; font-weight: 700; color: var(--title); margin: 5px 0 3px; break-after: avoid; }
.q-page p { margin: 0 0 4.5px; }
.q-page ul, .q-page ol { margin: 0 0 5px; padding-left: 16px; }
.q-page li { margin-bottom: 2.5px; }
.q-page li:last-child { margin-bottom: 0; }
.q-page blockquote { background: var(--tint); border: 1px solid var(--tint-border); border-left: 3.5px solid var(--accent); border-radius: 6px; padding: 5px 9px; margin: 0 0 6px; font-size: 8.5pt; break-inside: avoid; }
.q-page blockquote p { margin: 0; }
.q-page blockquote strong { color: var(--navy); }
.q-page a { color: var(--accent); text-decoration: none; }
.katex-display { background: var(--card); border: 1px solid var(--rule); border-radius: 6px; padding: 4px 8px; margin: 4.5px 0 5.5px !important; overflow-x: auto; overflow-y: hidden; break-inside: avoid; }
.katex { font-size: 1.0em; }
.formula-strip { display: flex; justify-content: space-around; align-items: center; gap: 10px; background: var(--card); border: 1px solid var(--rule); border-radius: 7px; padding: 5px 8px; margin: 5px 0 6px; break-inside: avoid; }
.formula-strip .katex-display { background: none; border: 0; padding: 0; margin: 0 !important; }
.formula-box { text-align: center; }
.formula-label { font-size: 7.4pt; color: var(--muted); margin-top: 2px; }
.q-page figure { border: 1px solid var(--rule); border-radius: 8px; padding: 6px 6px 4px; margin: 6px 0 7px; background: #ffffff; text-align: center; break-inside: avoid; }
.q-page figure svg { display: block; width: 100%; max-width: 100%; height: auto; margin: 0 auto; color: var(--title); }
.q-page figure svg .acc { stroke: var(--accent); }
.q-page figure svg .accf { fill: var(--accent); }
.q-page figcaption { text-align: center; font-size: 7.7pt; color: var(--muted); margin-top: 3px; }
.q-page table { width: 100%; border-collapse: collapse; font-size: 7.9pt; margin: 4px 0 5px; break-inside: avoid; }
.q-page th { background: var(--th-bg); color: var(--title); text-align: left; font-weight: 700; padding: 3.5px 6px; border-top: 1px solid var(--rule-strong); border-bottom: 1px solid var(--rule-strong); }
.q-page td { padding: 3px 6px; border-bottom: 1px solid var(--rule); vertical-align: middle; }
.q-page tr:last-child td { border-bottom: 1px solid var(--rule-strong); }
.tag-d { display: inline-block; font-size: 7.2pt; font-weight: 600; color: #1d4ed8; background: #eff6ff; border-radius: 4px; padding: 1px 5px; }
.tag-c { display: inline-block; font-size: 7.2pt; font-weight: 600; color: #047857; background: #ecfdf5; border-radius: 4px; padding: 1px 5px; }
.tag-w { display: inline-block; font-size: 7.2pt; font-weight: 600; color: #b45309; background: #fffbeb; border-radius: 4px; padding: 1px 5px; }
.totop { position: fixed; right: 14px; bottom: 14px; width: 42px; height: 42px; border-radius: 21px; display: flex; align-items: center; justify-content: center; background: var(--page-bg); color: var(--accent); border: 1px solid var(--rule-strong); text-decoration: none; font-size: 18px; box-shadow: 0 2px 8px rgb(0 0 0/.12); }
@media (max-width: 600px) {
  html, body { font-size: 14px; }
  main { padding: 0 6px; margin-top: 8px; }
  .toc-page, .q-page { padding: 14px 12px; }
  .formula-strip { flex-direction: column; gap: 6px; }
}
@media print {
  html, body { background: #ffffff; font-size: 8.7pt; line-height: 1.37; }
  main { max-width: none; margin: 0; padding: 0; }
  .toc-page, .q-page { border: 0; border-radius: 0; padding: 0; margin: 0; }
  .toc-page { break-after: page; page-break-after: always; }
  .q-page { break-after: page; page-break-after: always; }
  .q-page:last-of-type { break-after: auto; page-break-after: auto; }
  .katex-display { overflow: visible; }
  .totop { display: none; }
}
`;

// Порядок ответов совпадает с порядком ссылок в экзаменационном оглавлении.
function buildExam(dir) {
  const index = fs.readFileSync(path.join(dir, '_index.md'), 'utf8');
  const groups = [];
  const files = [];
  for (const line of index.split('\n')) {
    const sec = line.match(/^## (.+)$/);
    if (sec) { groups.push({ title: sec[1].trim(), items: [] }); continue; }
    const m = line.match(/^- \[[ x]\] (\d+)\. \[(.*?)\]\(([^)]+\.md)\)$/);
    if (m) {
      const [, number, label, href] = m;
      const item = { number, label, file: path.resolve(dir, href), id: `question-${number}`, secIdx: groups.length };
      files.push(item);
      if (!groups.length) groups.push({ title: 'Вопросы', items: [] });
      groups.at(-1).items.push(item);
    }
  }
  const anchors = new Map(files.map(({ file, id }) => [file, id]));
  const inlineMd = makeMarked(dir);

  const sections = files.map(({ number, file, id, secIdx }) => {
    let raw = fs.readFileSync(file, 'utf8');
    let tags = '';
    const fm = raw.match(/^---\n([\s\S]*?)\n---\n/);
    if (fm) {
      const t = fm[1].match(/^tags:\s*(.+)$/m);
      if (t) tags = t[1].trim();
      raw = raw.slice(fm[0].length);
    }
    const titleMatch = raw.match(/^# (.+)$/m);
    const titleText = titleMatch ? titleMatch[1].trim() : '';
    const bodyMd = titleMatch ? raw.replace(/^# .+\n+/, '') : raw;

    const marked = makeMarked(path.dirname(file));
    marked.use({ walkTokens(token) {
      if (token.type === 'link') {
        const anchor = anchors.get(path.resolve(path.dirname(file), token.href));
        if (anchor) token.href = `#${anchor}`;
      }
    } });
    const tagsHtml = tags ? `<span>${tags}</span>` : '';
    return `<section class="q-page" id="${id}">
  <div class="q-topbar">
    <span class="q-pill">Раздел ${secIdx} · Вопрос ${number}</span>
    <div class="q-meta-right">${tagsHtml}<a class="q-back" href="#toc">↑ Оглавление</a></div>
  </div>
  <h1 class="q-title"><span class="q-title-num">${number}. </span>${inlineMd.parseInline(titleText)}</h1>
  <hr class="q-rule">
  ${marked.parse(bodyMd)}
</section>`;
  });

  const tocGroupsHtml = groups.map((g, idx) => `
    <div class="toc-section">Раздел ${idx + 1}. ${inlineMd.parseInline(g.title)}</div>
    <ul class="toc-list">${g.items.map(it => `
      <li class="toc-item"><a href="#${it.id}"><span class="toc-num">${it.number}.</span><span class="toc-text">${inlineMd.parseInline(it.label)}</span><span class="toc-page-num" data-for="${it.id}"></span></a></li>`).join('')}
    </ul>`).join('\n');

  const tocHtml = `<section class="toc-page" id="toc">
  <div class="kicker">Сводный конспект · Статистическая радиотехника</div>
  <h1 class="cover-title">Ответы на вопросы к экзамену</h1>
  <p class="cover-sub">Курс «Основы статистической теории обнаружения сигналов и распознавания образов в ИИ» · Всего вопросов: ${files.length}</p>
  <hr class="blue-rule">
  ${tocGroupsHtml}
</section>`;

  const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Ответы к экзамену — Статистическая радиотехника</title>
<style>${katexCss()}${EXAM_STYLE}</style>
</head><body><main>
${tocHtml}
${sections.join('\n')}
<a class="totop" href="#toc" aria-label="К оглавлению">↑</a>
</main></body></html>
`;
  fs.mkdirSync('html', { recursive: true });
  const out = path.join('html', 'exam.html');
  fs.writeFileSync(out, html);
  outputs.push(out);
  console.log(`${out}: ${(html.length / 1024).toFixed(0)} KB`);
}

function build(target) {
  if (path.normalize(target) === 'exam') return buildExam('exam');
  if (path.normalize(target).startsWith(`quizzes${path.sep}`)) {
    const outDir = path.join('html', 'quizzes');
    if (/^# /m.test(fs.readFileSync(target, 'utf8'))) buildReading(target, outDir, 'study');
    else buildLecture(target, outDir);
  }
  else if (path.normalize(target).startsWith(`readings${path.sep}`)) buildReading(target);
  else if (fs.existsSync(path.join(target, 'index.md'))) buildSeries(target);
  else {
    const file = target.endsWith('.md') ? target : path.join(target, `${path.basename(target)}.md`);
    const outDir = path.normalize(target).startsWith(`seminars${path.sep}`) ? 'html/seminars' : 'html';
    buildLecture(file, outDir);
  }
}

const targets = process.argv.slice(2);
const all = () => [
  'exam',
  ...['lectures', 'seminars'].flatMap(dir => fs.readdirSync(dir).sort().map(d => path.join(dir, d)))
    .filter(d => fs.existsSync(path.join(d, 'index.md')) || fs.existsSync(path.join(d, `${path.basename(d)}.md`))),
  ...(fs.existsSync('quizzes') ? fs.readdirSync('quizzes').sort().filter(f => f.endsWith('.md')).map(f => path.join('quizzes', f)) : []),
  ...(fs.existsSync('readings') ? fs.readdirSync('readings').sort().filter(f => f.endsWith('.md')).map(f => path.join('readings', f)) : []),
];
for (const t of targets.length ? targets : all()) build(t);

// PDF из тех же автономных страниц: шрифты готовы до печати, оглавление раскрыто.
const browser = await chromium.launch(process.env.CHROMIUM_EXECUTABLE_PATH
  ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH }
  : { channel: 'chromium' });
try {
  const page = await browser.newPage({ colorScheme: 'light' });
  for (const html of outputs) {
    await page.goto(pathToFileURL(path.resolve(html)).href);
    await page.evaluate(async () => {
      document.querySelectorAll('details').forEach(d => { d.open = true; });
      await document.fonts.ready;
    });
    const pdf = html.replace(/^html\//, 'pdf/').replace(/\.html$/, '.pdf');
    fs.mkdirSync(path.dirname(pdf), { recursive: true });
    const isExam = html === 'html/exam.html';
    const reading = html.startsWith('html/readings/') || html.startsWith('html/quizzes/') && await page.locator('.study').count() > 0;
    const pdfOpts = isExam
      ? {
          path: pdf, format: 'A4', preferCSSPageSize: true, printBackground: true,
          outline: true, tagged: true, displayHeaderFooter: true,
          headerTemplate: '<span></span>',
          footerTemplate: '<div style="width:100%;padding:0 13mm;display:flex;justify-content:space-between;font-family:DejaVu Sans,sans-serif;font-size:7.5pt;color:#64748b;"><span>Статистическая радиотехника · Подготовка к экзамену</span><span>Стр. <span class="pageNumber"></span> / <span class="totalPages"></span></span></div>',
        }
      : {
          path: pdf, format: 'A4', preferCSSPageSize: true, printBackground: true,
          ...(reading ? { displayHeaderFooter: true, headerTemplate: '<span></span>',
            footerTemplate: '<div style="width:100%;text-align:center;font-size:9px;color:#555"><span class="pageNumber"></span> / <span class="totalPages"></span></div>' } : {}),
        };
    await page.pdf(pdfOpts);
    if (isExam) {
      // Второй проход: читаем реальные номера страниц из PDF-закладок/ссылок и вписываем в оглавление
      try {
        const json = execFileSync('uv', ['run', 'python', '-c',
          'import json, re, pymupdf, sys; doc=pymupdf.open(sys.argv[1]); ' +
          'res={}; ' +
          '[res.setdefault(f"question-{m.group(1)}", p) for lvl,t,p in doc.get_toc() if lvl==1 and (m:=re.match(r"^(\\d+)\\.", t.strip()))]; ' +
          'print(json.dumps(res))',
          pdf], { encoding: 'utf8' });
        const pageMap = JSON.parse(json.trim());
        await page.evaluate((map) => {
          for (const el of document.querySelectorAll('.toc-page-num[data-for]')) {
            const p = map[el.getAttribute('data-for')];
            if (p) el.textContent = `стр. ${p}`;
          }
        }, pageMap);
        await page.pdf(pdfOpts);
      } catch (e) {
        console.warn('Skipping TOC page numbers pass:', e.message);
      }
    }
    console.log(pdf);
  }
} finally {
  await browser.close();
}
