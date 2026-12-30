import os from 'node:os';

// Collect this small, explicit set of fields only after the native owner's session is confirmed.
export async function readPersonalDiagnostics(expected, currentOwnerGeneration, verifySession, system = os) {
  const ownerIsCurrent = () => Number.isSafeInteger(expected) && expected === currentOwnerGeneration();
  if (!ownerIsCurrent() || !await verifySession() || !ownerIsCurrent()) {
    throw Error('Для диагностики войдите в AuditDesktop.');
  }

  const logicalProcessors = system.cpus().length;
  return {
    platform: system.platform(),
    logicalProcessors: logicalProcessors || null,
    totalMiB: Math.round(system.totalmem() / 1048576),
    freeMiB: Math.round(system.freemem() / 1048576),
  };
}
