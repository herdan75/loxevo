export const COMMAND_TYPES = ['changeTo', 'direct', 'pulse', 'raw'];
export const CONFIRMATION_MODES = ['configured', 'custom', 'alexa'];
// Hue presents every command as a light, including fans and vacuum scenes.
const lighting = /^(?:licht(?:er|steuerung(?:en)?|stimmung(?:en)?)?|beleuchtung|lampen?|leuchten?|lamps?|light(?:s|ing)?|(?:central)?lightcontroller(?:v2)?)$/i;
export function isLightCommand(command) {
  return [command?.category, command?.function].some(value => typeof value === 'string' && lighting.test(value.trim()));
}
const genericConfirmation = /^(?:ok(?:ay)?|o\.\s*k\.)[.!]?$/i;
export function isGenericConfirmationText(text) {
  return genericConfirmation.test(text);
}

// Hue sends individual light updates without an Alexa utterance or group ID.
export function createConfirmationBursts(windowMs = 2000) {
  const latest = new Map();
  return (on, at) => {
    let burst = latest.get(on);
    if (!burst || at - burst.start >= windowMs) {
      burst = { start: at, targets: new Set() };
      latest.set(on, burst);
    }
    return burst;
  };
}

export function claimConfirmationTargets(burst, devices) {
  const pending = [];
  for (const device of devices) {
    if (burst.targets.has(device)) continue;
    burst.targets.add(device);
    pending.push(device);
  }
  return pending;
}

export function planCommandConfirmation(command, allowed = true, dryRun = false) {
  const confirmation = command?.confirmation;
  if (dryRun || !confirmation?.enabled || !allowed) return null;
  if (confirmation.kind !== undefined && !['text', 'phrase'].includes(confirmation.kind)) return null;
  if (confirmation.device !== undefined && typeof confirmation.device !== 'string') return null;
  const device = confirmation.device?.trim() || null;
  if (confirmation.kind === 'phrase') return { kind: 'phrase', generic: true, device };
  const text = String(confirmation.text || 'OK').trim();
  return text ? { kind: 'text', text, generic: isGenericConfirmationText(text), device } : null;
}
export const LOXONE_UUID_PATTERN = /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-(?:[0-9a-f]{16}|[0-9a-f]{4}-[0-9a-f]{12}))$/i;

export function normalizeCommandKey(value) {
  return String(value || '').trim().toLowerCase().replaceAll(' ', '_')
    .replaceAll('ä', 'ae').replaceAll('ö', 'oe').replaceAll('ü', 'ue').replaceAll('ß', 'ss')
    .replace(/[^a-z0-9_-]/g, '');
}

export function resolveCommandKey(commands, value) {
  if (Object.hasOwn(commands || {}, value)) return value;
  const normalized = normalizeCommandKey(value);
  const matches = Object.keys(commands || {}).filter((key) => normalizeCommandKey(key) === normalized);
  return matches.length === 1 ? matches[0] : null;
}

export function isCommandType(value) {
  return COMMAND_TYPES.includes(value);
}

export function readCommandTarget(command = {}) {
  const loxone = command.loxone || {};
  const type = normalizeCommandType(
    loxone.type || command.loxoneType || command.type || (loxone.path || command.loxonePath ? 'raw' : 'changeTo')
  );

  return {
    type,
    uuid: normalizeLoxoneUuid(loxone.uuid || command.loxoneUuid || ''),
    value: loxone.value ?? loxone.command ?? command.loxoneCommand ?? '',
    path: loxone.path || command.loxonePath || ''
  };
}

export function readCommandOffTarget(command = {}) {
  const loxone = command.loxone || {};
  const target = readCommandTarget(command);
  const type = target.type;

  return {
    type,
    uuid: normalizeLoxoneUuid(loxone.offUuid || target.uuid || ''),
    value: loxone.offValue ?? loxone.offCommand ?? '',
    path: loxone.offPath || ''
  };
}

export function hasCommandOffTarget(command = {}) {
  const target = readCommandOffTarget(command);
  if (target.type === 'raw') return Boolean(String(target.path || '').trim());
  if (target.type === 'pulse') return false;
  return Boolean(String(target.value ?? '').trim());
}

export function normalizeCommandType(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'changeto' || raw === 'change_to') return 'changeTo';
  if (raw === 'command' || raw === 'direct') return 'direct';
  if (raw === 'pulse') return 'pulse';
  if (raw === 'raw' || raw === 'path') return 'raw';
  return raw || 'changeTo';
}

export function normalizeLoxoneUuid(value) {
  const raw = String(value || '').trim();
  const segment = raw.replace(/^\/?jdev\/sps\/io\//i, '').split('/')[0].trim();
  return segment.toLowerCase();
}

export function isValidLoxoneUuid(value) {
  return LOXONE_UUID_PATTERN.test(String(value || '').trim());
}
