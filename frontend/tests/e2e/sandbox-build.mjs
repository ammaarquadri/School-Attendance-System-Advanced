// Verification build used where `vite build` cannot run (for example an environment with no registry access
// and a node_modules folder installed for another operating system). It compiles the SAME sources with
// esbuild (JSX + bundling) and the Tailwind CLI, so it proves the code compiles and the CSS classes resolve.
// It is NOT the production build: use `npm run build` (Vite) on your machine for that.
//
//   node tests/e2e/sandbox-build.mjs <outDir> [apiUrl]
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const out = path.resolve(process.argv[2] || path.join(root, 'dist-sandbox'));
const api = process.argv[3] || 'http://localhost:5000/api';

const candidates = [process.env.ESBUILD_PATH, path.join(root, 'node_modules/esbuild/lib/main.js'), '/opt/npm-tools/node_modules/esbuild/lib/main.js'].filter((c) => c && existsSync(c));
mkdirSync(out, { recursive: true });
const options = {
  entryPoints: [path.join(root, 'src/main.jsx')], bundle: true, outfile: path.join(out, 'app.js'), format: 'esm', minify: true,
  jsx: 'automatic', loader: { '.js': 'jsx', '.css': 'empty' }, nodePaths: [path.join(root, 'node_modules')], absWorkingDir: root,
  define: { 'import.meta.env.VITE_API_URL': JSON.stringify(api), 'import.meta.env.VITE_SCHOOL_TIMEZONE': 'undefined', 'process.env.NODE_ENV': '"production"' },
  logLevel: 'warning', metafile: true,
};
let r; let lastError;
for (const c of candidates) { // a node_modules installed for another OS can load but not run, so fall through to the next candidate
  try { r = await (await import(pathToFileURL(c).href)).build(options); break; } catch (e) { lastError = e; }
}
if (!r) throw lastError || new Error('No usable esbuild found (set ESBUILD_PATH).');
execFileSync(process.execPath, [path.join(root, 'node_modules/tailwindcss/lib/cli.js'), '-i', path.join(root, 'src/styles.css'), '-o', path.join(out, 'app.css'), '--minify', '-c', path.join(root, 'tailwind.config.js')], { cwd: root, stdio: 'pipe' });
writeFileSync(path.join(out, 'index.html'), '<!doctype html><html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/><title>Attendly</title><link rel="stylesheet" href="/app.css"/></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>');
console.log(`sandbox build ok -> ${out} (js ${Object.values(r.metafile.outputs).map((o) => o.bytes)[0]} bytes)`);
