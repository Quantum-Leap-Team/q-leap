import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(new URL('../package.json', import.meta.url));
const temporary = mkdtempSync(join(tmpdir(), 'qleap-pdf-test-'));
const bundle = join(temporary, 'client.mjs');
process.on('exit', () => rmSync(temporary, { recursive: true, force: true }));
// Use the bundler installed by the project's Vite toolchain.
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild');
await build({
  entryPoints: [fileURLToPath(new URL('../src/api/client.ts', import.meta.url))],
  outfile: bundle,
  bundle: true,
  platform: 'node',
  format: 'esm',
  plugins: [{
    name: 'test-session',
    setup(builder) {
      builder.onResolve({ filter: /store\/useAppStore$/ }, () => ({ path: 'session', namespace: 'test' }));
      builder.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: 'export const useAppStore = { getState: () => globalThis.pdfTestSession };', loader: 'js' }));
    },
  }],
});
const { api, downloadPdf } = await import(pathToFileURL(bundle));
globalThis.pdfTestSession = { token: 'test-session', scope: 'all' };
const clicks = [];
const revokes = [];
const timers = [];
const blobs = [];
globalThis.document = {
  body: { appendChild() {} },
  createElement() {
    return { href: '', download: '', click() { clicks.push({ href: this.href, download: this.download }); }, remove() {} };
  },
};
globalThis.window = { setTimeout(fn, delay) { timers.push({ fn, delay }); } };
URL.createObjectURL = (blob) => { blobs.push(blob); return 'blob:pdf-test'; };
URL.revokeObjectURL = (url) => { revokes.push(url); };

let fetched;
globalThis.fetch = async (url, opts) => {
  fetched = { url, opts };
  return new Response('%PDF-1.7\nreport', { headers: {
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="report.pdf"; filename*=UTF-8''${encodeURIComponent('Разбор компании.pdf')}`,
  } });
};
await downloadPdf('/api/v2/insights/test/pdf');
assert.equal(fetched.opts.headers.Authorization, 'Bearer test-session');
assert.equal(fetched.opts.headers['X-Qleap-Scope'], 'all');
assert.equal(fetched.opts.headers.Accept, 'application/pdf');
assert.equal(clicks[0].download, 'Разбор компании.pdf');
assert.equal(await blobs[0].text(), '%PDF-1.7\nreport');
assert.deepEqual(revokes, []);
assert.equal(timers[0].delay, 1000);
timers[0].fn();
assert.deepEqual(revokes, ['blob:pdf-test']);
console.log('PASS: authenticated PDF, active scope, Russian filename and delayed blob cleanup');

globalThis.pdfTestSession = { token: 'another-session', scope: 'mine' };
await downloadPdf('/api/v2/briefs/test/pdf');
assert.equal(fetched.opts.headers.Authorization, 'Bearer another-session');
assert.equal(fetched.opts.headers['X-Qleap-Scope'], 'mine');
console.log('PASS: session changes are read at download time');

const beforeErrors = clicks.length;
globalThis.fetch = async () => Response.json({ detail: 'Нет доступа к компании' }, { status: 403 });
await assert.rejects(() => downloadPdf('/api/v2/insights/foreign/pdf'), /Нет доступа к компании/);
assert.equal(clicks.length, beforeErrors);
console.log('PASS: HTTP 403 JSON becomes an error, not a downloaded file');

globalThis.fetch = async () => Response.json({ detail: 'not a PDF' });
await assert.rejects(() => downloadPdf('/api/v2/insights/test/pdf'), /Сервер не вернул PDF/);
assert.equal(clicks.length, beforeErrors);
console.log('PASS: JSON with HTTP 200 is rejected');

globalThis.fetch = async () => new Response('%PDF-1.7', { headers: {
  'Content-Type': 'application/pdf; charset=binary',
  'Content-Disposition': "attachment; filename=report.pdf; filename*=UTF-8''%ZZ",
} });
await downloadPdf('/api/v2/digest/pdf');
assert.equal(clicks.at(-1).download, 'report.pdf');
console.log('PASS: malformed encoded filename falls back to the plain filename');

globalThis.fetch = async () => Response.json({ ok: true });
assert.deepEqual(await api('/api/v2/status'), { ok: true });
console.log('PASS: existing JSON API behavior remains intact');
