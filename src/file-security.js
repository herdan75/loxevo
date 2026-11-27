import { constants } from 'node:fs';
import { access, chmod, stat, open, readFile, rename, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

export const PRIVATE_FILE_MODE = 0o600;
const pendingWrites = new Map();

export function writePrivateFile(filePath, data, label = 'Datei') {
  const target = resolve(filePath);
  const previous = pendingWrites.get(target) || Promise.resolve();
  const operation = previous.catch(() => {}).then(async () => {
    const temporary = `${target}.${randomUUID()}.tmp`;
    let handle;
    try {
      handle = await open(temporary, 'wx', PRIVATE_FILE_MODE);
      await handle.writeFile(data, 'utf8');
      await handle.sync();
      await handle.close();
      handle = null;
      await rename(temporary, target);
      await enforcePrivateFileMode(target, label);
    } finally {
      await handle?.close().catch(() => {});
      await rm(temporary, { force: true }).catch(() => {});
    }
  });
  pendingWrites.set(target, operation);
  operation.finally(() => {
    if (pendingWrites.get(target) === operation) pendingWrites.delete(target);
  }).catch(() => {});
  return operation;
}

export async function flushPrivateWrites() {
  await Promise.allSettled([...pendingWrites.values()]);
}

// Snapshot before the first replacement. Individual writes already use atomic rename.
export async function replacePrivateFiles(entries, write = writePrivateFile) {
  const snapshots = await Promise.all(entries.map(async ({ path }) => {
    try { return await readFile(path); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }));
  let completed = 0;
  try {
    for (const { path, data, label } of entries) {
      await write(path, data, label);
      completed++;
    }
  } catch (error) {
    const failures = [];
    while (completed > 0) {
      const i = --completed;
      try {
        if (snapshots[i] === null) await rm(entries[i].path, { force: true });
        else await writePrivateFile(entries[i].path, snapshots[i], entries[i].label);
      } catch { failures.push(entries[i].label); }
    }
    if (failures.length) throw new Error(`Rücknahme unvollständig: ${failures.join(', ')}. Datenträger prüfen und Sicherung verwenden.`);
    throw error;
  }
}

export function describeFileMode(mode) {
  const normalizedMode = Number(mode) & 0o777;
  return {
    mode: normalizedMode,
    modeOctal: normalizedMode.toString(8).padStart(3, '0'),
    groupReadable: Boolean(normalizedMode & 0o040),
    otherReadable: Boolean(normalizedMode & 0o004),
    groupOrOtherReadable: Boolean(normalizedMode & 0o044)
  };
}

export async function enforcePrivateFileMode(filePath, label = 'Datei') {
  if (!filePath) return false;
  try {
    await chmod(filePath, PRIVATE_FILE_MODE);
    return true;
  } catch (error) {
    console.warn(`${label}: Dateirechte konnten nicht auf 0600 gesetzt werden: ${error.message}`);
    return false;
  }
}

export async function inspectFilePermissions(filePath) {
  const info = {
    exists: false,
    readable: false,
    mode: null,
    modeOctal: null,
    groupReadable: false,
    otherReadable: false,
    groupOrOtherReadable: false,
    error: null,
    readError: null
  };

  if (!filePath) {
    info.error = 'Kein Dateipfad konfiguriert.';
    return info;
  }

  try {
    const fileStat = await stat(filePath);
    Object.assign(info, { exists: true }, describeFileMode(fileStat.mode));
  } catch (error) {
    info.error = error.message;
    return info;
  }

  try {
    await access(filePath, constants.R_OK);
    info.readable = true;
  } catch (error) {
    info.readError = error.message;
  }

  return info;
}
