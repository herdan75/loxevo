import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createServer as httpServer } from 'node:http';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { scryptSync, createHash } from 'node:crypto';

async function start(t, { brokenAdmin = false, adminRecord, delayTts = false, speech = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'loxevo-http-'));
  const probe = createServer(); await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve)); const port = probe.address().port; await new Promise((resolve) => probe.close(resolve));
  const configPath = join(dir, 'config.json');
  const config = { server: { port, name: 'HTTP test' }, loxone: { baseUrl: 'http://miniserver.invalid', username: 'test-user', password: 'SECRET_HTTP', dryRun: true }, commands: {}, tts: { enabled: false, cookieFile: join(dir, 'Node.txt') }, alexaBridge: { enabled: true, advertisePort: port, advertiseIp: '127.0.0.1' }, discovery: { helperEnabled: false } };
  await writeFile(configPath, JSON.stringify(config));
  if (brokenAdmin) await writeFile(join(dir, 'admin-token.json'), '{broken');
  if (adminRecord) await writeFile(join(dir, 'admin-token.json'), JSON.stringify(adminRecord));
  const child = spawn(process.execPath, ['test-support/http-server.mjs'], { env: { ...process.env, CONFIG_PATH: configPath, PORT: String(port), LOXEVO_ADMIN_TOKEN: '', LOXEVO_ADMIN_TOKEN_FILE: join(dir, 'admin-token.json'), TEST_DELAY_TTS: String(delayTts), TEST_SPEECH: String(speech) }, stdio: speech ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'] });
  let output = ''; child.stdout.on('data', (data) => { output += data; }); child.stderr.on('data', (data) => { output += data; });
  const done = new Promise((resolve) => child.once('exit', resolve));
  t.after(async () => { child.kill(); await done; await rm(dir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${url}/health`)).ok) return { url, configPath, config, output: () => output, releaseSpeech: () => child.send('release') }; } catch {} await new Promise((resolve) => setTimeout(resolve, 50)); }
  throw new Error(`Server did not start: ${output}`);
}

test('real HTTP diagnostics, validation, failures and private backup routing with Hue enabled', async (t) => {
  const { url, configPath, config } = await start(t);
  const diagnostics = await fetch(`${url}/api/diagnostics/export`);
  assert.equal(diagnostics.status, 200); const report = await diagnostics.json();
  assert.equal(report.eventBuffer.persistent, false); assert.ok(report.configSummary); assert.ok(!JSON.stringify(report).includes('SECRET_HTTP'));
  const before = await readFile(configPath, 'utf8');
  const invalid = await fetch(`${url}/api/config`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...config, server: { port: 'bad' } }) });
  assert.equal(invalid.status, 500); assert.equal(await readFile(configPath, 'utf8'), before);
  const tts = await fetch(`${url}/tts/speak`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Fixture' }) });
  assert.equal(tts.status, 500); const failure = await tts.json(); assert.ok(failure.requestId);
  const events = await (await fetch(`${url}/api/events`)).json(); assert.ok(events.some((event) => event.requestId === failure.requestId && event.type === 'tts-request'));
  const exported = await (await fetch(`${url}/api/events/export`)).json(); assert.equal(exported.eventBuffer.source, 'memory-ring-buffer');
  const valid = await fetch(`${url}/api/config`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(config) });
  assert.equal(valid.status, 200); assert.equal((await valid.json()).ok, true);
  const backup = await (await fetch(`${url}/api/backup`)).json();
  assert.deepEqual(backup.alexaDeviceIds, { version: 1, ids: {} });
  const invalidCookie = await fetch(`${url}/api/backup/restore`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...backup, cookie: { content: '{"localCookie":"SECRET_BROKEN"' } }) });
  assert.equal(invalidCookie.status, 400); assert.ok(!(await invalidCookie.text()).includes('SECRET_BROKEN'));
  const restored = await fetch(`${url}/api/backup/restore`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...backup, cookie: { content: '{"localCookie":"session=fixture"}' } }) });
  assert.equal(restored.status, 200); assert.equal((await restored.json()).cookieRestored, true);
  assert.equal(JSON.parse(await readFile(config.tts.cookieFile, 'utf8')).localCookie, 'session=fixture');
});

test('two browser revisions cannot overwrite one another, including restore and mode changes', async (t) => {
  const { url, config } = await start(t);
  const original = (await fetch(url + '/api/config')).headers.get('etag'); assert.ok(original);
  const headers = { 'if-match': original };
  const put = (name) => fetch(url + '/api/config', { method: 'PUT', headers, body: JSON.stringify({ ...config, server: { ...config.server, name } }) });
  const responses = await Promise.all([put('Browser A'), put('Browser B')]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 412]);
  const current = await fetch(url + '/api/config');
  assert.notEqual(current.headers.get('etag'), original);
  const winner = (await current.json()).server.name;
  assert.equal((await fetch(url + '/api/backup/restore', { method: 'POST', headers, body: JSON.stringify({ config }) })).status, 412);
  assert.equal((await fetch(url + '/api/dry-run', { method: 'PUT', headers, body: '{"enabled":false}' })).status, 412);
  assert.equal((await (await fetch(url + '/api/config')).json()).server.name, winner);
  config.server.port = 8181;
  const response = await fetch(url + '/api/config', { method: 'PUT', body: JSON.stringify(config) });
  assert.equal((await response.json()).config.server.port, 8181);
  const preflight = await (await fetch(url + '/api/preflight')).text();
  assert.ok(preflight.includes(`Aktiver Port: ${new URL(url).port}. Konfiguriert: 8181.`));
});

test('restore HTTP write failure keeps active config, identity mapping, revision and optional cookie unchanged', async (t) => {
  const { url, config, configPath } = await start(t);
  const revision = (await fetch(url + '/api/config')).headers.get('etag');
  const idsPath = join(dirname(configPath), 'alexa-device-ids.json');
  const before = await readFile(configPath, 'utf8'), ids = await readFile(idsPath, 'utf8');
  await writeFile(config.tts.cookieFile, '{"localCookie":"original=test"}');
  const next = structuredClone(config);
  next.tts.cookieFile = join(dirname(configPath), 'not-created', 'Node.txt');
  const result = await fetch(url + '/api/backup/restore', { method: 'POST', body: JSON.stringify({
    config: next, alexaDeviceIds: { version: 1, ids: { additional: '12345' } }, cookie: { content: '{"localCookie":"restored=test"}' }
  }) });
  assert.equal(result.status, 400);
  const current = await fetch(url + '/api/config');
  assert.equal(current.headers.get('etag'), revision);
  assert.equal((await current.json()).tts.cookieFile, config.tts.cookieFile);
  assert.equal(await readFile(configPath, 'utf8'), before);
  assert.equal(await readFile(idsPath, 'utf8'), ids);
  assert.equal(await readFile(config.tts.cookieFile, 'utf8'), '{"localCookie":"original=test"}');
});

test('unreadable admin state remains protected instead of silently disabling protection', async (t) => {
  const { url, config } = await start(t, { brokenAdmin: true });
  const status = await (await fetch(`${url}/api/admin/status`)).json(); assert.equal(status.enabled, true); assert.equal(status.manageable, false);
  const response = await fetch(`${url}/api/config`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(config) });
  assert.equal(response.status, 401);
  assert.equal((await fetch(`${url}/api/backup`)).status, 401);
  assert.equal((await fetch(`${url}/api/loxone/controls`)).status, 401);
});

test('HTTP health is available while optional TTS init is still pending', async (t) => {
  const { url, output } = await start(t, { delayTts: true });
  assert.ok(output().includes('TEST_INIT_PENDING'));
  assert.ok(!output().includes('TEST_INIT_COMPLETE'));
  assert.equal((await (await fetch(`${url}/health`)).json()).ok, true);
});

test('existing version-1 admin passwords remain valid without weakening protected routes', async (t) => {
  const token = 'fixture-admin-password'; const salt = '0123456789abcdef0123456789abcdef';
  const adminRecord = { version: 1, enabled: true, algorithm: 'scrypt', salt, key: scryptSync(token, salt, 32).toString('hex') };
  const { url } = await start(t, { adminRecord });
  for (const value of ['', 'wrong-password', 'x'.repeat(1025)]) {
    assert.equal((await fetch(`${url}/api/diagnostics/export`, { headers: { 'x-loxevo-admin-token': value } })).status, 401);
  }
  const response = await fetch(`${url}/api/diagnostics/export`, { headers: { 'x-loxevo-admin-token': token } });
  assert.equal(response.status, 200);
  const text = await response.text(); assert.ok(!text.includes(token)); assert.ok(!text.includes(adminRecord.key));
});

test('non-light group: every target switches, one OK starts immediately and speech never blocks switching', async (t) => {
  const count = 12;
  const paths = [];
  let slowResponse;
  let html = false;
  const server = httpServer((req, res) => {
    paths.push(req.url);
    if (html) res.end('<html>Login</html>');
    else if (!slowResponse && req.url.includes('/00000000-')) slowResponse = res;
    else res.end('{"LL":{"Code":"200"}}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const { url, config, output, releaseSpeech } = await start(t, { speech: true });
  config.tts = { ...config.tts, enabled: true, defaultDevices: ['Echo', 'Echo'], commandConfirmationMode: 'configured' };
  Object.assign(config.loxone, { dryRun: false, baseUrl: `http://127.0.0.1:${server.address().port}` });
  for (let i = 0; i < count; i++) config.commands['light_' + i] = {
    label: 'Lüfter ' + i, category: 'Lüftung', enabled: true, confirmation: { enabled: true, text: 'OK' },
    loxone: { type: 'direct', uuid: String(i).padStart(8, '0') + '-bbbb-cccc-dddddddddddddddd', value: 'on', offValue: 'off' }
  };
  async function save() {
    const response = await fetch(url + '/api/config', { method: 'PUT', body: JSON.stringify(config) });
    assert.equal(response.status, 200, await response.text());
  }
  async function until(check) {
    for (let i = 0; i < 100; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 30)); }
    assert.fail('Timed out waiting for local test event: ' + output());
  }
  await save();
  const lights = await (await fetch(url + '/api/loxevo/lights')).json();
  const ids = Object.keys(lights);
  assert.equal(ids.length, count);
  const events = async () => (await fetch(url + '/api/events')).json();
  const put = (id, on) => fetch(url + '/api/loxevo/lights/' + id + '/state', { method: 'PUT', body: JSON.stringify({ on }) });
  assert.deepEqual(await (await fetch(url + '/api/loxevo/lights/' + ids[0])).json(), lights[ids[0]]);
  await Promise.all(ids.map(async (id) => assert.equal((await put(id, false)).status, 200)));
  await until(() => slowResponse && paths.length === count && output().includes('TEST_SPEAK ["OK",["Echo"]]'));
  slowResponse.end('{"LL":{"Code":"200"}}');
  await until(async () => (await events()).filter((e) => e.type === 'alexa-command' && e.status === 'sent').length === count);
  assert.equal(new Set(paths).size, count); assert.ok(paths.every((p) => p.endsWith('/off')));
  assert.equal((output().match(/TEST_SPEAK/g) || []).length, 1);
  assert.ok(!(await events()).some((e) => e.type === 'alexa-confirmation'));
  releaseSpeech();
  await until(async () => (await events()).some((e) => e.type === 'alexa-confirmation' && e.durationMs >= 0));
  const commandEvents = (await events()).filter((e) => e.type === 'alexa-command' && e.status === 'sent');
  assert.ok(commandEvents.every((e) => e.durationMs >= 0 && e.queueMs >= 0));
  const spoken = (await events()).find((e) => e.type === 'alexa-confirmation');
  assert.ok(commandEvents.some((e) => e.requestId === spoken.requestId && e.receivedAt && e.confirmation.includes('angefordert')));
  assert.equal(commandEvents.filter((e) => e.confirmation.includes('zusammengefasst')).length, count - 1);
  delete config.tts.commandConfirmationMode;
  await save(); await put(ids[0], true);
  await until(async () => (await events()).some((e) => e.confirmation?.includes('keine Kartenansage')));
  assert.equal((output().match(/TEST_SPEAK/g) || []).length, 1);
  config.tts.commandConfirmationMode = 'configured'; html = true;
  await save(); await put(ids[0], false);
  await until(async () => (await events()).some((e) => e.status === 'unconfirmed' && e.requestId && e.confirmation.includes('nicht bestätigt')));
  assert.equal((output().match(/TEST_SPEAK/g) || []).length, 1);
  config.loxone.dryRun = true;
  await save(); await put(ids[0], true);
  await until(async () => (await events()).some((e) => e.type === 'alexa-command' && e.status === 'dry-run'));
  assert.equal(paths.length, count + 2); assert.equal((output().match(/TEST_SPEAK/g) || []).length, 1);
  config.loxone.dryRun = false; html = false;
  delete config.tts.commandConfirmationMode;
  config.commands.light_1.confirmation = { enabled: true, kind: 'phrase', device: 'Echo Küche', text: 'OK' };
  const phraseId = ids.find((id) => lights[id].name === 'Lüfter 1');
  assert.ok(phraseId);
  await save(); await put(phraseId, true);
  await until(async () => (await events()).some((e) => e.type === 'alexa-confirmation' && e.text === 'Alexa-Bestätigungsphrase' && e.devices[0] === 'Echo Küche'));
  assert.ok(output().includes('TEST_PHRASE ["Echo Küche"]'));
  assert.equal((output().match(/TEST_PHRASE/g) || []).length, 1);
  assert.equal((output().match(/TEST_SPEAK/g) || []).length, 1);
});

test('migrated lights switch silently; opting one back in persists and works for on and shared off actions', async (t) => {
  const paths = [];
  const server = httpServer((req, res) => { paths.push(req.url); res.end('{"LL":{"Code":"200"}}'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const { url, config, configPath, output } = await start(t, { speech: true });
  Object.assign(config.loxone, { dryRun: false, baseUrl: 'http://127.0.0.1:' + server.address().port });
  Object.assign(config.tts, { enabled: true, commandConfirmationMode: 'configured', defaultDevices: ['Echo'] });
  for (const [key, changes, prefix] of [
    ['kitchen', { category: 'LiChT', offCommand: 'scene' }, 'aaaaaaaa'],
    ['hall', { function: 'beleuchtung' }, 'bbbbbbbb'],
    ['scene', { category: 'Szene', alexaExpose: false }, 'cccccccc']
  ]) {
    config.commands[key] = { label: key, enabled: true, ...changes,
      confirmation: { enabled: true, kind: key === 'kitchen' ? 'phrase' : 'text', text: 'Geschaltet' },
      loxone: { type: 'direct', uuid: prefix + '-1111-2222-3333333333333333', value: 'on', ...(key === 'hall' ? { offValue: 'off' } : {}) }
    };
  }
  const save = await fetch(url + '/api/config', { method: 'PUT', body: JSON.stringify(config) });
  assert.equal(save.status, 200, await save.text());
  const lights = await (await fetch(url + '/api/loxevo/lights')).json();
  const ids = Object.keys(lights);
  assert.equal(ids.length, 2);
  const events = async () => (await (await fetch(url + '/api/events')).json()).filter(e => e.type === 'alexa-command' && e.status === 'sent');
  for (const on of [true, false]) {
    await Promise.all(ids.map(async id => assert.equal((await fetch(url + '/api/loxevo/lights/' + id + '/state',
      { method: 'PUT', body: JSON.stringify({ on }) })).status, 200)));
    const expected = on ? 2 : 4;
    for (let i = 0; i < 100 && (await events()).length < expected; i++) await new Promise(r => setTimeout(r, 30));
    assert.equal((await events()).length, expected);
  }
  assert.equal(paths.length, 4);
  assert.ok(paths.some(path => path.includes('cccccccc-')), 'separate off command must still execute');
  assert.ok((await events()).every(e => e.confirmation?.includes('keine Kartenansage')));
  assert.doesNotMatch(output(), /TEST_(?:SPEAK|PHRASE)/);
  const migrated = await (await fetch(url + '/api/config')).json();
  assert.equal(migrated.commands.hall.confirmation.enabled, false);
  assert.equal(migrated.commands.scene.confirmation.enabled, true);
  migrated.commands.kitchen.confirmation.enabled = true;
  const result = await fetch(url + '/api/config', { method: 'PUT', body: JSON.stringify(migrated) });
  assert.equal(result.status, 200, await result.text());
  const cold = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
    'import { loadConfig } from "./src/config.js"; console.log(JSON.stringify((await loadConfig()).commands));'],
    { env: { ...process.env, CONFIG_PATH: configPath }, encoding: 'utf8' }));
  assert.equal(cold.kitchen.confirmation.enabled, true);
  assert.equal(cold.hall.confirmation.enabled, false);
  const kitchen = ids.find(id => lights[id].name === 'kitchen');
  for (const [n, on] of [true, false].entries()) {
    await fetch(url + '/api/loxevo/lights/' + kitchen + '/state', { method: 'PUT', body: JSON.stringify({ on }) });
    for (let i = 0; i < 100 && (output().match(/TEST_PHRASE/g) || []).length < n + 1; i++) await new Promise(r => setTimeout(r, 30));
    assert.equal((output().match(/TEST_PHRASE/g) || []).length, n + 1);
  }
  assert.doesNotMatch(output(), /TEST_SPEAK/);
});

test('group switching sends no OK to the echo already assigned a phrase', async (t) => {
  let finishGroup;
  const server = httpServer((req, res) => {
    const success = () => res.end('{"LL":{"Code":"200"}}');
    if (req.url.includes('bbbbbbbb-')) finishGroup = success;
    else success();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const { url, config, output, releaseSpeech } = await start(t, { speech: true });
  Object.assign(config.loxone, { dryRun: false, baseUrl: 'http://127.0.0.1:' + server.address().port });
  Object.assign(config.tts, { enabled: true, commandConfirmationMode: 'configured' });
  for (const [key, prefix, device, kind] of [['single', 'aaaaaaaa', 'kitchen', 'phrase'], ['group', 'bbbbbbbb', 'home', 'text']]) {
    config.commands[key] = {
      label: key, enabled: true, confirmation: { enabled: true, kind, device, text: 'OK' },
      loxone: { type: 'direct', uuid: prefix + '-cccc-dddd-eeeeeeeeeeeeeeee', value: 'on', offValue: 'off' }
    };
  }
  assert.equal((await fetch(url + '/api/config', { method: 'PUT', body: JSON.stringify(config) })).status, 200);
  const lights = await (await fetch(url + '/api/loxevo/lights')).json();
  assert.equal(Object.keys(lights).length, 2);
  await Promise.all(Object.keys(lights).map((id) => fetch(url + '/api/loxevo/lights/' + id + '/state', { method: 'PUT', body: '{"on":true}' })));
  for (let i = 0; i < 100 && !(finishGroup && output().includes('TEST_PHRASE')); i++) await new Promise((r) => setTimeout(r, 30));
  assert.ok(finishGroup && output().includes('TEST_PHRASE ["kitchen"]'));
  finishGroup(); releaseSpeech();
  for (let i = 0; i < 100 && !output().includes('TEST_SPEAK'); i++) await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(output().match(/TEST_(?:PHRASE|SPEAK)[^\r\n]*/g), ['TEST_PHRASE ["kitchen"]', 'TEST_SPEAK ["OK",["office"]]']);
});

test('passive soak observer reads cached inventory without sending or reconnecting', async (t) => {
  const { url } = await start(t);
  const child = spawn(process.execPath, ['tools/tts-soak.mjs', url, '0.00001'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '', errors = '';
  child.stdout.on('data', (data) => { output += data; }); child.stderr.on('data', (data) => { errors += data; });
  const code = await new Promise((resolve) => child.once('exit', resolve));
  assert.equal(code, 0, errors);
  const record = JSON.parse(output.trim()); assert.equal(record.status.ready, false); assert.deepEqual(record.inventory, []);
  const events = await (await fetch(`${url}/api/events`)).json(); assert.ok(!events.some((event) => event.type === 'tts-speak'));
});

test('nonempty soak inventory hashes actual serials and retains type', async (t) => {
  const routes = [];
  const server = httpServer((req, res) => {
    routes.push(req.url);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(req.url.startsWith('/api/tts/devices') ? { devices: [{ serial: 'A', type: 'echo-a' }, { serial: 'B', type: 'echo-b' }] } : { ready: false, defaultSpeakDevices: ['A', 'B'] }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)); t.after(() => server.close());
  const child = spawn(process.execPath, ['tools/tts-soak.mjs', `http://127.0.0.1:${server.address().port}`, '0.00001'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let output = ''; child.stdout.on('data', (data) => { output += data; });
  assert.equal(await new Promise((resolve) => child.once('exit', resolve)), 0);
  const record = JSON.parse(output.trim());
  assert.notEqual(record.inventory[0].id, record.inventory[1].id);
  assert.equal(record.inventory[0].id, createHash('sha256').update('A').digest('hex').slice(0, 12));
  assert.deepEqual(record.inventory.map((device) => device.id), record.configured);
  assert.equal(record.inventory[1].deviceType, 'echo-b');
  assert.deepEqual(routes, ['/api/tts/status', '/api/tts/devices?refresh=false']);
});

test('catalog and TTS preview are real internal HTTP routes with Hue enabled', async (t) => {
  let requests = 0;
  const server = httpServer((req, res) => { requests++; assert.equal(req.url, '/data/LoxAPP3.json'); res.end(JSON.stringify({ controls: {} })); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)); t.after(() => server.close());
  const { url, config } = await start(t);
  config.loxone.baseUrl = `http://127.0.0.1:${server.address().port}`;
  config.commands['Licht Küche'] = { label: 'Licht Küche', enabled: true, loxone: { type: 'direct', uuid: 'aaaaaaaa-bbbb-cccc-dddddddddddddddd', value: 'on', offValue: 'off' } };
  await fetch(`${url}/api/config`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(config) });
  const response = await fetch(`${url}/api/loxone/controls`);
  assert.equal(response.status, 200); assert.deepEqual((await response.json()).controls, []); assert.equal(requests, 1);
  for (const command of ['Licht Küche', 'licht_kueche']) {
    const sent = await fetch(`${url}/api/command`, { method: 'POST', body: JSON.stringify({ command }) });
    assert.equal(sent.status, 200); assert.equal((await sent.json()).result.key, 'Licht Küche');
  }
  assert.equal(requests, 1);
  const preview = await fetch(`${url}/api/tts/preview`, { method: 'POST', body: JSON.stringify({ devices: ['A'] }) });
  assert.equal(preview.status, 200); assert.equal((await preview.json()).resolved, false);
  assert.equal((await fetch(`${url}/api/tts/preview`, { method: 'POST', body: JSON.stringify({ devices: {} }) })).status, 400);
});
