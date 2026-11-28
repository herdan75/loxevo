import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { TtsService, parseAlexaCookieFile } from '../src/tts.js';
import { refreshRemoteInventory, TESTED_ALEXA_REMOTE_VERSION } from '../src/alexa-remote-adapter.js';
import { DeviceIdRegistry, allocateLegacyDeviceId } from '../src/device-ids.js';
import { AlexaBridgeService, isSsdpPortInUseError } from '../src/alexa-bridge.js';
import { appendEvent, MAX_EVENTS, MAX_EVENT_BYTES } from '../src/event-buffer.js';
import { LoxoneClient } from '../src/loxone.js';
import { claimConfirmationTargets, planCommandConfirmation, createConfirmationBursts } from '../src/command-utils.js';
import { normalizeConfig, validateConfig } from '../src/config.js';
import { DiscoveryControl } from '../src/discovery-control.js';
import { createServer } from 'node:http';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'loxevo-stability-'));
  const root = { tts: { enabled: true, cookieFile: join(dir, 'Node.txt'), defaultDevices: ['A'], allDevices: [], alarmDevices: [] }, alexaBridge: {} };
  const service = new TtsService(root, { commandTimeoutMs: 30, initTimeoutMs: 30 });
  t.after(async () => { await service.dispose(); await rm(dir, { recursive: true, force: true }); });
  return { service, dir, root };
}

test('confirmation policy keeps configured texts and never reinitializes Alexa', async (t) => {
  const { service, root } = await fixture(t);
  const command = { confirmation: { enabled: true, text: 'OK' } };
  assert.equal(planCommandConfirmation(command).text, 'OK');
  assert.deepEqual(planCommandConfirmation(command, true), { kind: 'text', text: 'OK', generic: true, device: null });
  assert.equal(planCommandConfirmation(command, true, true), null);
  for (const text of ['OK', 'okay!', 'O. K.']) {
    assert.equal(planCommandConfirmation({ confirmation: { enabled: true, text } }).text, text);
  }
  command.confirmation.text = 'OK, das Licht ist aus.';
  assert.equal(planCommandConfirmation(command).text, command.confirmation.text);
  assert.equal(planCommandConfirmation(command, false), null);
  command.confirmation.enabled = false;
  assert.equal(planCommandConfirmation(command), null);
  const next = { ...root, commands: {}, loxone: { baseUrl: 'http://localhost' }, tts: { ...root.tts, commandConfirmationMode: 'custom' } };
  assert.equal(service.requiresRestart(next), false);
  assert.doesNotThrow(() => validateConfig(next));
  next.tts.commandConfirmationMode = 'unexpected';
  assert.throws(() => validateConfig(next), /Modus/);
  delete next.tts.commandConfirmationMode;
  next.tts.allowCommandAnnouncements = false;
  assert.equal(service.requiresRestart(next), false);
  next.tts.allowCommandAnnouncements = 'false';
  assert.throws(() => validateConfig(next), /Wahrheitswert/);
});

test('legacy muted text becomes a dormant card choice once; freetext, phrases, devices and global mute survive', () => {
  for (const mode of [undefined, 'custom', 'configured', 'alexa']) {
    const config = { tts: { commandConfirmationMode: mode }, commands: {} };
    for (const [key, details] of Object.entries({ ok: { text: 'O. K.' }, free: { text: 'Lüftung läuft' }, phrase: { kind: 'phrase', text: 'OK' } })) {
      config.commands[key] = { category: 'Lüftung', confirmation: { enabled: true, device: 'Echo', ...details } };
    }
    normalizeConfig(config);
    assert.equal(config.tts.allowCommandAnnouncements, mode !== 'alexa');
    assert.ok(!('commandConfirmationMode' in config.tts));
    assert.deepEqual(config.commands.ok.confirmation, { enabled: ['configured', 'alexa'].includes(mode), text: 'O. K.', device: 'Echo' });
    assert.equal(config.commands.free.confirmation.enabled, true);
    assert.equal(config.commands.phrase.confirmation.enabled, true);
    const snapshot = structuredClone(config); normalizeConfig(config); assert.deepEqual(config, snapshot);
    config.commands.ok.confirmation.enabled = true; normalizeConfig(config);
    assert.equal(config.commands.ok.confirmation.enabled, true);
  }
});

test('migration disables only existing lighting card announcements and never overrides a later opt-in', () => {
  for (const light of [{ category: ' LiChT ' }, { function: 'light' }, { function: 'LightControllerV2' }, { category: 'Beleuchtung' }]) {
    for (const kind of ['text', 'phrase']) {
      const other = { label: 'Licht aus im Namen', category: 'Reinigung', confirmation: { enabled: true, kind, text: 'Beliebiger Freitext' } };
      const config = { commands: { light: structuredClone({ ...other, ...light }), other } };
      normalizeConfig(config);
      assert.deepEqual(config.commands.light.confirmation, { ...other.confirmation, enabled: false });
      assert.equal(planCommandConfirmation(config.commands.light), null);
      config.commands.light.confirmation.enabled = true;
      const saved = JSON.parse(JSON.stringify(config)); normalizeConfig(saved);
      assert.equal(planCommandConfirmation(saved.commands.light).kind, kind);
      assert.equal(planCommandConfirmation(other).kind, kind);
    }
  }
});

test('an explicit phrase ignores the retained OK, never overrides mute and never needs a text', () => {
  for (const text of ['OK', 'Eigener Text', undefined]) {
    const command = { confirmation: { enabled: true, kind: 'phrase', device: ' K ', text } };
    assert.deepEqual(planCommandConfirmation(command), { kind: 'phrase', generic: true, device: 'K' });
    assert.equal(planCommandConfirmation(command, true, true), null);
    assert.equal(planCommandConfirmation(command, false), null);
    command.confirmation.enabled = false;
    assert.equal(planCommandConfirmation(command), null);
  }
});

test('confirmation bursts use arrival time, direction and targets, never delay or extend the window', () => {
  const capture = createConfirmationBursts();
  const a = capture(false, 0), b = capture(false, 1999), on = capture(true, 1999), next = capture(false, 2000);
  assert.deepEqual(claimConfirmationTargets(b, ['B', 'A', 'B']), ['B', 'A']);
  assert.deepEqual(claimConfirmationTargets(next, ['A', 'B']), ['A', 'B']);
  assert.deepEqual(claimConfirmationTargets(a, ['A', 'B']), []);
  assert.deepEqual(claimConfirmationTargets(a, ['A', 'C']), ['C']);
  assert.deepEqual(claimConfirmationTargets(a, ['A']), []);
  assert.deepEqual(claimConfirmationTargets(on, ['A']), ['A']);
  assert.deepEqual(claimConfirmationTargets(on, ['A', 'B']), ['B']);
});

test('phrase builds one curated sequence for the selected echo even in overlapping targets', async (t) => {
  const { service } = await fixture(t);
  const AlexaRemote = createRequire(import.meta.url)('alexa-remote2');
  const remote = new AlexaRemote();
  remote.serialNumbers = { A: { serialNumber: 'A', deviceType: 'echo', deviceOwnerCustomerId: 'fixture' }, group: { clusterMembers: ['A'] } };
  remote.ownerCustomerId = 'fixture';
  service.ready = true; service.remote = remote;
  const nodes = [];
  remote.sendSequenceNode = async (node) => { nodes.push(node); };
  await service.speakConfirmationPhrase(['group', 'A']);
  assert.equal(nodes.length, 1);
  const [{ type, operationPayload: payload }] = nodes;
  assert.equal(type, 'Alexa.CannedTts.Speak');
  assert.equal(payload.deviceSerialNumber, 'A');
  assert.equal(payload.locale, service.getLocale());
  assert.match(payload.cannedTtsStringId, /category-confirmations\//);
  assert.equal(payload.textToSpeak, undefined);
  const calls = [];
  service.remote = { sendSequenceCommand: (device, command, value, cb) => { calls.push([device, command, value]); cb(new Error('not supported')); } };
  await assert.rejects(service.speakConfirmationPhrase(['A']));
  assert.deepEqual(calls, [['A', 'curatedtts', 'confirmations']]);
});

test('overlapping native groups and repeated fallback targets speak once per device per request', async (t) => {
  const { service } = await fixture(t);
  const serialNumbers = {
    group: { clusterMembers: ['inner', 'A'] }, inner: { clusterMembers: ['A', 'B'] },
    A: { deviceType: 'echo' }, B: { deviceType: 'echo' }
  };
  const nodes = [];
  service.ready = true;
  service.remote = { serialNumbers, ownerCustomerId: 'fixture', sendSequenceNode: async (node) => { nodes.push(node); } };
  await service.speak('OK', ['group', 'A', 'inner']);
  assert.deepEqual(nodes[0].nodesToExecute.map((node) => node.operationPayload.deviceSerialNumber), ['A', 'B']);
  serialNumbers.inner.clusterMembers.push('group');
  await assert.rejects(service.speak('test', ['group']));
  assert.equal(nodes.length, 1);
  const calls = [];
  service.remote = { sendSequenceCommand: (device, _type, _text, callback) => { calls.push(device); callback(); } };
  for (let i = 0; i < 2; i++) await service.speak('OK', [' A', 'A', 'B']);
  assert.deepEqual(calls, ['A', 'B', 'A', 'B']);
});

test('discovery requires a helper status and does not follow redirects', async (t) => {
  let mode = 'redirect'; const paths = [];
  const server = createServer((req, res) => {
    paths.push(req.url);
    if (mode === 'redirect') res.writeHead(302, { location: '/wrong' }).end();
    else res.end(mode === 'invalid' ? '<html></html>' : '{"ready":true}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const client = new DiscoveryControl({ discovery: { helperUrl: 'http://127.0.0.1:' + server.address().port } });
  assert.equal((await client.start()).available, false);
  mode = 'invalid'; assert.equal((await client.getStatus()).available, false);
  mode = 'valid'; assert.equal((await client.getStatus()).ready, true);
  assert.deepEqual(paths, ['/start', '/status', '/status']);
});

test('failed candidate credentials never replace the ready owner; later refresh still persists', async (t) => {
  const { service } = await fixture(t);
  const active = new EventEmitter();
  active.cookieData = { localCookie: 'session=active', refreshToken: 'old', tokenDate: 1000 };
  service.remote = active; service.ready = true; service.initSequence = 1;
  service.remoteGenerations.set(active, 1);
  await service.persistCookie();
  const candidate = new EventEmitter();
  service.attachCookiePersistence(candidate, service.auth);
  candidate.init = (_options, callback) => {
    candidate.cookieData = { localCookie: 'session=failed-candidate', refreshToken: 'bad' };
    candidate.emit('cookie', candidate.cookieData.localCookie, 'candidate-csrf');
    callback(new Error('init failed'));
  };
  service.initSequence = 2;
  assert.equal((await service.initializeRemoteCandidate(candidate, service.auth, { sequence: 2 })).ok, false);
  await service.cookieWriteQueue;
  assert.equal(JSON.parse(await readFile(service.config.cookieFile, 'utf8')).localCookie, 'session=active');
  await service.disposeRemote(candidate);
  await service.applyRefreshedCookieData({ localCookie: 'session=fresh', refreshToken: 'fresh', tokenDate: 2000 });
  assert.equal(JSON.parse(await readFile(service.config.cookieFile, 'utf8')).refreshToken, 'fresh');
});

test('accepted candidate persists staged cookie event fields', async (t) => {
  const { service } = await fixture(t);
  service.remote = {}; service.ready = true; service.initSequence = 1;
  const remote = new EventEmitter(); service.attachCookiePersistence(remote, {});
  remote.init = (_options, callback) => { remote.emit('cookie', 'session=accepted', 'accepted-csrf'); callback(); };
  await service.initializeRemoteCandidate(remote, {}, { sequence: 1 });
  await service.cookieWriteQueue;
  await service.commitRemoteCandidate(remote, {});
  const saved = JSON.parse(await readFile(service.config.cookieFile, 'utf8'));
  assert.equal(saved.localCookie, 'session=accepted'); assert.equal(saved.csrf, 'accepted-csrf');
});

test('new cookie event during old remote disposal wins over staged candidate data', async (t) => {
  const { service } = await fixture(t);
  const remote = new EventEmitter(); service.attachCookiePersistence(remote, {});
  service.remote = { stop: async () => { remote.emit('cookie', 'session=latest', 'latest'); await service.cookieWriteQueue; } };
  service.ready = true; service.initSequence = 1;
  remote.init = (_options, callback) => { remote.emit('cookie', 'session=staged', 'staged'); callback(); };
  await service.initializeRemoteCandidate(remote, {}, { sequence: 1 }); await service.cookieWriteQueue;
  await service.commitRemoteCandidate(remote, {}); await service.cookieWriteQueue;
  assert.equal(JSON.parse(await readFile(service.config.cookieFile, 'utf8')).localCookie, 'session=latest');
});

test('native media callback restores volume including zero and propagates auth errors', async (t) => {
  const { service } = await fixture(t);
  const require = createRequire(import.meta.url);
  const remote = new (require('alexa-remote2'))(); service.remote = remote;
  remote.find = () => ({ serialNumber: 'A', deviceType: 'test' });
  remote.httpsGet = (_path, callback) => callback(null, { volume: 0 });
  assert.equal(await service.readCurrentVolume({ serialNumber: 'A' }), 0);
  remote.httpsGet = (_path, callback) => callback(new Error('401 Unauthorized'));
  await assert.rejects(service.readCurrentVolume({ serialNumber: 'A' }), /401/);
});

test('retired inventory completion cannot damage or clear a newer pending refresh', async (t) => {
  const { service } = await fixture(t);
  let finishOld, finishNew;
  const old = { getDevices: (callback) => { finishOld = callback; } };
  const next = { getDevices: (callback) => { finishNew = callback; } };
  service.remote = old;
  const before = service.refreshDeviceInventory(); const rejected = assert.rejects(before, /ersetzt/);
  service.remote = next; service.inventoryReady = true;
  const after = service.refreshDeviceInventory();
  finishOld(null, { devices: [{ serialNumber: 'OLD', deviceType: 'test' }] }); await rejected;
  assert.equal(service.inventoryReady, true); assert.equal(service.inventoryRefreshRemote, next);
  assert.ok(service.inventoryRefreshPromise);
  finishNew(null, { devices: [{ serialNumber: 'NEW', deviceType: 'test' }] }); await after;
  assert.equal(service.inventoryReady, true); assert.ok(service.lastInventoryRefreshAt);
});

test('missing target leaves a healthy Echo and the ready session available', async (t) => {
  const { service } = await fixture(t);
  service.ready = true;
  const a = { serialNumber: 'A', deviceType: 'echo', deviceOwnerCustomerId: 'test' };
  let sent = 0, refreshes = 0;
  service.remote = { serialNumbers: { A: a }, getDevices: (cb) => { refreshes++; cb(null, { devices: [a] }); }, sendSequenceNode: async () => { sent++; } };
  await assert.rejects(service.speak('Test', ['absent']));
  assert.equal(service.getStatus().ready, true);
  assert.deepEqual(service.getStatus().missingTargets, ['absent']);
  await service.speak('Test', ['A']);
  assert.equal(refreshes, 1); assert.equal(sent, 1);
});

test('alarms restore real zero but never treat unknown volume as muted', async (t) => {
  const { service } = await fixture(t); const events = [];
  service.handlers.addEvent = (e) => events.push(e);
  const target = { serialNumber: 'A', customerId: 'test', deviceType: 'echo' };
  for (const value of [null, '', ' ', false, -1, 120, undefined]) {
    service.remote = { getMedia: (_, cb) => cb(null, { volume: value }) };
    const seq = await service.buildNativeSpeakAtVolumeNode('Alarm', 90, [target]);
    assert.equal(seq.nodesToExecute.length, 2);
    assert.ok(JSON.stringify(seq).includes('Alexa.Speak'));
  }
  assert.equal(events.filter((e) => e.type === 'tts-volume').length, 7);
  service.remote = { getMedia: (_, cb) => cb(null, { volume: 0 }) };
  assert.equal((await service.buildNativeSpeakAtVolumeNode('Alarm', 90, [target])).nodesToExecute.length, 3);
});

test('final unauthorized result is bounded and no longer READY; non-auth errors preserve auth', async (t) => {
  const { service } = await fixture(t);
  service.remote = {}; service.ready = true; service.authState = 'READY';
  service.refreshExistingRemoteAuth = async () => true;
  service.refreshAuth = async () => {};
  let attempts = 0;
  await assert.rejects(service.withAuthRetry('test', async () => { attempts++; throw new Error('401 Unauthorized'); }), /401/);
  assert.equal(attempts, 3); assert.equal(service.ready, false); assert.equal(service.authState, 'ERROR');
  service.ready = true;
  await assert.rejects(service.withAuthRetry('test', async () => { throw new Error('network timeout'); }), /network/);
  assert.equal(service.ready, true);
});

test('legacy command keys execute by exact name or canonical alias without migration', async () => {
  const commands = { 'Licht Küche': { enabled: true, loxone: { type: 'direct', uuid: '16aad661-0377-5ccb-ffffba27bfcae6ca', value: 'on', offValue: 'off' } } };
  const client = new LoxoneClient({ loxone: { baseUrl: 'http://miniserver.invalid', dryRun: true }, commands });
  assert.equal((await client.runCommand('Licht Küche')).key, 'Licht Küche');
  assert.equal((await client.runCommand('licht_kueche')).key, 'Licht Küche');
  assert.equal((await client.runCommandOff('licht_kueche')).command, 'off');
  assert.deepEqual(Object.keys(commands), ['Licht Küche']);
  await assert.rejects(client.runCommand('unknown'), /Unbekannter/);
});

test('cached TTS inventory distinguishes Echo families and groups without exporting their members', async (t) => {
  const { service } = await fixture(t);
  service.remote = { serialNumbers: {
    a: { accountName: 'Küche', deviceFamily: 'ECHO', deviceTypeFriendlyName: 'Lautsprecher', parentClusters: ['g'] },
    g: { accountName: 'Wohnbereich', clusterMembers: ['a'] },
    wha: { accountName: 'Oben', deviceFamily: 'WHA', clusterMembers: [] },
    app: { accountName: 'This Device', deviceFamily: 'MOBILE', clusterMembers: [] }
  } };
  const devices = await service.getDeviceInventory({ refresh: false });
  assert.deepEqual(devices.filter(d => d.isGroup).map(d => d.serial).sort(), ['g', 'wha']);
  assert.equal(devices.find(d => d.serial === 'a').family, 'ECHO');
  assert.ok(devices.every(d => !('clusterMembers' in d)));
});

test('TTS target preview shares native group deduplication without invoking Amazon', async (t) => {
  const { service } = await fixture(t);
  service.remote = { serialNumbers: {
    group: { serialNumber: 'group', accountName: 'Gruppe', clusterMembers: ['A', 'B'] },
    A: { serialNumber: 'A', deviceType: 'echo', deviceOwnerCustomerId: 'test', accountName: 'Küche' },
    B: { serialNumber: 'B', deviceType: 'echo', deviceOwnerCustomerId: 'test', accountName: 'Bad' }
  } };
  const before = JSON.stringify(service.remote.serialNumbers);
  const preview = service.previewTargets('speak', ['group', 'A']);
  assert.equal(preview.resolved, true); assert.deepEqual(preview.effective.map((device) => device.serial), ['A', 'B']);
  assert.equal(service.previewTargets('speak', ['missing']).resolved, false);
  assert.equal(JSON.stringify(service.remote.serialNumbers), before); assert.equal(service.lastDelivery, null);
});

test('cookie updates use canonical state, serialize and ignore retired generations', async (t) => {
  const { service } = await fixture(t);
  const remote = new EventEmitter();
  const oldAuth = parseAlexaCookieFile(JSON.stringify({ localCookie: 'session=old', refreshToken: 'old', tokenDate: 1000, deviceSerial: 'test' }));
  service.remote = remote; service.auth = oldAuth;
  service.attachCookiePersistence(remote, oldAuth);
  remote.cookieData = { localCookie: 'session=new', refreshToken: 'new', tokenDate: 2000 };
  await service.persistCookie();
  remote.cookieData = undefined;
  remote.emit('cookie', 'session=latest', 'csrf=new');
  await service.cookieWriteQueue;
  const data = JSON.parse(await readFile(service.config.cookieFile, 'utf8'));
  assert.equal(data.refreshToken, 'new'); assert.equal(data.localCookie, 'session=latest'); assert.equal(data.tokenDate, 2000);
  assert.equal(await service.persistCookie(), false);
  await service.disposeRemote(remote);
  assert.equal(remote.listenerCount('cookie'), 0);
  assert.equal(await service.persistCookie('session=retired', '', null, remote, oldAuth), false);
});

test('dispose stops proxy AND remote and cancels a hanging init', async (t) => {
  const { service } = await fixture(t);
  const remote = new EventEmitter();
  let proxyStops = 0, stops = 0;
  remote.stopProxyServer = () => { proxyStops++; }; remote.stop = () => { stops++; };
  remote.init = () => {};
  service.remote = remote; service.attachCookiePersistence(remote, {});
  const pending = service.initializeRemoteCandidate(remote, {});
  await service.dispose();
  assert.equal((await pending).ok, false);
  assert.equal(proxyStops, 1); assert.equal(stops, 1);
  assert.equal(service.initCancellations.size, 0);
  await service.dispose(); assert.equal(stops, 1);
});

test('in-place refresh still persists after a generated candidate became the cookie owner', async (t) => {
  const { service } = await fixture(t);
  const remote = new EventEmitter(); service.remote = remote; service.initSequence = 3;
  service.remoteGenerations.set(remote, 3);
  remote.cookieData = { localCookie: 'session=initial', refreshToken: 'one', tokenDate: 1000 };
  await service.persistCookie();
  await service.applyRefreshedCookieData({ localCookie: 'session=refreshed', refreshToken: 'two', tokenDate: 2000 });
  const data = JSON.parse(await readFile(service.config.cookieFile, 'utf8'));
  assert.equal(data.refreshToken, 'two'); assert.equal(service.auth.cookieData.refreshToken, 'two');
  await service.applyRefreshedCookieData({ localCookie: 'session=next', refreshToken: null, tokenDate: null });
  assert.equal(service.auth.cookieData.refreshToken, 'two'); assert.equal(service.auth.cookieData.tokenDate, 2000);
});

test('proxy cookie completion waits for verified auth and can retry the same cookie later', async (t) => {
  const { service } = await fixture(t);
  const remote = new EventEmitter(); let authenticated = false;
  remote.cookieData = { localCookie: 'session=new', refreshToken: 'test' };
  remote.checkAuthentication = (callback) => callback(authenticated);
  remote.getDevices = (callback) => callback(null, { devices: [{ serialNumber: 'A', deviceType: 'test' }] });
  service.auth = { cookie: '', originalData: null };
  service.loginProxySession = { remote, auth: service.auth, sequence: 1 };
  service.initSequence = 1; service.remoteGenerations.set(remote, 1); service.attachCookiePersistence(remote, service.auth);
  service.loginProxyActive = true; service.loginProxyStartedAt = new Date().toISOString();
  assert.equal(await service.tryCompleteLoginProxySessionFromCookie(), false);
  assert.equal(service.ready, false); assert.equal(service.loginProxyActive, true);
  authenticated = true;
  assert.equal(await service.tryCompleteLoginProxySessionFromCookie(), true);
  assert.equal(service.remote, remote); assert.equal(service.ready, true);
});

test('missing cookie can start proxy auth and malformed JSON never leaks its contents', async (t) => {
  const { service } = await fixture(t);
  assert.equal((await service.readAlexaCookieAuth()).cookie, '');
  assert.throws(() => parseAlexaCookieFile('{"localCookie":"SECRET"'), (error) => !error.message.includes('SECRET'));
  assert.throws(() => parseAlexaCookieFile('<html>login page</html>'));
});

test('repeated candidate swaps leave only the active listener and no retired timers', async (t) => {
  const { service } = await fixture(t);
  const retired = [];
  for (let i = 1; i <= 30; i++) {
    const remote = new EventEmitter(); remote.stops = 0; remote.stop = () => { remote.stops++; }; remote.stopProxyServer = () => {};
    remote.serialNumbers = { A: {} }; remote.cookieData = { localCookie: `session=${i}`, tokenDate: i };
    service.initSequence = i; service.remoteGenerations.set(remote, i); service.attachCookiePersistence(remote, {});
    await service.commitRemoteCandidate(remote, {}); retired.push(remote);
  }
  assert.equal(service.cookieListeners.size, 1);
  assert.ok(retired.slice(0, -1).every((remote) => remote.listenerCount('cookie') === 0 && remote.stops === 1));
  await service.dispose(); assert.equal(service.authRefreshTimer, null); assert.equal(service.cookieListeners.size, 0);
});

test('late candidate cannot replace a newer remote', async (t) => {
  const { service } = await fixture(t);
  const old = new EventEmitter(); old.stop = () => {}; service.remoteGenerations.set(old, 1); service.initSequence = 2;
  const active = {}; service.remote = active;
  assert.equal(await service.commitRemoteCandidate(old, {}), false);
  assert.equal(service.remote, active);
});

test('list-only configuration changes retain auth instance; auth changes require disposal', async (t) => {
  const { service, root } = await fixture(t);
  const next = structuredClone(root); next.tts.defaultDevices = ['B'];
  assert.equal(service.requiresRestart(next), false); service.configure(next);
  assert.deepEqual(service.config.defaultDevices, ['B']);
  next.tts = { ...next.tts, enabled: false };
  assert.equal(service.requiresRestart(next), true);
});

test('native dispatch waits for acknowledgment and never treats a returned Remote as success', async (t) => {
  const { service } = await fixture(t);
  await assert.rejects(service.sendNativeSequence({}, () => new EventEmitter()), { code: 'TTS_TIMEOUT' });
  await assert.rejects(service.sendNativeSequence({}, (_node, callback) => setTimeout(() => callback(new Error('denied')), 10)), /denied/);
  await service.sendNativeSequence({}, (_node, callback) => callback(null, {}));
});

test('partial target failure is explicit and never repeats a successful fallback target', async (t) => {
  const { service } = await fixture(t);
  const calls = [];
  service.remote = { sendSequenceCommand: (device, _type, _text, callback) => { calls.push(device); callback(device === 'B' ? new Error('401 Unauthorized') : null); } };
  let refreshes = 0;
  service.refreshExistingRemoteAuth = async () => { refreshes++; return true; };
  service.refreshAuth = async () => { refreshes++; };
  await assert.rejects(service.sendSequenceToTargets('speak', 'test', ['A', 'B']), (error) => error.delivery.status === 'partial' && error.delivery.confirmed === 1);
  assert.equal(calls.filter((device) => device === 'A').length, 1);
  assert.ok(refreshes > 0);
});

test('concurrent forced recovery is not lost behind an in-place refresh and remains single-flight', async (t) => {
  const { service } = await fixture(t);
  let release; const wait = new Promise((resolve) => { release = resolve; });
  const modes = [];
  service.refreshAuthInternal = async (_reason, _error, options) => { modes.push(Boolean(options.forceCandidate)); if (modes.length === 1) await wait; };
  const scheduled = service.refreshAuth('scheduled-refresh');
  const forced = [service.refreshAuth('401', null, { forceCandidate: true }), service.refreshAuth('401', null, { forceCandidate: true })];
  release(); await Promise.all([scheduled, ...forced]);
  assert.deepEqual(modes, [false, true]);
});

test('tested AlexaRemote inventory adapter removes stale entries and fails closed on request errors', async () => {
  const require = createRequire(import.meta.url);
  assert.equal(require('alexa-remote2/package.json').version, TESTED_ALEXA_REMOTE_VERSION);
  const Remote = require('alexa-remote2'); const remote = new Remote();
  remote.serialNumbers = { stale: { serialNumber: 'stale' } };
  remote.getDevices = (callback) => callback(null, { devices: [
    { serialNumber: 'group', accountName: 'Group', deviceType: 'group', appDeviceList: [{ serialNumber: 'A', accountName: 'Stale child name', deviceType: 'echo' }] },
    { serialNumber: 'A', accountName: 'Test', deviceType: 'echo', deviceTypeFriendlyName: 'Echo', deviceOwnerCustomerId: 'test', clusterMembers: [], parentClusters: [], capabilities: [] }
  ] });
  await refreshRemoteInventory(remote);
  assert.equal(remote.find('A').accountName, 'Test'); assert.equal(remote.find('stale'), undefined);
  assert.equal(remote.find('Test (Echo)').serialNumber, 'A');
  remote.getDevices = (callback) => callback(new Error('401 Unauthorized'));
  await assert.rejects(refreshRemoteInventory(remote), /401/);
  assert.ok(remote.find('A'));
  remote.stop();
});

test('unknown device triggers one inventory reload without creating a new Remote', async (t) => {
  const { service } = await fixture(t);
  const remote = { serialNumbers: {}, getDevices: (callback) => callback(null, { devices: [{ serialNumber: 'A', deviceType: 'echo' }] }) };
  service.remote = remote; let attempts = 0;
  await service.withDeviceRecovery(async () => { attempts++; if (!remote.serialNumbers.A) throw new Error('Unknown Device or Serial number'); });
  assert.equal(service.remote, remote); assert.equal(attempts, 2); assert.equal(service.inventoryReady, true);
});

test('ID migration matches legacy algorithm and reserves removed or colliding identities', async (t) => {
  const { dir } = await fixture(t);
  const path = join(dir, 'ids.json'); const registry = new DeviceIdRegistry(path);
  const commands = { alpha: {}, beta: {} }; const used = new Set();
  const expected = Object.fromEntries(Object.keys(commands).sort((a, b) => a.localeCompare(b)).map((key) => [key, allocateLegacyDeviceId(key, used)]));
  await registry.load(commands); assert.deepEqual(registry.ids, expected);
  await registry.sync({ aardvark: {}, beta: {} }); assert.equal(registry.get('alpha'), expected.alpha);
  assert.notEqual(registry.get('aardvark'), expected.alpha);
  await assert.rejects(registry.import({ version: 1, ids: { other: expected.alpha } }), /bereits/);
  const reloaded = new DeviceIdRegistry(path); await reloaded.load(commands); assert.deepEqual(reloaded.ids, registry.ids);
  await writeFile(path, '{broken'); const broken = new DeviceIdRegistry(path);
  await assert.rejects(broken.load(commands)); assert.equal(broken.get('beta'), null);
});

test('Hue on/off/on requests execute in order and failed output never changes confirmed state', async () => {
  const calls = [];
  const bridge = new AlexaBridgeService({ alexaBridge: {} }, { executeCommand: async (_key, options) => { calls.push(options.offTarget); } });
  bridge.getDevices = () => [{ id: '1', commandKey: 'light', alexaMode: 'switch' }]; bridge.hasInlineOffTarget = () => true;
  const helpers = { sendJson: () => {} };
  for (const on of [true, false, true, true]) await bridge.handleLightState(null, '1', { on }, helpers);
  await bridge.drainCommands(); assert.deepEqual(calls, [false, true, false]); assert.equal(bridge.getDeviceOnState('1'), true);
  bridge.handlers.executeCommand = async () => { throw new Error('Miniserver refused'); };
  await bridge.handleLightState(null, '1', { on: false }, helpers); await bridge.drainCommands(); assert.equal(bridge.getDeviceOnState('1'), true);
  await bridge.stop();
});

test('a corrupt ID registry never advertises an empty successful Hue inventory', async () => {
  const events = [];
  const bridge = new AlexaBridgeService({ alexaBridge: { enabled: true } }, {
    getDeviceIdError: () => 'ID registry unavailable', addEvent: (event) => events.push(event)
  });
  await bridge.start();
  assert.equal(bridge.ready, false);
  assert.equal(events[0].status, 'error');
  for (const path of ['/api/test', '/api/test/lights', '/description.xml']) {
    let response;
    await bridge.handleHttp({ method: 'GET' }, null, new URL(path, 'http://localhost'), path.split('/').filter(Boolean), async () => '', {
      sendJson: (_res, body, status) => { response = { body, status }; }
    });
    assert.equal(response.status, 503);
    assert.equal(response.body[0].error.type, 901);
  }
  await bridge.stop();
});

test('adding an alphabetically earlier hash collision never retargets an existing Alexa ID', async (t) => {
  const { dir } = await fixture(t);
  const registry = new DeviceIdRegistry(join(dir, 'collision.json'));
  const seen = new Map(); let pair;
  for (let i = 0; i < 64001; i++) {
    const key = `key_${i}`; const id = allocateLegacyDeviceId(key, new Set());
    if (seen.has(id)) { pair = [key, seen.get(id)].sort((a, b) => a.localeCompare(b)); break; }
    seen.set(id, key);
  }
  assert.ok(pair);
  await registry.load({ [pair[1]]: {} }); const original = registry.get(pair[1]);
  assert.equal(registry.getKey(original), pair[1]);
  await registry.sync({ [pair[0]]: {}, [pair[1]]: {} });
  assert.equal(registry.get(pair[1]), original); assert.notEqual(registry.get(pair[0]), original);
  assert.equal(registry.getKey(registry.get(pair[0])), pair[0]);
});

test('SSDP port conflicts do not hide permission or unrelated bind failures', () => {
  assert.equal(isSsdpPortInUseError({ code: 'EADDRINUSE' }), true);
  assert.equal(isSsdpPortInUseError('bind UDP 1900 failed: Address in use'), true);
  assert.equal(isSsdpPortInUseError('bind UDP 1900 failed: Permission denied'), false);
});

test('event buffer bounds count and bytes, sanitizes secrets and retains error category', () => {
  const events = [];
  for (let i = 0; i < 400; i++) appendEvent(events, { type: 'tts-auth', status: 'refresh-failed', text: 'x'.repeat(20000), payload: { cookie: 'secret' } });
  assert.equal(events.length, MAX_EVENTS);
  assert.ok(events.every((event) => Buffer.byteLength(JSON.stringify(event)) <= MAX_EVENT_BYTES));
  assert.equal(events[0].type, 'tts-auth'); assert.equal(events[0].severity, 'error');
  assert.ok(!JSON.stringify(events).includes('secret'));
});
