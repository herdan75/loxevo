import dgram from 'node:dgram';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { hasCommandOffTarget, resolveCommandKey } from './command-utils.js';
import { allocateLegacyDeviceId } from './device-ids.js';
import { INTERNAL_API_RESOURCES } from './http-routes.js';

const SSDP_ADDRESS = '239.255.255.250';
const SSDP_PORT = 1900;

export class AlexaBridgeService {
  constructor(config, handlers) {
    this.config = config;
    this.handlers = handlers;
    this.socket = null;
    this.helper = null;
    this.ready = false;
    this.lastError = null;
    this.ssdpBindAddress = '';
    this.ssdpMode = '';
    this.deviceStates = new Map();
    this.requestedStates = new Map();
    this.deviceExecutions = new Map();
    this.commandCooldownMs = 1500;
    this.actionResetDelayMs = 1200;
    this.actionResetTimers = new Map();
    this.retryTimer = null;
    this.retryDelayMs = 30000;
    this.discoveryPaused = false;
    this.discoveryPauseReason = '';
  }

  async start() {
    const identityError = this.handlers.getDeviceIdError?.();
    if (identityError) {
      this.ready = false;
      this.lastError = identityError;
      this.handlers.addEvent?.({ type: 'alexa-bridge', status: 'error', text: identityError });
      return;
    }
    if (!this.isEnabled()) {
      this.ready = false;
      this.lastError = null;
      this.discoveryPaused = false;
      this.discoveryPauseReason = '';
      return;
    }

    try {
      this.discoveryPaused = false;
      this.discoveryPauseReason = '';
      await this.startSsdp();
      this.ready = true;
      this.lastError = null;
      this.clearRetry();
      this.handlers.addEvent?.({
        type: 'alexa-bridge',
        status: 'ready',
        text: `Alexa-Geräte bereit: ${this.getDevices().length}`
      });
    } catch (error) {
      this.ready = false;
      this.lastError = error.message;
      this.handlers.addEvent?.({
        type: 'alexa-bridge',
        status: 'error',
        text: error.message
      });
      this.scheduleRetry(error);
    }
  }

  async drainCommands() {
    await Promise.allSettled([...this.deviceExecutions.values()]);
  }

  async stop() {
    await this.stopSsdpTransport();
    for (const timer of this.actionResetTimers.values()) clearTimeout(timer);
    this.actionResetTimers.clear();
    this.ready = false;
    this.ssdpMode = '';
    this.discoveryPaused = false;
    this.discoveryPauseReason = '';
  }

  async pauseDiscovery(reason) {
    await this.stopSsdpTransport();
    this.ready = false;
    this.lastError = null;
    this.ssdpMode = 'paused';
    this.ssdpBindAddress = '';
    this.discoveryPaused = true;
    this.discoveryPauseReason = reason || 'Alexa-Gerätesuche ist deaktiviert.';
  }

  async stopSsdpTransport() {
    this.clearRetry();
    if (this.helper) {
      const helper = this.helper;
      this.helper = null;
      await new Promise((resolve) => {
        const timeout = setTimeout(resolve, 1000);
        helper.once('exit', () => {
          clearTimeout(timeout);
          resolve();
        });
        helper.kill('SIGTERM');
      });
    }
    if (this.socket) {
      await new Promise((resolve) => {
        this.socket.close(() => resolve());
      });
      this.socket = null;
    }
  }

  clearRetry() {
    if (!this.retryTimer) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  scheduleRetry(error = this.lastError) {
    if (isSsdpPortInUseError(error)) return;
    if (this.retryTimer || !this.isEnabled()) return;
    this.retryTimer = setTimeout(async () => {
      this.retryTimer = null;
      if (!this.isEnabled() || this.ready) return;
      console.log('Alexa-Bridge SSDP retry');
      await this.start();
    }, this.retryDelayMs);
  }

  getStatus() {
    const devices = this.getDevices();
    return {
      enabled: this.isEnabled(),
      ready: this.ready,
      error: this.lastError,
      ip: this.getAdvertiseIp(),
      port: this.getAdvertisePort(),
      ssdpPort: SSDP_PORT,
      ssdpBindAddress: this.ssdpBindAddress,
      ssdpMode: this.ssdpMode,
      discoveryPaused: this.discoveryPaused,
      discoveryPauseReason: this.discoveryPauseReason,
      descriptionUrl: `http://${this.getAdvertiseIp()}:${this.getAdvertisePort()}/description.xml`,
      bridgeId: this.getBridgeId(),
      deviceCount: devices.length,
      devices: devices.map((device) => ({
        id: device.id,
        name: device.name,
        alexaMode: device.alexaMode,
        command: device.commandKey
      }))
    };
  }

  canHandleHttp(req, url, pathParts) {
    if (!this.isEnabled()) return false;
    if (req.method === 'GET' && url.pathname === '/description.xml') return true;
    if (pathParts[0] !== 'api') return false;
    return pathParts.length === 1 || !INTERNAL_API_RESOURCES.has(pathParts[1]);
  }

  async handleHttp(req, res, url, pathParts, readBody, helpers) {
    this.logHueHttp(req, url);

    if (this.handlers.getDeviceIdError?.()) {
      return helpers.sendJson(res, [{ error: { type: 901, description: 'Device identities unavailable' } }], 503);
    }

    if (req.method === 'GET' && url.pathname === '/description.xml') {
      return helpers.sendXml(res, this.buildDescriptionXml());
    }

    if (req.method === 'POST' && pathParts.length === 1) {
      return helpers.sendJson(res, [{ success: { username: this.getHueUsername() } }]);
    }

    if (req.method === 'GET' && pathParts.length === 2) {
      const lights = this.getHueLights();
      this.logHueListResponse(lights);
      return helpers.sendJson(res, { lights, config: this.getHueConfig() });
    }

    if (req.method === 'GET' && pathParts.length === 3 && pathParts[2] === 'config') {
      return helpers.sendJson(res, this.getHueConfig());
    }

    if (req.method === 'GET' && pathParts.length === 3 && pathParts[2] === 'lights') {
      const lights = this.getHueLights();
      this.logHueListResponse(lights);
      return helpers.sendJson(res, lights);
    }

    if (req.method === 'GET' && pathParts.length === 4 && pathParts[2] === 'lights') {
      const device = this.findDevice(pathParts[3]);
      const light = device && this.toHueLight(device);
      this.logHueLightResponse(pathParts[3], light);
      if (!light) return helpers.sendJson(res, [{ error: { type: 3, description: 'resource not available' } }], 404);
      return helpers.sendJson(res, light);
    }

    if (req.method === 'PUT' && pathParts.length === 5 && pathParts[2] === 'lights' && pathParts[4] === 'state') {
      const body = parseJson(await readBody());
      return await this.handleLightState(res, pathParts[3], body, helpers);
    }

    return helpers.sendJson(res, [{ error: { type: 3, description: 'resource not available' } }], 404);
  }

  async handleLightState(res, id, body, helpers) {
    if (this.handlers.getDeviceIdError?.()) return helpers.sendJson(res, [{ error: { type: 901, description: 'Device identities unavailable' } }], 503);
    const device = this.findDevice(id);
    if (!device) {
      return helpers.sendJson(res, [{ error: { type: 3, description: 'resource not available' } }], 404);
    }

    const requestedState = typeof body.on === 'boolean' ? body.on : undefined;
    if (requestedState !== undefined) {
      const now = Date.now();
      const previous = this.requestedStates.get(id);
      const duplicate = previous?.on === requestedState && now - previous.at < this.commandCooldownMs;
      const commandRequest = this.resolveHueCommand(device, requestedState);
      if (!duplicate && commandRequest) {
        const request = { on: requestedState, at: now };
        this.requestedStates.set(id, request);
        const options = { offTarget: commandRequest.offTarget === true };
        if (commandRequest.commandKey !== device.commandKey) options.sourceCommandKey = device.commandKey;
        const execute = this.handlers.captureCommand?.(commandRequest.commandKey, options, requestedState) || (() => this.handlers.executeCommand(commandRequest.commandKey, options));
        const pending = this.deviceExecutions.get(id) || Promise.resolve();
        const execution = pending.catch(() => {}).then(async () => {
          await execute();
          this.deviceStates.set(id, { on: requestedState, updatedAt: Date.now() });
          if (requestedState && device.alexaMode === 'action') this.scheduleActionStateReset(id);
        });
        this.deviceExecutions.set(id, execution);
        execution.catch((error) => {
          if (this.requestedStates.get(id) === request) this.requestedStates.delete(id);
          this.handlers.addEvent?.({ type: 'alexa-command', status: error.code === 'LOXONE_UNCONFIRMED' ? 'unconfirmed' : 'error', key: commandRequest.commandKey, text: error.message, ...error.trace });
        }).finally(() => { if (this.deviceExecutions.get(id) === execution) this.deviceExecutions.delete(id); });
      } else if (!commandRequest && device.alexaMode === 'action' && !requestedState) {
        this.requestedStates.set(id, { on: false, at: now });
        this.deviceStates.set(id, { on: false, updatedAt: now });
      }
    }

    const response = Object.entries(body || {}).map(([key, value]) => ({
      success: { [`/lights/${id}/state/${key}`]: value }
    }));

    if (!response.length) {
      response.push({ success: { [`/lights/${id}/state/on`]: this.getDeviceOnState(id) } });
    }

    return helpers.sendJson(res, response);
  }

  resolveHueCommand(device, requestedState) {
    if (requestedState === undefined) return null;
    if (requestedState) return { commandKey: device.commandKey };
    if (device.alexaMode === 'action') return null;
    if (this.hasInlineOffTarget(device.commandKey)) {
      return { commandKey: device.commandKey, offTarget: true };
    }
    const pairedCommandKey = this.findPairedOffCommandKey(device.commandKey);
    return pairedCommandKey ? { commandKey: pairedCommandKey } : null;
  }

  scheduleActionStateReset(id) {
    clearTimeout(this.actionResetTimers.get(id));
    const timer = setTimeout(() => {
      this.actionResetTimers.delete(id);
      this.deviceStates.set(id, { on: false, updatedAt: Date.now() });
    }, this.actionResetDelayMs);
    this.actionResetTimers.set(id, timer);
  }

  hasInlineOffTarget(commandKey) {
    const commands = this.handlers.getCommands?.() || {};
    const source = commands[commandKey];
    if (!source || isOffAction(source.action)) return false;
    return hasCommandOffTarget(source);
  }

  findPairedOffCommandKey(commandKey) {
    const commands = this.handlers.getCommands?.() || {};
    const source = commands[commandKey];
    if (!source || isOffAction(source.action)) return null;

    const explicitOffCommand = resolveCommandKey(commands, source.offCommand);
    if (explicitOffCommand) {
      const target = commands[explicitOffCommand];
      if (target && target.enabled !== false) return explicitOffCommand;
    }

    const sourceRoom = normalizeCommandPart(source.room);
    const sourceFunction = normalizeCommandPart(source.function);
    if (!sourceRoom || !sourceFunction) return null;

    const match = Object.entries(commands).find(([candidateKey, candidate]) => (
      candidateKey !== commandKey &&
      candidate?.enabled !== false &&
      normalizeCommandPart(candidate.room) === sourceRoom &&
      normalizeCommandPart(candidate.function) === sourceFunction &&
      isOffAction(candidate.action)
    ));

    return match?.[0] || null;
  }

  getDeviceOnState(id) {
    return Boolean(this.deviceStates.get(id)?.on);
  }

  async startSsdp() {
    const helperPath = this.getSsdpHelperPath();
    if (process.platform === 'linux' && existsSync(helperPath)) {
      try {
        await this.startSsdpHelper(helperPath);
        return;
      } catch (error) {
        this.lastError = friendlySsdpError(error, this.getMulticastInterface()).message;
        throw friendlySsdpError(error, this.getMulticastInterface());
      }
    }

    const lanAddress = this.getMulticastInterface();
    const bindAddresses = ['', lanAddress].filter((address, index, list) => (
      address === '' ? index === 0 : list.indexOf(address) === index
    ));
    let lastError;

    for (const address of bindAddresses) {
      try {
        this.socket = await this.bindSsdpSocket(address);
        return;
      } catch (error) {
        lastError = error;
      }
    }

    throw friendlySsdpError(lastError, lanAddress);
  }

  startSsdpHelper(helperPath) {
    return new Promise((resolve, reject) => {
      const args = [
        '--ip', this.getAdvertiseIp(),
        '--port', String(this.getAdvertisePort()),
        '--bridge-id', this.getBridgeId(),
        '--uuid', this.getUuid()
      ];
      const helper = spawn(helperPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      let settled = false;
      let output = '';
      const timeout = setTimeout(() => {
        finish(new Error(`SSDP-Helper antwortet nicht: ${output || helperPath}`));
      }, 5000);

      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (error) {
          this.helper = null;
          helper.kill('SIGTERM');
          reject(error);
          return;
        }
        this.helper = helper;
        this.ssdpMode = 'linux-helper';
        this.ssdpBindAddress = '0.0.0.0';
        resolve();
      };

      const rememberOutput = (chunk, isError = false) => {
        const text = chunk.toString();
        output = `${output}${text}`.slice(-1000);
        for (const line of text.split(/\r?\n/).map((item) => item.trim()).filter(Boolean)) {
          if (line.startsWith('READY ')) {
            console.log(`SSDP-Helper: ${line}`);
            finish();
          } else if (isError || line.startsWith('ERROR ')) {
            console.warn(`SSDP-Helper: ${line}`);
          } else {
            console.log(`SSDP-Helper: ${line}`);
          }
        }
      };

      helper.stdout.on('data', (chunk) => rememberOutput(chunk));
      helper.stderr.on('data', (chunk) => rememberOutput(chunk, true));
      helper.on('error', (error) => finish(error));
      helper.on('exit', (code, signal) => {
        const exitReason = signal || (code ?? 'unbekannt');
        const message = `SSDP-Helper beendet (${exitReason}). ${output}`.trim();
        if (!settled) {
          finish(new Error(message));
          return;
        }
        if (this.helper === helper) {
          this.helper = null;
          this.ready = false;
          this.lastError = message;
          this.handlers.addEvent?.({
            type: 'alexa-bridge',
            status: 'error',
            text: message
          });
        }
      });
    });
  }

  bindSsdpSocket(address) {
    return new Promise((resolve, reject) => {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      let settled = false;

      const finish = (error) => {
        if (settled) return;
        settled = true;
        if (error) {
          try {
            socket.close();
          } catch {
            // Socket may already be closed after a bind error.
          }
          reject(error);
        } else {
          resolve(socket);
        }
      };

      socket.on('message', (message, remote) => this.respondToSearch(socket, message, remote));
      socket.on('error', (error) => {
        this.lastError = error.message;
        if (!settled) finish(error);
      });

      const bindOptions = address ? { port: SSDP_PORT, address } : { port: SSDP_PORT };
      socket.bind(bindOptions, () => {
        try {
          const multicastInterface = this.getMulticastInterface();
          if (multicastInterface) {
            socket.addMembership(SSDP_ADDRESS, multicastInterface);
          } else {
            socket.addMembership(SSDP_ADDRESS);
          }
          socket.setMulticastTTL(2);
          this.ssdpBindAddress = address || '0.0.0.0';
          this.ssdpMode = 'node-udp';
          finish();
        } catch (error) {
          finish(error);
        }
      });
    });
  }

  respondToSearch(socket, message, remote) {
    const text = message.toString();
    const lower = text.toLowerCase();
    if (!lower.startsWith('m-search') || !lower.includes('ssdp:discover')) return;

    const searchTargets = normalizeSsdpSearchTargets(readSsdpHeader(text, 'st'), this.getUuid());
    if (searchTargets.length === 0) return;

    for (const searchTarget of searchTargets) {
      const response = this.buildSsdpResponse(searchTarget);
      socket.send(response, remote.port, remote.address);
    }
  }

  buildSsdpResponse(searchTarget = 'upnp:rootdevice') {
    const uuid = this.getUuid();
    const usn = searchTarget.startsWith('uuid:') ? searchTarget : `uuid:${uuid}::${searchTarget}`;
    return [
      'HTTP/1.1 200 OK',
      'CACHE-CONTROL: max-age=100',
      'EXT:',
      `LOCATION: http://${this.getAdvertiseIp()}:${this.getAdvertisePort()}/description.xml`,
      'SERVER: Linux/3.14.0 UPnP/1.0 IpBridge/1.50.0',
      `hue-bridgeid: ${this.getBridgeId()}`,
      `ST: ${searchTarget}`,
      `USN: ${usn}`,
      '',
      ''
    ].join('\r\n');
  }

  buildDescriptionXml() {
    const ip = this.getAdvertiseIp();
    const port = this.getAdvertisePort();
    const bridgeId = this.getBridgeId();
    const uuid = this.getUuid();
    const name = escapeXml(this.config.alexaBridge?.name || 'LoxEvo');

    return `<?xml version="1.0" encoding="UTF-8"?>
<root xmlns="urn:schemas-upnp-org:device-1-0">
  <specVersion><major>1</major><minor>0</minor></specVersion>
  <URLBase>http://${ip}:${port}/</URLBase>
  <device>
    <deviceType>urn:schemas-upnp-org:device:Basic:1</deviceType>
    <friendlyName>${name} (${ip})</friendlyName>
    <manufacturer>Royal Philips Electronics</manufacturer>
    <manufacturerURL>http://www.philips.com</manufacturerURL>
    <modelDescription>Philips hue Personal Wireless Lighting</modelDescription>
    <modelName>Philips hue bridge 2015</modelName>
    <modelNumber>BSB002</modelNumber>
    <modelURL>https://www.philips-hue.com/</modelURL>
    <serialNumber>${bridgeId}</serialNumber>
    <UDN>uuid:${uuid}</UDN>
    <presentationURL>index.html</presentationURL>
  </device>
</root>`;
  }

  getHueConfig() {
    return {
      name: this.config.alexaBridge?.name || 'LoxEvo',
      bridgeid: this.getBridgeId(),
      mac: bridgeIdToMac(this.getBridgeId()),
      dhcp: true,
      ipaddress: this.getAdvertiseIp(),
      netmask: '255.255.255.0',
      gateway: this.getAdvertiseIp(),
      swversion: '1941132080',
      apiversion: '1.50.0',
      linkbutton: true,
      portalservices: false
    };
  }

  getHueLights() {
    return Object.fromEntries(
      this.getDevices().map((device) => [device.id, this.toHueLight(device)])
    );
  }

  toHueLight(device) {
    return {
      state: {
        on: this.getDeviceOnState(device.id),
        alert: 'none',
        mode: 'homeautomation',
        reachable: true
      },
      type: 'On/Off light',
      name: device.name,
      modelid: 'HASS321',
      manufacturername: 'LoxEvo',
      productname: 'On/Off light',
      uniqueid: device.uniqueId,
      swversion: '1.0'
    };
  }

  findDevice(id) {
    if (!this.handlers.getDeviceKey) return this.getDevices().find((item) => item.id === id);
    const commandKey = this.handlers.getDeviceKey(id);
    const command = commandKey && this.handlers.getCommands()?.[commandKey];
    if (!command || command.enabled === false || command.alexaExpose === false) return null;
    return this.describeDevice(id, commandKey, command, this.getBridgeId());
  }

  describeDevice(id, commandKey, command, bridgeId) {
    return { id, commandKey, name: getAlexaDeviceName(command, commandKey), alexaMode: getAlexaMode(command), uniqueId: makeLightUniqueId(bridgeId, id) };
  }

  getDevices() {
    const commands = this.handlers.getCommands?.() || {};
    const bridgeId = this.getBridgeId();
    const usedIds = new Set();
    return Object.entries(commands)
      .filter(([, command]) => command.enabled !== false && command.alexaExpose !== false)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([commandKey, command]) => {
        const id = this.handlers.getDeviceId ? this.handlers.getDeviceId(commandKey) : allocateLegacyDeviceId(commandKey, usedIds);
        return this.describeDevice(id, commandKey, command, bridgeId);
      }).filter((device) => device.id);
  }

  isEnabled() {
    return this.config.alexaBridge?.enabled === true;
  }

  getAdvertiseIp() {
    const configured = String(this.config.alexaBridge?.advertiseIp || '').trim();
    return isUsableLanAddress(configured) ? configured : firstLanAddress();
  }

  getAdvertisePort() {
    return Number(this.config.alexaBridge?.advertisePort || this.config.server?.port || process.env.PORT || 8080);
  }

  getMulticastInterface() {
    const ip = this.getAdvertiseIp();
    return isUsableLanAddress(ip) ? ip : '';
  }

  getBridgeId() {
    const configured = String(this.config.alexaBridge?.bridgeId || '').replace(/[^0-9a-f]/gi, '').toUpperCase();
    if (configured.length >= 12) return configured.slice(0, 16).padEnd(16, '0');
    const hash = createHash('sha1')
      .update(`${this.config.server?.name || 'LoxEvo'}:${this.getAdvertiseIp()}`)
      .digest('hex')
      .toUpperCase();
    return `001788FFFE${hash.slice(0, 6)}`;
  }

  getUuid() {
    const suffix = this.getBridgeId().slice(-12).toLowerCase();
    return `2f402f80-da50-11e1-9b23-${suffix}`;
  }

  getHueUsername() {
    return 'loxevo';
  }

  getSsdpHelperPath() {
    return process.env.SSDP_HELPER_PATH || '/app/bin/loxevo-ssdp-helper';
  }

  logHueHttp(req, url) {
    if (!this.isDebugEnabled()) return;
    const remote = String(req.socket?.remoteAddress || 'unknown').replace(/^::ffff:/, '');
    const text = `Alexa-Bridge HTTP ${req.method} ${url.pathname} von ${remote}`;
    console.log(text);
    this.handlers.addEvent?.({
      type: 'alexa-bridge-http',
      status: 'received',
      text
    });
  }

  logHueListResponse(lights) {
    if (!this.isDebugEnabled()) return;
    const values = Object.values(lights || {});
    const dimmableCount = values.filter((light) => String(light?.type || '').toLowerCase().includes('dimmable')).length;
    const brightnessCount = values.filter((light) => light?.state && Object.prototype.hasOwnProperty.call(light.state, 'bri')).length;
    const text = `Alexa-Bridge liefert ${values.length} Gerät(e), ${dimmableCount} dimmbar, ${brightnessCount} mit Helligkeit.`;
    console.log(text);
    this.handlers.addEvent?.({
      type: 'alexa-bridge-http',
      status: 'response',
      text
    });
  }

  logHueLightResponse(id, light) {
    if (!this.isDebugEnabled()) return;
    const text = light
      ? `Alexa-Bridge Gerät ${id}: ${light.name} (${light.type}, ${light.productname})`
      : `Alexa-Bridge Gerät ${id}: nicht gefunden (404).`;
    console.log(text);
    this.handlers.addEvent?.({
      type: 'alexa-bridge-http',
      status: light ? 'response' : 'not-found',
      text
    });
  }

  isDebugEnabled() {
    return this.config.alexaBridge?.debug === true;
  }
}

function getAlexaDeviceName(command, commandKey) {
  const raw = String(command.voiceName || command.alexaName || command.label || buildCommandDisplayName(command) || commandKey).trim();
  return raw.replace(/\s+(an|ein|einschalten)$/i, '') || commandKey;
}

function getAlexaMode(command) {
  return String(command?.alexaMode || '').trim().toLowerCase() === 'action' ? 'action' : 'switch';
}

function buildCommandDisplayName(command) {
  const functionName = displayPart(command.function || command.category);
  const roomName = displayPart(command.room);
  const actionName = displayPart(command.action);
  return [functionName, roomName, actionName].filter(Boolean).join(' ');
}

function displayPart(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const mapped = {
    licht: 'Licht',
    lueftung: 'Lüftung',
    rolladen: 'Rollladen',
    rollladen: 'Rollladen',
    kueche: 'Küche',
    buero: 'Büro',
    tv: 'TV',
    up: 'Auf',
    down: 'Ab',
    on: 'An',
    off: 'Aus',
    ein: 'Ein',
    aus: 'Aus',
    hell: 'Hell',
    ambient: 'Ambient',
    nacht: 'Nacht'
  }[raw.toLowerCase()];
  if (mapped) return mapped;
  return raw
    .replaceAll('_', ' ')
    .replaceAll('-', ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.toUpperCase() === word ? word : word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function normalizeCommandPart(value) {
  return String(value || '').trim().toLowerCase();
}

function isOffAction(value) {
  return ['aus', 'off'].includes(normalizeCommandPart(value));
}

function firstLanAddress() {
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses || []) {
      if (address.family === 'IPv4' && !address.internal) {
        return address.address;
      }
    }
  }
  return '127.0.0.1';
}

function makeLightUniqueId(bridgeId, deviceId) {
  const suffix = bridgeId.slice(-6).match(/.{1,2}/g) || ['00', '00', '00'];
  const lightPart = Number(deviceId).toString(16).padStart(4, '0').slice(-4).match(/.{1,2}/g) || ['00', '00'];
  return `00:17:88:${suffix.join(':')}:${lightPart.join(':')}-0b`;
}

function bridgeIdToMac(bridgeId) {
  return bridgeId
    .slice(0, 12)
    .padEnd(12, '0')
    .match(/.{1,2}/g)
    .join(':')
    .toLowerCase();
}

function readSsdpHeader(message, headerName) {
  const pattern = new RegExp(`^${headerName}\\s*:\\s*(.+)$`, 'im');
  return String(message).match(pattern)?.[1]?.trim() || '';
}

function normalizeSsdpSearchTargets(value, uuid) {
  const raw = String(value || '').toLowerCase();
  if (raw.includes('ssdp:all')) {
    return ['upnp:rootdevice', `uuid:${uuid}`, 'urn:schemas-upnp-org:device:Basic:1'];
  }
  if (raw.includes('upnp:rootdevice')) return ['upnp:rootdevice'];
  if (raw.includes('basic:1')) return ['urn:schemas-upnp-org:device:Basic:1'];
  if (raw.includes('uuid:')) return [`uuid:${uuid}`];
  return [];
}

function isUsableLanAddress(value) {
  const ip = String(value || '').trim();
  return Boolean(ip && ip !== '127.0.0.1' && ip !== '0.0.0.0' && !ip.startsWith('169.254.'));
}

export function isSsdpPortInUseError(value) {
  const text = String(value?.message || value || '').toLowerCase();
  return (
    value?.code === 'EADDRINUSE' ||
    text.includes('eaddrinuse') ||
    (text.includes('ssdp/udp-port 1900') && text.includes('port ist vermutlich')) ||
    (/address (?:already )?in use/.test(text) && text.includes('1900'))
  );
}

function friendlySsdpError(error) {
  if (isSsdpPortInUseError(error)) {
    const friendly = new Error(
      `SSDP/UDP-Port 1900 konnte nicht geöffnet werden. ` +
      `Der Port ist vermutlich durch LoxBerry-ssdpd oder einen anderen SSDP-Dienst belegt. ` +
      `Vorhandene Alexa-Geräte funktionieren weiter; für neue Geräte muss die Gerätesuche kurz aktiviert werden.`
    );
    friendly.code = error?.code || 'EADDRINUSE';
    friendly.cause = error;
    return friendly;
  }
  return error;
}

function parseJson(body) {
  try {
    return JSON.parse(body || '{}');
  } catch {
    return {};
  }
}

function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}
