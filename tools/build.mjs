// Builds the web app into dist/<target>/ : index.html, app.js, app.css.
//   node tools/build.mjs [--target=web|direct|play|appstore] [--shell=capacitor] [--out=name] [--single] [--preview] [--support-url=https://…] [--api=https://…]
// --preview adds the short description that a hosted preview page carries, and leaves the Account page out:
//   a preview page has no network.
// --api is the address of the Wirdi server that holds the optional accounts.
// --single also writes one self-contained page (dist/<target>/wirdi.html) for previews.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const target = arg('target', 'web');
const supportUrl = arg('support-url', '');
// No slash at the end: the app adds the path itself.
const apiUrl = arg('api', 'https://wirdi.brandhubos.cloud').replace(/\/+$/, '');
const single = process.argv.includes('--single');
const preview = process.argv.includes('--preview');
// --shell=capacitor builds for the Android and iPhone shells; --out=<name> writes to dist/<name>.
const shell = arg('shell', 'none');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
// The Quran text is the publisher's own file, kept unchanged in public/quran/. Without it the reader is left out.
// --quran=standin uses a made-up text to check the page layout; such a build is never shipped.
const quranDir = path.join(root, 'public/quran');
const quranMode = arg('quran', 'real');
const quranFile = path.join(quranDir, 'quran-uthmani.txt');
const hasQuran = quranMode === 'standin' || fs.existsSync(quranFile);
const out = path.join(root, 'dist', arg('out', target));
fs.mkdirSync(out, { recursive: true });

await build({
  entryPoints: [path.join(root, 'src/main.js')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  outfile: path.join(out, 'app.js'),
  loader: { '.json': 'json' },
  alias: { '#shell': path.join(root, 'src/shell', shell === 'capacitor' ? 'capacitor.js' : 'none.js') },
  define: {
    __VERSION__: JSON.stringify(pkg.version),
    __TARGET__: JSON.stringify(target),
    __SUPPORT_URL__: JSON.stringify(supportUrl),
    __HAS_QURAN__: JSON.stringify(hasQuran),
    __API_URL__: JSON.stringify(apiUrl),
    __HAS_ACCOUNTS__: JSON.stringify(!preview),
  },
  legalComments: 'none',
});

let css = fs.readFileSync(path.join(root, 'src/styles/base.css'), 'utf8') + '\n' + fs.readFileSync(path.join(root, 'src/styles/extra.css'), 'utf8');
if (hasQuran) {
  // Amiri Quran (SIL Open Font License 1.1), made for Quranic text.
  const font = fs.readFileSync(path.join(root, 'node_modules/@fontsource/amiri-quran/files/amiri-quran-arabic-400-normal.woff2')).toString('base64');
  css += `\n@font-face{font-family:"Amiri Quran";font-style:normal;font-weight:400;font-display:swap;src:url(data:font/woff2;base64,${font}) format("woff2")}\n`;
  fs.mkdirSync(path.join(out, 'quran'), { recursive: true });
  if (quranMode === 'standin') {
    const { standInText } = await import('./standin-quran.mjs');
    fs.writeFileSync(path.join(out, 'quran/quran-uthmani.txt'), standInText());
  } else {
    fs.copyFileSync(quranFile, path.join(out, 'quran/quran-uthmani.txt'));
  }
} else {
  fs.rmSync(path.join(out, 'quran'), { recursive: true, force: true });
}
const min = await build({ stdin: { contents: css, loader: 'css' }, minify: true, write: false });
fs.writeFileSync(path.join(out, 'app.css'), min.outputFiles[0].text);
let page = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
if (preview) {
  // A hosted preview page describes itself for search, right after its title.
  const about = 'Wirdi is a daily companion app for Muslims, shown here as a working preview. It gives the five prayer times for a chosen city, morning and evening adhkar, a tasbih counter, a Qibla direction, travel mode and insights. It looks like a phone app with five tabs, in Arabic, French or English, light or dark.';
  page = page.replace('<title>Wirdi</title>', '<title>Wirdi</title>\n<meta name="claude:search" content="' + about + '">');
}
fs.writeFileSync(path.join(out, 'index.html'), page);

if (single) {
  const js = fs.readFileSync(path.join(out, 'app.js'), 'utf8').replace(/<\/script/gi, '<\\/script');
  const one = page
    .replace('<link rel="stylesheet" href="app.css">', () => `<style>${min.outputFiles[0].text}</style>`)
    .replace('<script src="app.js"></script>', () => `<script>${js}</script>`);
  fs.writeFileSync(path.join(out, 'wirdi.html'), one);
}
const size = (f) => `${f} ${(fs.statSync(path.join(out, f)).size / 1024).toFixed(0)} KB`;
console.log(hasQuran ? (quranMode === 'standin' ? 'Quran: STAND-IN text for layout checks only' : 'Quran: text file included') : 'Quran: no text file in public/quran, reader left out');
console.log(`built ${target} ${pkg.version}: ${['app.js', 'app.css', ...(single ? ['wirdi.html'] : [])].map(size).join(', ')}`);
