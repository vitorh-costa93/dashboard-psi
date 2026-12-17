import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../scripts/cleanup-vercel-deployments.mjs', import.meta.url), 'utf8');
async function simulate(mode, keep = '4', broken = false) {
  const calls = [];
  const process = { env: { VERCEL_TOKEN: 'fake', VERCEL_MAINTENANCE: mode, DEPLOYMENTS_TO_KEEP: keep },
    exit(code) { throw Error('exit ' + code); } };
  const fetch = async (url, options) => {
    const path = url.pathname;
    calls.push((options.method || 'GET') + ' ' + path);
    let result = {};
    if (path === '/v9/projects') result = { projects: [
      { id: 'one', name: 'consultorio-jaqueline', targets: { production: { id: 'prod' } } },
      { id: 'two', name: 'unknown' },
    ] };
    if (path === '/v4/aliases') {
      if (broken) throw Error('unavailable');
      result = url.searchParams.has('until') ? { aliases: [{ deploymentId: 'domain', alias: 'example.org' }] }
        : { aliases: [], pagination: { next: 123 } };
    }
    if (path === '/v6/deployments') result = { deployments:
      ['one','two','three','four','domain','prod','old','building'].map((uid,i) =>
        ({ uid, created: 10-i, readyState: uid === 'building' ? 'BUILDING' : 'READY' })) };
    return { ok: true, status: 200, json: async () => result };
  };
  await runInNewContext(source, { process, fetch, URL, URLSearchParams, console: { log() {}, error() {} } });
  return calls;
}

test('deploy only updates the manual alias', async () => {
  const calls = await simulate('aliases');
  assert.ok(calls.includes('POST /v2/deployments/prod/aliases'));
  assert.equal(calls.length, 3);
});
test('daily cleanup protects production, four newest, active builds and aliases on later pages', async () => {
  const calls = await simulate('retention');
  assert.equal(calls.filter(c => c === 'GET /v6/deployments').length, 1);
  assert.deepEqual(calls.filter(c => c.startsWith('DELETE')), ['DELETE /v13/deployments/old']);
});
test('missing mode, invalid retention and unavailable aliases stop cleanup', async () => {
  for (const args of [[undefined], ['retention','NaN'], ['retention','4',true]]) {
    await assert.rejects(simulate(...args), /exit 1/);
  }
});
