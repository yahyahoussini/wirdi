// Builds the web app into dist/<target>/ : index.html, app.js, app.css.
//   node tools/build.mjs [--target=web|direct|play|appstore] [--shell=capacitor] [--out=name] [--single] [--preview] [--support-url=https://…] [--api=https://…]
// --preview adds the short description that a hosted preview page carries. A preview page has no network:
//   it has no Account page and asks the server for nothing.
// --api is the address of the Wirdi server: the Quran text and the daily facts come from it, and the
//   optional accounts live there.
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
// Where the signed Android file sits on the website, when the build has one (see RELEASE.md).
const androidFile = arg('android-file', '');
// No slash at the end: the app adds the path itself.
const apiUrl = arg('api', 'https://wirdi.brandhubos.cloud').replace(/\/+$/, '');
const single = process.argv.includes('--single');
const preview = process.argv.includes('--preview');
// --shell=capacitor builds for the Android and iPhone shells; --out=<name> writes to dist/<name>.
const shell = arg('shell', 'none');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
// The Quran text is the publisher's own file, kept unchanged in public/quran/. A build without it has no
// reader at first: the app takes the text from the server and the reader appears then.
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
    __ANDROID_FILE__: JSON.stringify(target === 'web' ? androidFile : ''),
    __HAS_QURAN__: JSON.stringify(hasQuran),
    __API_URL__: JSON.stringify(apiUrl),
    __HAS_NETWORK__: JSON.stringify(!preview),
  },
  legalComments: 'none',
});

let css = fs.readFileSync(path.join(root, 'src/styles/base.css'), 'utf8') + '\n' + fs.readFileSync(path.join(root, 'src/styles/extra.css'), 'utf8');
// The reader's font goes into every build that can show the reader: one that has the text, and one
// that may take it from the server later (no new install is needed for the reader to appear).
if (hasQuran || !preview) {
  // Amiri Quran (SIL Open Font License 1.1), made for Quranic text.
  const font = fs.readFileSync(path.join(root, 'node_modules/@fontsource/amiri-quran/files/amiri-quran-arabic-400-normal.woff2')).toString('base64');
  css += `\n@font-face{font-family:"Amiri Quran";font-style:normal;font-weight:400;font-display:swap;src:url(data:font/woff2;base64,${font}) format("woff2")}\n`;
}
if (hasQuran) {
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
// The website can be installed on a phone like an app and opens without a connection: it gets a web
// manifest, icons and a service worker. The phone shell and the preview page have no use for them.
const installable = target === 'web' && shell === 'none' && !preview;
let hosted = page;
if (installable) {
  hosted = page.replace('<title>Wirdi</title>', [
    '<title>Wirdi</title>',
    '<meta name="description" content="Wirdi: prayer times, the Quran, adhkar and a daily wird. Free, in Arabic, French and English.">',
    '<link rel="manifest" href="manifest.webmanifest">',
    '<link rel="icon" href="icons/icon.svg" type="image/svg+xml">',
    '<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">',
    '<meta name="mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-title" content="Wirdi">',
  ].join('\n'));
  fs.copyFileSync(path.join(root, 'public/manifest.webmanifest'), path.join(out, 'manifest.webmanifest'));
  fs.mkdirSync(path.join(out, 'icons'), { recursive: true });
  for (const f of fs.readdirSync(path.join(root, 'public/icons'))) fs.copyFileSync(path.join(root, 'public/icons', f), path.join(out, 'icons', f));
}
fs.writeFileSync(path.join(out, 'index.html'), hosted);
if (installable) {
  // The worker keeps the app's own files on the phone. Its name changes whenever one of them changes,
  // so a new release replaces the old copy the next time the site is opened.
  const { createHash } = await import('node:crypto');
  const shellFiles = ['index.html', 'app.js', 'app.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
  const hash = createHash('sha256');
  for (const f of shellFiles) hash.update(fs.readFileSync(path.join(out, f)));
  const worker = fs.readFileSync(path.join(root, 'src/sw.js'), 'utf8')
    .replace('__CACHE__', `wirdi-${pkg.version}-${hash.digest('hex').slice(0, 12)}`)
    .replace("'__FILES__'", JSON.stringify(['./', ...shellFiles]));
  fs.writeFileSync(path.join(out, 'sw.js'), worker);
} else {
  for (const f of ['sw.js', 'manifest.webmanifest']) fs.rmSync(path.join(out, f), { force: true });
}

if (single) {
  const js = fs.readFileSync(path.join(out, 'app.js'), 'utf8').replace(/<\/script/gi, '<\\/script');
  const one = page
    .replace('<link rel="stylesheet" href="app.css">', () => `<style>${min.outputFiles[0].text}</style>`)
    .replace('<script src="app.js"></script>', () => `<script>${js}</script>`);
  fs.writeFileSync(path.join(out, 'wirdi.html'), one);
}
const size = (f) => `${f} ${(fs.statSync(path.join(out, f)).size / 1024).toFixed(0)} KB`;
console.log(hasQuran ? (quranMode === 'standin' ? 'Quran: STAND-IN text for layout checks only' : 'Quran: text file included') : (preview ? 'Quran: no text file in public/quran, reader left out' : 'Quran: no text file in public/quran, the reader appears once the app has taken the text from the server'));
console.log(`built ${target} ${pkg.version}: ${['app.js', 'app.css', ...(single ? ['wirdi.html'] : [])].map(size).join(', ')}`);
