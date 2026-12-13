import assert from 'node:assert/strict';
import test from 'node:test';
import {readPersonalDiagnostics} from './personal-diagnostics.mjs';

const system = {
  cpus: () => [{model:'private'}, {model:'private'}],
  platform: () => 'linux',
  totalmem: () => 8 * 1024 ** 3,
  freemem: () => 1.5 * 1024 ** 3,
};
const noAccess = () => assert.fail('Unexpected access');

test('returns only aggregate values to the current owner', async () => {
  assert.deepEqual(await readPersonalDiagnostics(2, () => 2, async () => true, system),
    {platform:'linux', logicalProcessors:2, totalMiB:8192, freeMiB:1536});
});

test('rejects requests outside a signed-in Audit session before reading resources', async () => {
  for (const expected of [2, null, undefined]) {
    await assert.rejects(readPersonalDiagnostics(expected, () => null, noAccess, {cpus:noAccess}), /AuditDesktop/);
  }
  await assert.rejects(readPersonalDiagnostics(2, () => 2, async () => false, {cpus:noAccess}), /AuditDesktop/);
});

test('an account switch during session verification discards the request', async () => {
  let generation=2;
  await assert.rejects(readPersonalDiagnostics(2, () => generation, async () => {
    generation++;
    return true;
  }, {cpus:noAccess}), /AuditDesktop/);
});
