import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(new URL('../package.json', import.meta.url));
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild');
const directory = mkdtempSync(join(tmpdir(), 'qleap-insight-load-'));
process.on('exit', () => rmSync(directory, { recursive: true, force: true }));
const bundle = join(directory, 'load.mjs');
await build({
  entryPoints: [fileURLToPath(new URL('../src/features/insight/loadInsightReport.ts', import.meta.url))],
  outfile: bundle,
  bundle: true,
  platform: 'node',
  format: 'esm',
  plugins: [{
    name: 'test-session',
    setup(builder) {
      builder.onResolve({ filter: /store\/useAppStore$/ }, () => ({ path: 'session', namespace: 'test' }));
      builder.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
        contents: "export const useAppStore = { getState: () => ({ token: 'test', scope: 'mine' }) };",
      }));
    },
  }],
});
const { loadInsightReport } = await import(pathToFileURL(bundle));

const context = { companyId: 'U_187794', role: 'cfo' };
const report = { id: 'ins_test', event_id: 'ev_test', company_id: context.companyId, role: context.role };
const requests = [];
globalThis.fetch = async (url, options) => {
  requests.push({ url, method: options.method, body: JSON.parse(options.body) });
  if (requests.length === 1) throw new TypeError('Load failed');
  if (requests.length === 2) return new Response(null, { status: 503 });
  return Response.json(report);
};

assert.deepEqual(await loadInsightReport('ev_test', new AbortController().signal, context), report);
assert.equal(requests.length, 3);
assert.deepEqual(requests[0], requests[1]);
assert.deepEqual(requests[0], requests[2]);
assert.equal(requests[2].body.company_id, context.companyId);

let attempts = 0;
globalThis.fetch = async () => {
  attempts += 1;
  return Response.json({ detail: 'Событие не найдено' }, { status: 404 });
};
await assert.rejects(() => loadInsightReport('ev_missing', new AbortController().signal, context), /Событие не найдено/);
assert.equal(attempts, 1);

const abort = new AbortController();
let abortedAttempts = 0;
globalThis.fetch = async () => {
  abortedAttempts += 1;
  setTimeout(() => abort.abort(), 0);
  throw new TypeError('Load failed');
};
await assert.rejects(() => loadInsightReport('ev_test', abort.signal, context), { name: 'AbortError' });
assert.equal(abortedAttempts, 1);

let failedAttempts = 0;
globalThis.fetch = async (url) => {
  assert.equal(url, '/api/v2/insights/ins_test');
  failedAttempts += 1;
  throw new TypeError('Load failed');
};
await assert.rejects(() => loadInsightReport(report.id, new AbortController().signal), /Связь с сервером прервалась/);
assert.equal(failedAttempts, 3);
console.log('PASS: report recovers from transport and gateway failures, preserves context and cancels stale retries');
