import { readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { networkInterfaces } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { writePrivateFile } from './file-security.js';
import { redactDiagnosticText } from './diagnostics.js';
import { callRemote, stopRemote, refreshRemoteInventory, verifyRemoteAuthentication, TESTED_ALEXA_REMOTE_VERSION } from './alexa-remote-adapter.js';

const appRequire = createRequire(import.meta.url);
const COMMAND_TIMEOUT_MS = 5000;
const NATIVE_SEQUENCE_TIMEOUT_MS = 8000;
const MEDIA_VOLUME_TIMEOUT_MS = 1200;
const DEFAULT_AUTH_REFRESH_HOURS = 24;
const DEFAULT_LOGIN_RECONNECT_INTERVAL_SECONDS = 10;
const DEFAULT_LOGIN_RECONNECT_TIMEOUT_MINUTES = 15;
const COOKIE_REFRESH_TIMEOUT_MS = 15_000;
const AUTH_STATE = Object.freeze({
  DISABLED: 'DISABLED',
  NOT_READY: 'NOT_READY',
  READY: 'READY',
  REFRESHING: 'REFRESHING',
  WAIT_PROXY: 'WAIT_PROXY',
  ERROR: 'ERROR'
});

export class TtsService {
  constructor(config, handlers = {}) {
    this.rootConfig = structuredClone(config || {});
    this.config = this.rootConfig.tts || {};
    this.handlers = handlers || {};
    this.AlexaRemote = null;
    this.remote = null;
    this.ready = false;
    this.authState = this.config.enabled === false ? AUTH_STATE.DISABLED : AUTH_STATE.NOT_READY;
    this.lastError = null;
    this.auth = null;
    this.lastCookiePersistAt = null;
    this.lastAuthRefreshAt = null;
    this.lastAuthError = null;
    this.loginProxyActive = false;
    this.loginUrl = null;
    this.loginProxyRemote = null;
    this.loginProxyStartedAt = null;
    this.loginProxyExpiresAt = null;
    this.loginProxyReconnectTimer = null;
    this.loginProxyReconnectRunning = false;
    this.loginProxyReconnectAttempts = 0;
    this.loginProxyLastHandledCookieMtimeMs = null;
    this.loginProxyReconnectBackoffUntil = null;
    this.loginProxyRemoteCookieFingerprint = null;
    this.loginProxySession = null;
    this.initSequence = 0;
    this.authRefreshTimer = null;
    this.authRefreshPromise = null;
    this.disposed = false;
    this.cookieListeners = new Map();
    this.retiredRemotes = new WeakSet();
    this.pendingCandidates = new WeakSet();
    this.pendingCookies = new WeakMap();
    this.cookieWriteQueue = Promise.resolve();
    this.cookieState = null;
    this.initCancellations = new Set();
    this.existingRefreshPromise = null;
    this.inventoryRefreshPromise = null;
    this.inventoryRefreshRemote = null;
    this.lastInventoryRefreshAt = null;
    this.inventoryReady = null;
    this.lastDeviceError = null;
    this.missingTargets = new Set();
    this.lastDelivery = null;
    this.activeForceCandidate = false;
    this.remoteGenerations = new WeakMap();
    this.cookieOwnerGeneration = 0;
    if (this.config.cookieFile && !/^(?:[a-z]:[\\/]|\/)/i.test(this.config.cookieFile)) {
      this.config = { ...this.config, cookieFile: resolve(dirname(process.env.CONFIG_PATH || './config.json'), this.config.cookieFile) };
    }
  }

  async dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.ready = false;
    this.initSequence++;
    this.stopAuthRefreshTimer();
    this.stopLoginProxyReconnectTimer();
    for (const cancel of this.initCancellations) cancel();
    const remotes = new Set([...this.cookieListeners.keys(), this.remote, this.loginProxyRemote, this.loginProxySession?.remote]);
    for (const remote of remotes) if (remote) await this.disposeRemote(remote);
    await this.cookieWriteQueue.catch(() => {});
    this.loginProxySession = null;
    this.loginProxyActive = false;
  }

  requiresRestart(nextConfig) {
    const authSettings = (root) => {
      const settings = { ...root.tts };
      for (const key of ['defaultDevices', 'allDevices', 'alarmDevices', 'defaultVolume', 'alarmVolume', 'ignoreZeroText', 'commandConfirmationMode', 'allowCommandAnnouncements']) delete settings[key];
      return JSON.stringify({ settings, ownIp: root.alexaBridge?.advertiseIp });
    };
    return authSettings(this.rootConfig) !== authSettings(nextConfig);
  }

  configure(nextConfig) {
    this.rootConfig = structuredClone(nextConfig);
    this.config = { ...nextConfig.tts, cookieFile: this.config.cookieFile };
  }

  async init() {
    if (this.disposed) return;
    if (!this.config.enabled) {
      this.authState = AUTH_STATE.DISABLED;
      console.log('TTS ist deaktiviert. Setze tts.enabled=true, wenn Alexa sprechen soll.');
      return;
    }

    let AlexaRemote;
    try {
      AlexaRemote = loadAlexaRemote2();
      this.AlexaRemote = AlexaRemote;
    } catch (error) {
      this.markUnavailable(
        'alexa-remote2 ist nicht installiert. Bitte in der Web-UI unter Wartung installieren.',
        error
      );
      return;
    }

    let auth;
    try {
      auth = await this.readAlexaCookieAuth();
      this.emitAuthEvent('cookie-read', 'Alexa-Cookie-Datei wurde gelesen.');
    } catch (error) {
      this.markUnavailable(`Alexa-Cookie konnte nicht gelesen werden: ${this.config.cookieFile}`, error);
      return;
    }

    auth = await this.refreshStoredAuthBeforeInitialInit(auth);
    if (this.disposed) return;
    await this.initAlexaRemoteAtStartup(AlexaRemote, auth);
  }

  async readAlexaCookieAuth() {
    try { return parseAlexaCookieFile(await readFile(this.config.cookieFile, 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT') return { cookie: '', isJson: false, originalData: null, cookieData: null };
      throw error;
    }
  }

  shouldAttemptStartupCookieRefresh(auth) {
    if (!hasReusableAuthData(auth) || !isPlainObject(auth?.cookieData)) return false;
    const data = auth.cookieData;
    return Boolean(firstNonEmptyString(
      data.refreshToken,
      data.localCookie,
      data.cookie,
      data.loginCookie
    ));
  }

  async refreshStoredAuthBeforeInitialInit(auth) {
    if (!this.shouldAttemptStartupCookieRefresh(auth)) return auth;
    this.auth = auth;
    this.emitAuthEvent('startup-cookie-refresh-started', 'Alexa-Cookie wird vor dem Start erneuert.');
    try {
      const refreshed = await this.refreshStoredAlexaCookieData('startup-refresh');
      if (!refreshed) {
        this.emitAuthEvent('startup-cookie-refresh-failed', 'Alexa-Cookie konnte vor dem Start nicht automatisch erneuert werden.');
        return auth;
      }
      const nextAuth = await this.readAlexaCookieAuth();
      this.auth = nextAuth;
      this.emitAuthEvent('startup-cookie-refresh-ok', 'Alexa-Cookie wurde vor dem Start erneuert.');
      return nextAuth;
    } catch (error) {
      this.lastAuthError = summarizeAuthError(error);
      this.emitAuthEvent('startup-cookie-refresh-failed', 'Alexa-Cookie konnte vor dem Start nicht automatisch erneuert werden.');
      return auth;
    }
  }

  async initAlexaRemoteAtStartup(AlexaRemote, auth) {
    let remote = new AlexaRemote();
    this.remote = remote;
    this.auth = auth;
    this.attachCookiePersistence(remote, auth);
    let sequence = ++this.initSequence;
    let result = await this.initializeRemoteCandidate(remote, auth, { sequence });

    if (result.ok) {
      await this.commitRemoteCandidate(remote, auth);
      return true;
    }

    if (startupResultNeedsLogin(result)) {
      const retry = await this.retryStartupInitAfterLoginRequired(AlexaRemote, auth);
      if (retry.ok) return true;
      if (retry.remote && retry.result) {
        if (retry.remote !== remote) {
          await this.disposeRemote(remote);
        }
        remote = retry.remote;
        auth = retry.auth;
        result = retry.result;
        sequence = retry.sequence;
      }
    }

    if (result.waitProxy) {
      this.beginLoginProxySession({ remote, auth, proxyResult: result, previousReady: false, sequence });
      return false;
    }
    if (result.loginRequired) {
      this.markWaitingForLogin(result.error, { remote, auth, sequence });
      return false;
    }

    this.markUnavailable('Alexa-Verbindung konnte nicht initialisiert werden.', result.error);
    return false;
  }

  async retryStartupInitAfterLoginRequired(AlexaRemote, auth) {
    if (!this.shouldAttemptStartupCookieRefresh(auth)) {
      return { ok: false };
    }

    this.auth = auth;
    this.emitAuthEvent('startup-login-required-refresh-started', 'Alexa-Cookie wird nach Login-Anforderung erneut geprüft.');
    let nextAuth = auth;
    try {
      const refreshed = await this.refreshStoredAlexaCookieData('startup-login-required');
      if (!refreshed) {
        this.emitAuthEvent('startup-login-required-refresh-failed', 'Alexa-Cookie konnte nach Login-Anforderung nicht automatisch erneuert werden.');
        return { ok: false };
      }
      nextAuth = await this.readAlexaCookieAuth();
      this.auth = nextAuth;
      this.emitAuthEvent('startup-login-required-refresh-ok', 'Alexa-Cookie wurde nach Login-Anforderung erneuert.');
    } catch (error) {
      this.lastAuthError = summarizeAuthError(error);
      this.emitAuthEvent('startup-login-required-refresh-failed', 'Alexa-Cookie konnte nach Login-Anforderung nicht automatisch erneuert werden.');
      return { ok: false };
    }

    const retryRemote = new AlexaRemote();
    this.attachCookiePersistence(retryRemote, nextAuth);
    const sequence = ++this.initSequence;
    const result = await this.initializeRemoteCandidate(retryRemote, nextAuth, { sequence });
    if (result.ok) {
      await this.commitRemoteCandidate(retryRemote, nextAuth);
      return { ok: true };
    }
    if (!startupResultNeedsLogin(result)) {
      await this.disposeRemote(retryRemote);
      return { ok: false };
    }
    return { ok: false, remote: retryRemote, auth: nextAuth, result, sequence };
  }

  async initAlexaRemote(remote = this.remote, auth = this.auth, options = {}) {
    const sequence = options.sequence || ++this.initSequence;
    const previousReady = Boolean(this.ready && this.remote && this.remote !== remote);
    const previousRemote = previousReady ? this.remote : null;
    const result = await this.initializeRemoteCandidate(remote, auth, {
      sequence,
      onProxyPrompt: (proxyResult) => this.beginLoginProxySession({
        remote,
        auth,
        proxyResult,
        previousReady,
        previousRemote,
        sequence
      }),
      onFinal: (finalResult) => this.handleLoginProxyFinal(sequence, finalResult)
    });
    if (!options.commit) return result;

    if (!result.ok) {
      if (result.waitProxy) {
        return false;
      }
      if (result.loginRequired) {
        this.markWaitingForLogin(result.error, { remote, auth, previousReady, previousRemote, sequence });
      } else {
        this.markUnavailable('Alexa-Verbindung konnte nicht initialisiert werden.', result.error);
      }
      return false;
    }

    await this.commitRemoteCandidate(remote, auth);
    return true;
  }

  async initializeRemoteCandidate(remote, auth, options = {}) {
    if (this.disposed) return { ok: false, error: new Error('TTS wurde beendet.') };
    this.remoteGenerations.set(remote, options.sequence || this.initSequence);
    this.pendingCandidates.add(remote);
    return await new Promise((resolve) => {
      let initialResolved = false;
      let proxyPromptSeen = false;
      let finalHandled = false;
      const finishInitial = (result) => {
        if (initialResolved) return;
        initialResolved = true;
        clearTimeout(timer);
        this.initCancellations.delete(cancel);
        resolve(result);
      };
      const finishFinal = (result) => {
        if (finalHandled) return;
        finalHandled = true;
        if (proxyPromptSeen && typeof options.onFinal === 'function') {
          Promise.resolve(options.onFinal(result)).catch((error) => {
            this.lastAuthError = summarizeAuthError(error);
          });
          return;
        }
        finishInitial(result);
      };

      const cancel = () => { finalHandled = true; finishInitial({ ok: false, error: new Error('TTS-Initialisierung abgebrochen.') }); };
      const timer = setTimeout(() => {
        finalHandled = true;
        finishInitial({ ok: false, error: new Error('Alexa-Initialisierung dauert zu lange.') });
        this.disposeRemote(remote).catch(() => {});
      }, this.handlers.initTimeoutMs || 20000);
      this.initCancellations.add(cancel);
      const callback = (error) => {
        if (this.disposed || this.retiredRemotes.has(remote) || finalHandled) return;
        if (error) {
          if (isProxyLoginPrompt(error)) {
            proxyPromptSeen = true;
            const proxyResult = {
              ok: false,
              waitProxy: true,
              loginRequired: true,
              loginUrl: extractLoginUrl(error),
              error
            };
            if (typeof options.onProxyPrompt === 'function') {
              options.onProxyPrompt(proxyResult);
            }
            finishInitial(proxyResult);
            return;
          }

          finishFinal({ ok: false, loginRequired: false, error });
          return;
        }

        finishFinal({ ok: true });
      };
      try { remote.init(this.buildInitOptions(auth), callback); }
      catch (error) { finishFinal({ ok: false, error }); }
    });
  }

  async commitRemoteCandidate(remote, auth) {
    if (this.disposed || this.retiredRemotes.has(remote)) return false;
    const generation = this.remoteGenerations.get(remote);
    if (generation !== undefined && generation !== this.initSequence) {
      await this.disposeRemote(remote);
      return false;
    }
    const previousRemote = this.remote;
    const previousLoginProxyRemote = this.loginProxyRemote;
    const shouldDisposePrevious = previousRemote && previousRemote !== remote;

    this.remote = remote;
    this.pendingCandidates.delete(remote);
    this.inventoryRefreshPromise = null;
    this.inventoryRefreshRemote = null;
    this.auth = auth;
    this.inventoryReady = remote.serialNumbers ? Object.keys(remote.serialNumbers).length > 0 : null;
    this.lastInventoryRefreshAt = this.inventoryReady ? new Date().toISOString() : null;
    this.missingTargets.clear();
    this.lastDeviceError = this.inventoryReady === false ? 'Alexa-Geräteinventar ist noch nicht bereit.' : null;
    this.ready = true;
    this.authState = AUTH_STATE.READY;
    this.lastError = null;
    this.clearLoginProxyState();
    this.stopLoginProxyReconnectTimer();
    this.startAuthRefreshTimer();

    const pendingCookie = this.pendingCookies.get(remote) || {};
    this.pendingCookies.delete(remote);
    const cookiePersist = this.persistCookie(pendingCookie.cookie, pendingCookie.csrf, pendingCookie.macDms, remote, auth).catch((persistError) => {
      console.warn(`Alexa-Cookie konnte nicht gespeichert werden: ${persistError.message}`);
    });

    if (shouldDisposePrevious) {
      await this.disposeRemote(previousRemote);
    }
    if (previousLoginProxyRemote && previousLoginProxyRemote !== remote && previousLoginProxyRemote !== previousRemote) {
      await this.disposeRemote(previousLoginProxyRemote);
    }

    const sequenceMode = this.hasNativeSequenceSupport() ? 'native Sequenzen' : 'sendSequenceCommand-Fallback';
    console.log(`TTS ist mit alexa-remote2 verbunden (${sequenceMode}).`);
    this.emitAuthEvent('ready', 'Alexa TTS ist bereit.');
    await cookiePersist;
    return true;
  }

  buildInitOptions(auth) {
    const storedCookieData = auth?.cookieData || auth?.remoteCookie;
    // LoxEvo owns refresh scheduling; verified against AlexaRemote 8.1.1.
    const options = {
      cookie: storedCookieData || auth?.cookie,
      csrf: auth?.csrf,
      cookieJustCreated: !storedCookieData,
      cookieRefreshInterval: 0,
      amazonPage: this.config.amazonPage || auth?.amazonPage || storedCookieData?.amazonPage || 'amazon.de',
      alexaServiceHost: this.config.alexaServiceHost || 'layla.amazon.de',
      acceptLanguage: this.config.acceptLanguage || defaultAcceptLanguage(this.config.amazonPage || auth?.amazonPage || storedCookieData?.amazonPage),
      proxyOwnIp: this.getProxyOwnIp(),
      usePushConnection: this.config.usePushConnection === true
    };

    const proxyPort = Number(this.config.proxyPort || 0);
    if (proxyPort > 0) {
      options.proxyPort = proxyPort;
    }

    if (auth?.formerRegistrationData) {
      options.formerRegistrationData = auth.formerRegistrationData;
    }
    if (auth?.macDms) {
      options.macDms = auth.macDms;
    }
    if (auth?.deviceAppName) {
      options.deviceAppName = auth.deviceAppName;
    }

    return options;
  }

  attachCookiePersistence(remote = this.remote, auth = this.auth) {
    if (remote === this.remote) {
      this.auth = auth;
    }
    if (this.disposed || !remote || typeof remote.on !== 'function' || this.cookieListeners.has(remote)) return;

    const listener = (cookie, csrf, macDms) => {
      this.persistCookie(cookie, csrf, macDms, remote, auth).catch((error) => {
        console.warn(`Alexa-Cookie konnte nicht gespeichert werden: ${error.message}`);
      });
    };
    this.cookieListeners.set(remote, listener);
    remote.on('cookie', listener);
  }

  persistCookie(cookie, csrf, macDms, sourceRemote = this.remote, sourceAuth = this.auth) {
    const operation = this.cookieWriteQueue.catch(() => {}).then(() => this.persistCookieNow(cookie, csrf, macDms, sourceRemote, sourceAuth));
    this.cookieWriteQueue = operation;
    return operation;
  }

  async persistCookieNow(cookie, csrf, macDms, sourceRemote, sourceAuth) {
    if (this.disposed || (sourceRemote && this.retiredRemotes.has(sourceRemote)) || !this.config.cookieFile) return false;
    // A candidate may emit credentials before init fails. The ready instance stays owner
    // until the candidate has actually been accepted.
    if (this.ready && sourceRemote !== this.remote && this.pendingCandidates.has(sourceRemote)) {
      const previous = this.pendingCookies.get(sourceRemote) || {};
      this.pendingCookies.set(sourceRemote, {
        cookie: firstNonEmptyString(cookie, previous.cookie),
        csrf: firstNonEmptyString(csrf, previous.csrf),
        macDms: firstNonEmptyObject(macDms, previous.macDms)
      });
      return false;
    }
    const generation = this.remoteGenerations.get(sourceRemote) || 0;
    if (generation < this.cookieOwnerGeneration) return false;

    const cookieData = Object.fromEntries(Object.entries(isPlainObject(sourceRemote?.cookieData) ? sourceRemote.cookieData : {}).filter(([, value]) => value !== undefined && value !== null && value !== ''));
    const sourceData = { ...(isPlainObject(sourceAuth?.originalData) ? sourceAuth.originalData : {}), ...(this.cookieState || this.auth?.originalData || {}) };
    const hasRemoteCookieData = Object.keys(cookieData).length > 0;
    const hasCookieEventData = Boolean(
      firstNonEmptyString(cookie, csrf) ||
      firstNonEmptyObject(macDms)
    );

    if (!hasRemoteCookieData && !hasCookieEventData) return false;

    const localCookie = firstNonEmptyString(
      cookieData.localCookie,
      cookie,
      sourceData.localCookie,
      sourceData.cookie,
      sourceData.loginCookie
    );

    if (!localCookie) return false;

    const nextCsrf = firstNonEmptyString(cookieData.csrf, csrf, sourceData.csrf);
    const nextTokenDate = cookieData.tokenDate || sourceData.tokenDate;
    const nextData = {
      ...sourceData,
      ...cookieData,
      localCookie,
      csrf: nextCsrf,
      dataVersion: cookieData.dataVersion || sourceData.dataVersion || 2
    };
    if (nextTokenDate) {
      nextData.tokenDate = nextTokenDate;
    }

    const macDmsValue = firstNonEmptyObject(cookieData.macDms, macDms, sourceData.macDms);
    if (macDmsValue) {
      nextData.macDms = macDmsValue;
    } else {
      delete nextData.macDms;
    }

    if (isSameJsonData(sourceData, nextData)) {
      if (sourceRemote === this.remote) this.auth = parseAlexaCookieFile(JSON.stringify(nextData));
      return false;
    }

    await writePrivateFile(this.config.cookieFile, `${JSON.stringify(nextData, null, 2)}\n`, 'Alexa-Cookie-Datei');
    this.cookieState = nextData;
    this.cookieOwnerGeneration = generation;
    if (sourceRemote === this.remote) {
      this.auth = parseAlexaCookieFile(JSON.stringify(nextData));
    }
    this.lastCookiePersistAt = new Date().toISOString();
    this.emitAuthEvent('cookie-updated', 'Alexa-Cookie wurde aktualisiert.');
    console.log(`Alexa-Cookie wurde aktualisiert: ${this.config.cookieFile}`);
    return true;
  }

  getStoredCookieData(sourceAuth = this.auth, sourceRemote = this.remote) {
    const sourceData = isPlainObject(sourceAuth?.originalData) ? sourceAuth.originalData : {};
    const authCookieData = isPlainObject(sourceAuth?.cookieData) ? sourceAuth.cookieData : {};
    const remoteCookieData = isPlainObject(sourceRemote?.cookieData) ? sourceRemote.cookieData : {};
    const data = {
      ...sourceData,
      ...authCookieData,
      ...remoteCookieData
    };
    const localCookie = firstNonEmptyString(data.localCookie, data.cookie, data.loginCookie, sourceAuth?.cookie);
    if (localCookie) {
      data.localCookie = localCookie;
    }
    const csrf = firstNonEmptyString(data.csrf, sourceAuth?.csrf);
    if (csrf) {
      data.csrf = csrf;
    }
    const macDmsValue = firstNonEmptyObject(data.macDms, sourceAuth?.macDms);
    if (macDmsValue) {
      data.macDms = macDmsValue;
    }
    data.amazonPage = firstNonEmptyString(data.amazonPage, sourceAuth?.amazonPage, this.config.amazonPage, 'amazon.de');
    data.deviceAppName = firstNonEmptyString(data.deviceAppName, sourceAuth?.deviceAppName, this.config.deviceAppName);
    data.dataVersion = data.dataVersion || 2;
    return data;
  }

  buildCookieRefreshOptions(cookieData) {
    const formerRegistrationData = {
      ...cookieData,
      localCookie: firstNonEmptyString(cookieData.localCookie, cookieData.cookie, cookieData.loginCookie),
      loginCookie: firstNonEmptyString(cookieData.loginCookie, cookieData.localCookie, cookieData.cookie)
    };
    return {
      amazonPage: firstNonEmptyString(this.config.amazonPage, cookieData.amazonPage, 'amazon.de'),
      baseAmazonPage: firstNonEmptyString(this.config.baseAmazonPage, cookieData.baseAmazonPage, 'amazon.com'),
      acceptLanguage: this.config.acceptLanguage || defaultAcceptLanguage(cookieData.amazonPage || this.config.amazonPage),
      deviceAppName: firstNonEmptyString(cookieData.deviceAppName, this.config.deviceAppName),
      logger: null,
      formerRegistrationData
    };
  }

  async refreshStoredAlexaCookieData(reason = 'auth-error') {
    const cookieData = this.getStoredCookieData();
    const refreshToken = firstNonEmptyString(cookieData.refreshToken);
    const localCookie = firstNonEmptyString(cookieData.localCookie, cookieData.cookie, cookieData.loginCookie);
    if (!refreshToken && !localCookie) {
      return false;
    }

    let tokenRefreshError = null;
    if (refreshToken && firstNonEmptyString(cookieData.loginCookie, cookieData.localCookie, cookieData.cookie)) {
      try {
        const refreshed = await this.refreshStoredCookieViaToken(cookieData);
        if (refreshed) {
          await this.applyRefreshedCookieData(refreshed);
          this.emitAuthEvent('token-refresh-ok', 'Alexa-Cookie wurde per Refresh-Token erneuert.');
          return true;
        }
      } catch (error) {
        tokenRefreshError = error;
      }
    }

    try {
      const refreshed = await this.refreshStoredCookieViaSpa(cookieData);
      if (refreshed) {
        await this.applyRefreshedCookieData(refreshed);
        this.emitAuthEvent('spa-cookie-refresh-ok', 'Alexa-Cookie wurde über Alexa-Websession erneuert.');
        return true;
      }
    } catch (error) {
      this.lastAuthError = summarizeAuthError(error);
      return false;
    }

    if (tokenRefreshError) {
      this.lastAuthError = summarizeAuthError(tokenRefreshError);
    }
    return false;
  }

  async refreshStoredCookieViaToken(cookieData) {
    const alexaCookie = this.alexaCookieModule || this.remote?.alexaCookie || loadAlexaCookie2();
    if (!alexaCookie || typeof alexaCookie.refreshAlexaCookie !== 'function') {
      return null;
    }

    const options = this.buildCookieRefreshOptions(cookieData);
    const result = await withTimeout(
      callAlexaCookieRefresh(alexaCookie, options),
      COOKIE_REFRESH_TIMEOUT_MS,
      'Alexa-Cookie-Token-Refresh Timeout.'
    );
    if (!isPlainObject(result)) return null;
    return normalizeRefreshedCookieData(cookieData, result);
  }

  async refreshStoredCookieViaSpa(cookieData) {
    const localCookie = firstNonEmptyString(cookieData.localCookie, cookieData.cookie, cookieData.loginCookie);
    if (!localCookie) return null;
    const fetchFn = this.fetch || globalThis.fetch;
    if (typeof fetchFn !== 'function') return null;

    const amazonPage = firstNonEmptyString(cookieData.amazonPage, this.config.amazonPage, 'amazon.de');
    const response = await withTimeout(
      fetchFn(`https://alexa.${amazonPage}/spa/index.html`, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(COOKIE_REFRESH_TIMEOUT_MS),
        headers: {
          Cookie: localCookie,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': this.config.acceptLanguage || defaultAcceptLanguage(amazonPage),
          'User-Agent': this.config.userAgent || 'Mozilla/5.0'
        }
      }),
      COOKIE_REFRESH_TIMEOUT_MS,
      'Alexa-SPA-Cookie-Refresh Timeout.'
    );
    const status = Number(response?.status || 0);
    const allowedRedirect = [301, 302, 303, 307, 308].includes(status);
    const location = response?.headers?.get?.('location') || '';
    if (allowedRedirect && /(?:signin|sign-in|login|authportal)/i.test(location)) throw new Error('Amazon-Login erforderlich.');
    if (status >= 400 || (!response?.ok && !allowedRedirect)) {
      throw new Error(`Alexa-SPA-Cookie-Refresh fehlgeschlagen (${status || 'unbekannt'}).`);
    }

    const setCookies = getSetCookieHeaders(response?.headers);
    const mergedCookie = mergeCookieHeader(localCookie, setCookies);
    const csrf = firstNonEmptyString(extractCookieValue(mergedCookie, 'csrf'), cookieData.csrf);
    const changed = Boolean(setCookies.length && mergedCookie !== localCookie) || csrf !== cookieData.csrf;
    if (!changed) return null;

    return normalizeRefreshedCookieData(cookieData, {
      localCookie: mergedCookie,
      csrf,
      tokenDate: cookieData.tokenDate
    });
  }

  async applyRefreshedCookieData(refreshedData) {
    if (this.disposed) return false;
    const data = normalizeRefreshedCookieData(this.getStoredCookieData(), refreshedData);
    const source = { cookieData: data };
    this.remoteGenerations.set(source, this.remoteGenerations.get(this.remote) ?? this.initSequence);
    await this.persistCookie(data.localCookie, data.csrf, data.macDms, source, this.auth);
    if (this.disposed) return false;
    this.auth = parseAlexaCookieFile(JSON.stringify(data));
    await this.applyCookieDataToRemote(data);
    this.lastAuthRefreshAt = new Date().toISOString();
    this.lastAuthError = null;
    if (this.ready) {
      this.authState = AUTH_STATE.READY;
      this.lastError = null;
    }
    return true;
  }

  async applyCookieDataToRemote(cookieData) {
    if (!this.remote || !isPlainObject(cookieData)) return;
    const nextCookieData = {
      ...(isPlainObject(this.remote.cookieData) ? this.remote.cookieData : {}),
      ...cookieData
    };
    const localCookie = firstNonEmptyString(nextCookieData.localCookie, nextCookieData.cookie, nextCookieData.loginCookie);
    if (localCookie) {
      nextCookieData.localCookie = localCookie;
      this.remote.cookie = localCookie;
    }
    const csrf = firstNonEmptyString(nextCookieData.csrf);
    if (csrf) {
      this.remote.csrf = csrf;
    }
    const macDmsValue = firstNonEmptyObject(nextCookieData.macDms);
    if (macDmsValue) {
      this.remote.macDms = macDmsValue;
    }
    this.remote.cookieData = nextCookieData;
    if (typeof this.remote.setCookie === 'function' && localCookie) {
      try {
        const result = this.remote.setCookie(localCookie);
        if (result && typeof result.then === 'function') {
          await result;
        }
      } catch (error) {
        this.lastAuthError = summarizeAuthError(error);
      }
    }
    this.applyCookieDataToRemoteOptions(nextCookieData);
  }

  applyCookieDataToRemoteOptions(cookieData) {
    if (!this.remote || !isPlainObject(cookieData)) return;
    const localCookie = firstNonEmptyString(cookieData.localCookie, cookieData.cookie, cookieData.loginCookie);
    const csrf = firstNonEmptyString(cookieData.csrf);
    const macDmsValue = firstNonEmptyObject(cookieData.macDms);
    const formerRegistrationData = buildFormerRegistrationData(cookieData);

    for (const key of ['options', '_options']) {
      const options = isPlainObject(this.remote[key]) ? this.remote[key] : {};
      this.remote[key] = options;
      options.cookie = cookieData;
      options.cookieJustCreated = false;
      if (formerRegistrationData) {
        options.formerRegistrationData = formerRegistrationData;
      }
      if (csrf) {
        options.csrf = csrf;
      }
      if (macDmsValue) {
        options.macDms = macDmsValue;
      }
      if (cookieData.amazonPage) {
        options.amazonPage = cookieData.amazonPage;
      }
      if (cookieData.deviceAppName) {
        options.deviceAppName = cookieData.deviceAppName;
      }
      if (localCookie || csrf) {
        options.headers = isPlainObject(options.headers) ? options.headers : {};
        if (localCookie) {
          options.headers.Cookie = localCookie;
        }
        if (csrf) {
          options.headers.csrf = csrf;
        }
      }
    }
  }

  getProxyOwnIp() {
    return String(
      this.config.proxyOwnIp ||
      this.rootConfig.alexaBridge?.advertiseIp ||
      firstLanAddress()
    ).trim();
  }

  markUnavailable(message, error) {
    for (const remote of new Set([this.remote, this.loginProxyRemote, this.loginProxySession?.remote])) {
      if (remote) this.disposeRemote(remote).catch(() => {});
    }
    this.ready = false;
    this.authState = AUTH_STATE.ERROR;
    this.remote = null;
    this.stopAuthRefreshTimer();
    this.stopLoginProxyReconnectTimer();
    this.clearLoginProxyState();
    this.lastError = error?.message ? `${message} (${error.message})` : message;
    console.warn(`TTS nicht bereit: ${this.lastError}`);
  }

  markWaitingForLogin(error, options = {}) {
    this.beginLoginProxySession({
      remote: options.remote || this.remote,
      auth: options.auth || this.auth,
      proxyResult: {
        error,
        loginUrl: extractLoginUrl(error)
      },
      previousReady: options.previousReady === true,
      previousRemote: options.previousRemote || null,
      sequence: options.sequence || this.initSequence
    });
  }

  beginLoginProxySession({ remote, auth, proxyResult, previousReady = false, previousRemote = null, sequence = this.initSequence }) {
    if (this.loginProxySession && this.loginProxyActive) {
      this.emitAuthEvent('wait-proxy-still-active', 'Amazon-Login wartet bereits auf Abschluss.');
      return this.loginProxySession;
    }

    const startedAt = new Date();
    const timeoutMinutes = numberInRange(
      this.config.loginProxyReconnectTimeoutMinutes,
      DEFAULT_LOGIN_RECONNECT_TIMEOUT_MINUTES,
      1,
      60
    );
    const loginUrl = proxyResult?.loginUrl || extractLoginUrl(proxyResult?.error);
    if (!(previousReady && previousRemote)) {
      this.stopAuthRefreshTimer();
    }
    this.authState = AUTH_STATE.WAIT_PROXY;
    this.ready = previousReady && Boolean(previousRemote);
    if (this.ready) {
      this.remote = previousRemote;
    } else if (remote) {
      this.remote = remote;
    }
    this.auth = auth || this.auth;
    this.loginProxyActive = true;
    this.loginUrl = loginUrl;
    this.loginProxyRemote = remote;
    this.loginProxyStartedAt = startedAt.toISOString();
    this.loginProxyExpiresAt = new Date(startedAt.getTime() + timeoutMinutes * 60_000).toISOString();
    this.resetLoginProxyReconnectState(startedAt);
    this.loginProxySession = {
      remote,
      auth,
      loginUrl,
      startedAt: this.loginProxyStartedAt,
      expiresAt: this.loginProxyExpiresAt,
      previousReady: this.ready,
      previousRemote: this.ready ? previousRemote : null,
      sequence
    };
    const message = proxyResult?.error?.message || String(proxyResult?.error || 'Amazon-Login erforderlich.');
    if (this.ready) {
      this.lastAuthError = `Neue Amazon-Anmeldung empfohlen. ${message}`;
      this.lastError = null;
      this.emitAuthEvent('wait-proxy-started', 'Amazon-Neuanmeldung empfohlen; bestehende TTS-Verbindung bleibt aktiv.');
    } else {
      this.lastError = `Amazon-Login erforderlich. ${message}`;
      this.emitAuthEvent('login-required', 'Amazon-Login ist erforderlich.');
    }
    this.startLoginProxyReconnectTimer();
    console.warn(`TTS wartet auf Amazon-Login: ${message}`);
    return this.loginProxySession;
  }

  clearLoginProxyState() {
    this.loginProxyActive = false;
    this.loginUrl = null;
    this.loginProxyRemote = null;
    this.loginProxyStartedAt = null;
    this.loginProxyExpiresAt = null;
    this.loginProxyReconnectAttempts = 0;
    this.loginProxyLastHandledCookieMtimeMs = null;
    this.loginProxyReconnectBackoffUntil = null;
    this.loginProxyRemoteCookieFingerprint = null;
    this.loginProxySession = null;
  }

  resetLoginProxyReconnectState(startedAt = new Date()) {
    const startedMs = startedAt instanceof Date ? startedAt.getTime() : Date.parse(startedAt);
    this.loginProxyReconnectAttempts = 0;
    this.loginProxyLastHandledCookieMtimeMs = Number.isFinite(startedMs) ? startedMs : null;
    this.loginProxyReconnectBackoffUntil = null;
    this.loginProxyRemoteCookieFingerprint = cookieDataFingerprint(this.auth?.originalData);
  }

  startAuthRefreshTimer() {
    if (this.disposed) return;
    this.stopAuthRefreshTimer();
    if (!this.config.enabled || !this.ready) return;
    const intervalMs = numberInRange(
      this.config.authRefreshIntervalHours,
      DEFAULT_AUTH_REFRESH_HOURS,
      1,
      168
    ) * 60 * 60 * 1000;
    this.authRefreshTimer = setTimeout(() => {
      this.authRefreshTimer = null;
      this.refreshAuth('scheduled-refresh').catch((error) => {
        this.lastAuthError = summarizeAuthError(error);
        this.emitAuthEvent('refresh-failed', 'Geplanter Alexa-Auth-Refresh ist fehlgeschlagen.');
      });
    }, intervalMs);
    this.authRefreshTimer.unref?.();
  }

  stopAuthRefreshTimer() {
    if (this.authRefreshTimer) {
      clearTimeout(this.authRefreshTimer);
      this.authRefreshTimer = null;
    }
  }

  startLoginProxyReconnectTimer() {
    if (this.disposed) return;
    this.stopLoginProxyReconnectTimer();
    if (!this.loginProxyActive || this.config.loginProxyAutoReconnect === false || !this.config.cookieFile) return;
    const intervalMs = numberInRange(
      this.config.loginProxyReconnectIntervalSeconds,
      DEFAULT_LOGIN_RECONNECT_INTERVAL_SECONDS,
      5,
      120
    ) * 1000;
    this.loginProxyReconnectTimer = setTimeout(() => {
      this.loginProxyReconnectTimer = null;
      this.checkLoginProxyReconnect().catch((error) => {
        this.lastAuthError = summarizeAuthError(error);
      });
    }, intervalMs);
    this.loginProxyReconnectTimer.unref?.();
  }

  stopLoginProxyReconnectTimer() {
    if (this.loginProxyReconnectTimer) {
      clearTimeout(this.loginProxyReconnectTimer);
      this.loginProxyReconnectTimer = null;
    }
  }

  async checkLoginProxyReconnect() {
    if (!this.loginProxyActive) {
      return;
    }
    if (this.loginProxySession) {
      const expiresAt = Date.parse(this.loginProxyExpiresAt || '');
      if (Number.isFinite(expiresAt) && Date.now() > expiresAt) {
        await this.expireLoginProxySession();
        return;
      }
      await this.tryCompleteLoginProxySessionFromCookie();
      this.startLoginProxyReconnectTimer();
      return;
    }
    if (this.loginProxyReconnectRunning) {
      this.startLoginProxyReconnectTimer();
      return;
    }

    const expiresAt = Date.parse(this.loginProxyExpiresAt || '');
    if (Number.isFinite(expiresAt) && Date.now() > expiresAt) {
      this.lastAuthError = 'Automatischer TTS-Reconnect nach Amazon-Login ist abgelaufen.';
      this.emitAuthEvent('refresh-failed', 'Automatischer TTS-Reconnect ist abgelaufen.');
      return;
    }

    if (this.loginProxyReconnectBackoffUntil && Date.now() < this.loginProxyReconnectBackoffUntil) {
      this.startLoginProxyReconnectTimer();
      return;
    }

    const remoteWithLoginProxy = this.loginProxyRemote || this.remote;
    const remoteCookieData = isPlainObject(remoteWithLoginProxy?.cookieData) ? remoteWithLoginProxy.cookieData : null;
    const hasNewRemoteCookieData = this.hasNewLoginProxyCookieData(remoteCookieData);
    const cookieFileChanged = await this.cookieFileChangedAfterLoginStart();
    if (!hasNewRemoteCookieData && !cookieFileChanged) {
      this.startLoginProxyReconnectTimer();
      return;
    }

    this.loginProxyReconnectRunning = true;
    try {
      let reconnectReason = null;
      const cookiePersisted = hasNewRemoteCookieData
        ? await this.persistCookie(undefined, undefined, undefined, remoteWithLoginProxy, this.auth)
        : false;
      if (cookiePersisted) {
        this.loginProxyRemoteCookieFingerprint = cookieDataFingerprint(remoteCookieData);
        reconnectReason = 'login-proxy-cookie-data';
        this.loginProxyLastHandledCookieMtimeMs = await this.getCookieFileMtimeMs() || Date.now();
      } else if (cookieFileChanged) {
        this.loginProxyLastHandledCookieMtimeMs = await this.getCookieFileMtimeMs() || Date.now();
        reconnectReason = 'login-proxy-cookie-updated';
      }

      if (!reconnectReason) {
        this.startLoginProxyReconnectTimer();
        return;
      }
      this.loginProxyReconnectAttempts += 1;
      const result = await this.reconnect(reconnectReason);
      if (result.ok) return;
      this.deferNextLoginProxyReconnect();
    } finally {
      this.loginProxyReconnectRunning = false;
    }

    if (this.loginProxyActive) {
      this.startLoginProxyReconnectTimer();
    }
  }

  async tryCompleteLoginProxySessionFromCookie() {
    const session = this.loginProxySession;
    if (!session || !this.loginProxyActive || this.loginProxyReconnectRunning) {
      return false;
    }

    const remoteCookieData = isPlainObject(session.remote?.cookieData) ? session.remote.cookieData : null;
    const hasNewRemoteCookieData = this.hasNewLoginProxyCookieData(remoteCookieData);
    const cookieFileChanged = await this.cookieFileChangedAfterLoginStart();
    if (!hasNewRemoteCookieData && !cookieFileChanged) {
      return false;
    }

    this.loginProxyReconnectRunning = true;
    try {
      let auth = session.auth || this.auth;
      let canCommitSessionRemote = false;

      if (hasNewRemoteCookieData) {
        const persisted = await this.persistCookie(undefined, undefined, undefined, session.remote, session.auth);
        if (this.config.cookieFile) {
          auth = parseAlexaCookieFile(await readFile(this.config.cookieFile, 'utf8'));
        }
        canCommitSessionRemote = persisted || hasReusableAuthData(auth);
      } else if (cookieFileChanged) {
        if (this.config.cookieFile) {
          auth = parseAlexaCookieFile(await readFile(this.config.cookieFile, 'utf8'));
        }
        canCommitSessionRemote = Boolean(remoteCookieData && hasReusableAuthData(auth));
      }

      if (!canCommitSessionRemote || !hasReusableAuthData(auth)) {
        return false;
      }

      await verifyRemoteAuthentication(session.remote);
      await refreshRemoteInventory(session.remote);
      if (this.disposed || this.loginProxySession !== session) return false;
      if (!await this.commitRemoteCandidate(session.remote, auth)) return false;
      this.lastAuthRefreshAt = new Date().toISOString();
      this.lastAuthError = null;
      this.emitAuthEvent('wait-proxy-success', 'Amazon-Login wurde über Cookie-Daten abgeschlossen.');
      this.emitAuthEvent('candidate-committed', 'Neue Alexa-TTS-Verbindung wurde übernommen.');
      return true;
    } catch (error) {
      this.lastAuthError = summarizeAuthError(error);
      this.deferNextLoginProxyReconnect();
      return false;
    } finally {
      this.loginProxyReconnectRunning = false;
    }
  }

  async cookieFileChangedAfterLoginStart() {
    const startedAt = Date.parse(this.loginProxyStartedAt || '');
    if (!Number.isFinite(startedAt)) return false;
    const lastHandledAt = Number.isFinite(this.loginProxyLastHandledCookieMtimeMs)
      ? this.loginProxyLastHandledCookieMtimeMs
      : startedAt;
    try {
      const mtimeMs = await this.getCookieFileMtimeMs();
      return Number.isFinite(mtimeMs) && mtimeMs > lastHandledAt + 1;
    } catch {
      return false;
    }
  }

  async getCookieFileMtimeMs() {
    if (!this.config.cookieFile) return NaN;
    const fileStat = await stat(this.config.cookieFile);
    return fileStat.mtimeMs;
  }

  hasNewLoginProxyCookieData(cookieData) {
    if (!isPlainObject(cookieData) || !Object.keys(cookieData).length) return false;

    const sourceData = isPlainObject(this.auth?.originalData) ? this.auth.originalData : {};
    const localCookie = firstNonEmptyString(cookieData.localCookie, cookieData.cookie, cookieData.loginCookie);
    const csrf = firstNonEmptyString(cookieData.csrf);
    const previousCookie = firstNonEmptyString(sourceData.localCookie, sourceData.cookie, sourceData.loginCookie, this.auth?.cookie);
    const previousCsrf = firstNonEmptyString(sourceData.csrf, this.auth?.csrf);
    const tokenDateMs = cookieDataTimeMs(cookieData.tokenDate);
    const previousTokenDateMs = cookieDataTimeMs(sourceData.tokenDate);
    const loginStartedAt = Date.parse(this.loginProxyStartedAt || '');

    const cookieChanged = Boolean(localCookie && localCookie !== previousCookie);
    const csrfChanged = Boolean(csrf && csrf !== previousCsrf);
    const tokenDateIsFresh = Number.isFinite(tokenDateMs) &&
      Number.isFinite(loginStartedAt) &&
      tokenDateMs > loginStartedAt &&
      (!Number.isFinite(previousTokenDateMs) || tokenDateMs > previousTokenDateMs);

    if (!cookieChanged && !csrfChanged && !tokenDateIsFresh) return false;

    const fingerprint = cookieDataFingerprint(cookieData);
    return Boolean(fingerprint && fingerprint !== this.loginProxyRemoteCookieFingerprint);
  }

  deferNextLoginProxyReconnect() {
    const intervalMs = numberInRange(
      this.config.loginProxyReconnectIntervalSeconds,
      DEFAULT_LOGIN_RECONNECT_INTERVAL_SECONDS,
      5,
      120
    ) * 1000;
    const multiplier = Math.min(Math.max(this.loginProxyReconnectAttempts, 1), 12);
    this.loginProxyReconnectBackoffUntil = Date.now() + Math.min(intervalMs * multiplier, 5 * 60_000);
  }

  async handleLoginProxyFinal(sequence, result) {
    const session = this.loginProxySession;
    if (!session || session.sequence !== sequence) {
      if (result?.ok === true) {
        this.emitAuthEvent('candidate-discarded', 'Veraltetes Alexa-TTS-Login-Ergebnis wurde verworfen.');
      }
      return;
    }

    if (result.ok) {
      try {
        const persisted = await this.persistCookie(undefined, undefined, undefined, session.remote, session.auth);
        let auth = session.auth;
        if (persisted && this.config.cookieFile) {
          auth = parseAlexaCookieFile(await readFile(this.config.cookieFile, 'utf8'));
        }
        await this.commitRemoteCandidate(session.remote, auth);
        this.lastAuthRefreshAt = new Date().toISOString();
        this.lastAuthError = null;
        this.emitAuthEvent('wait-proxy-success', 'Amazon-Login wurde abgeschlossen.');
        this.emitAuthEvent('candidate-committed', 'Neue Alexa-TTS-Verbindung wurde übernommen.');
      } catch (error) {
        await this.handleLoginProxyFinal(sequence, { ok: false, loginRequired: false, error });
      }
      return;
    }

    this.lastAuthError = summarizeAuthError(result.error);
    this.emitAuthEvent('refresh-failed', 'Alexa-TTS-Login-Session ist fehlgeschlagen.');
    if (session.previousReady && session.previousRemote) {
      this.ready = true;
      this.authState = AUTH_STATE.READY;
      this.remote = session.previousRemote;
      this.lastError = null;
      this.startAuthRefreshTimer();
      await this.disposeRemote(session.remote);
      this.clearLoginProxyState();
      return;
    }

    await this.disposeRemote(session.remote);
    this.clearLoginProxyState();
    this.markUnavailable('Alexa TTS konnte nach Amazon-Login nicht verbunden werden.', result.error);
  }

  async expireLoginProxySession() {
    const session = this.loginProxySession;
    this.lastAuthError = 'Amazon-Login wurde nicht innerhalb der Wartezeit abgeschlossen.';
    this.emitAuthEvent('wait-proxy-expired', 'Amazon-Login wurde nicht innerhalb der Wartezeit abgeschlossen.');
    if (session?.previousReady && session.previousRemote) {
      this.ready = true;
      this.authState = AUTH_STATE.READY;
      this.remote = session.previousRemote;
      this.lastError = null;
      this.startAuthRefreshTimer();
      await this.disposeRemote(session.remote);
      this.clearLoginProxyState();
      return;
    }
    await this.disposeRemote(session?.remote);
    this.clearLoginProxyState();
    this.ready = false;
    this.authState = AUTH_STATE.ERROR;
    this.lastError = 'Amazon-Login erforderlich. Der Login-Link ist abgelaufen.';
  }

  get speechReady() {
    return this.ready && this.inventoryReady !== false;
  }

  getStatus() {
    return {
      enabled: Boolean(this.config.enabled),
      ready: this.speechReady,
      authReady: this.ready,
      inventoryReady: this.inventoryReady,
      missingTargets: [...this.missingTargets],
      lastInventoryRefreshAt: this.lastInventoryRefreshAt,
      inventoryCount: Object.keys(this.remote?.serialNumbers || {}).length,
      error: this.lastError || this.lastDeviceError,
      lastDelivery: this.lastDelivery,
      testedAlexaRemoteVersion: TESTED_ALEXA_REMOTE_VERSION,
      defaultDevices: configuredDeviceList(this.config.defaultDevices),
      allDevices: configuredDeviceList(this.config.allDevices),
      alarmDevices: configuredDeviceList(this.config.alarmDevices),
      defaultSpeakDevices: configuredDeviceList(this.getDefaultSpeakDevices()),
      defaultVolume: normalizeVolume(this.config.defaultVolume, 40),
      alarmVolume: normalizeVolume(this.config.alarmVolume, 100),
      nativeSequences: this.hasNativeSequenceSupport(),
      auth: this.getAuthStatus()
    };
  }

  getDefaultSpeakDevices() {
    return firstNonEmpty(this.config.defaultDevices, this.config.allDevices, this.config.alarmDevices);
  }

  previewTargets(kind = 'speak', devices) {
    const targets = this.normalizeDevices(devices || (kind === 'alarm'
      ? firstNonEmpty(this.config.alarmDevices, this.config.allDevices, this.config.defaultDevices)
      : this.getDefaultSpeakDevices()));
    const names = targets.map((serial) => ({ serial, name: this.findNativeDevice(serial)?.accountName || serial }));
    try {
      const effective = this.resolveNativeDevices(targets).map((device) => ({ serial: device.serialNumber, name: device.raw.accountName || device.serialNumber }));
      return { targets: names, effective, resolved: true, checkedAt: this.lastInventoryRefreshAt, native: this.hasNativeSequenceSupport() };
    } catch {
      return { targets: names, effective: [], resolved: false, checkedAt: this.lastInventoryRefreshAt, native: this.hasNativeSequenceSupport() };
    }
  }

  getAuthStatus() {
    const sourceData = isPlainObject(this.auth?.originalData) ? this.auth.originalData : {};
    const tokenAgeMs = tokenAgeMsFromDate(sourceData.tokenDate);
    return {
      cookieFile: this.config.cookieFile || '',
      cookieJson: Boolean(this.auth?.isJson),
      hasLocalCookie: Boolean(firstNonEmptyString(sourceData.localCookie, this.auth?.cookie)),
      hasLoginCookie: Boolean(firstNonEmptyString(sourceData.loginCookie)),
      hasRefreshToken: Boolean(firstNonEmptyString(sourceData.refreshToken)),
      hasDeviceSerial: Boolean(firstNonEmptyString(sourceData.deviceSerial, sourceData.deviceId)),
      hasCsrf: Boolean(firstNonEmptyString(sourceData.csrf, this.auth?.csrf)),
      hasMacDms: Boolean(firstNonEmptyObject(sourceData.macDms, this.auth?.macDms)),
      amazonPage: sourceData.amazonPage || this.auth?.amazonPage || this.config.amazonPage || '',
      tokenDate: sourceData.tokenDate || null,
      tokenAgeHours: Number.isFinite(tokenAgeMs) ? Math.round(tokenAgeMs / 36_000) / 100 : null,
      state: this.authState,
      lastCookiePersistAt: this.lastCookiePersistAt,
      lastAuthRefreshAt: this.lastAuthRefreshAt,
      lastAuthError: this.lastAuthError,
      loginProxyActive: this.loginProxyActive,
      loginUrl: this.loginUrl,
      loginProxyStartedAt: this.loginProxyStartedAt,
      loginProxyExpiresAt: this.loginProxyExpiresAt
    };
  }

  async reconnect(reason = 'manual-reconnect') {
    if (this.loginProxySession && this.loginProxyActive) {
      this.emitAuthEvent('wait-proxy-still-active', 'Amazon-Login wartet bereits auf Abschluss.');
      return { ok: false, waitProxy: true, ready: this.ready, status: this.getStatus() };
    }
    const previousReady = this.ready && this.remote;
    this.stopAuthRefreshTimer();
    this.stopLoginProxyReconnectTimer();
    this.authState = AUTH_STATE.REFRESHING;
    this.emitAuthEvent('refresh-started', `Alexa TTS wird neu verbunden (${reason}).`);
    try {
      let AlexaRemote = this.AlexaRemote;
      if (!AlexaRemote) {
        AlexaRemote = loadAlexaRemote2();
        this.AlexaRemote = AlexaRemote;
      }

      const auth = parseAlexaCookieFile(await readFile(this.config.cookieFile, 'utf8'));
      this.emitAuthEvent('cookie-read', 'Alexa-Cookie-Datei wurde neu gelesen.');
      const candidateRemote = new AlexaRemote();
      this.attachCookiePersistence(candidateRemote, auth);
      const sequence = ++this.initSequence;
      const result = await this.initAlexaRemote(candidateRemote, auth, { commit: false, sequence });
      if (!result.ok) {
        if (result.waitProxy) {
          return {
            ok: false,
            waitProxy: true,
            ready: this.ready,
            status: this.getStatus(),
            error: 'Amazon-Login wartet auf Abschluss.'
          };
        }
        if (previousReady) {
          this.lastAuthError = summarizeAuthError(result.error);
          if (result.loginRequired) {
            this.setLoginProxyRecommendation(result.error, candidateRemote, auth, previousReady, this.remote, sequence);
            this.emitAuthEvent('login-required', 'Neue Amazon-Anmeldung empfohlen; bestehende TTS-Verbindung bleibt aktiv.');
          } else {
            this.authState = AUTH_STATE.READY;
            this.startAuthRefreshTimer();
            await this.disposeRemote(candidateRemote);
          }
          this.emitAuthEvent('refresh-failed', 'Neue Alexa-TTS-Verbindung konnte nicht ersetzt werden; bestehende Verbindung bleibt aktiv.');
          return {
            ok: false,
            ready: this.ready,
            status: this.getStatus(),
            error: 'Neue Verbindung konnte nicht ersetzt werden, bestehende TTS-Verbindung bleibt aktiv.'
          };
        }

        if (result.loginRequired) {
          this.markWaitingForLogin(result.error, { remote: candidateRemote, auth, sequence });
        } else {
          this.markUnavailable('Alexa TTS konnte nicht neu verbunden werden.', result.error);
          await this.disposeRemote(candidateRemote);
        }
        this.emitAuthEvent('refresh-failed', 'Alexa TTS konnte nicht neu verbunden werden.');
        return { ok: false, ready: this.ready, status: this.getStatus() };
      }

      await this.commitRemoteCandidate(candidateRemote, auth);
      this.lastAuthRefreshAt = new Date().toISOString();
      this.lastAuthError = null;
      this.emitAuthEvent('refresh-ok', 'Alexa TTS wurde neu verbunden.');
      return { ok: true, ready: this.ready, status: this.getStatus() };
    } catch (error) {
      this.lastAuthError = summarizeAuthError(error);
      if (!previousReady) {
        this.ready = false;
        this.authState = AUTH_STATE.ERROR;
        this.lastError = `Alexa TTS konnte nicht neu verbunden werden. ${error.message}`;
      } else {
        this.authState = AUTH_STATE.READY;
        this.startAuthRefreshTimer();
      }
      this.emitAuthEvent('refresh-failed', 'Alexa TTS konnte nicht neu verbunden werden.');
      return {
        ok: false,
        ready: this.ready,
        status: this.getStatus(),
        error: previousReady
          ? 'Neue Verbindung konnte nicht ersetzt werden, bestehende TTS-Verbindung bleibt aktiv.'
          : this.lastError
      };
    }
  }

  setLoginProxyRecommendation(error, remote = null, auth = this.auth, previousReady = Boolean(this.ready && this.remote), previousRemote = this.remote, sequence = this.initSequence) {
    return this.beginLoginProxySession({
      remote,
      auth,
      proxyResult: { error, loginUrl: extractLoginUrl(error) },
      previousReady,
      previousRemote,
      sequence
    });
  }

  async disposeRemote(remote = this.remote) {
    if (!remote) return;
    if (this.retiredRemotes.has(remote)) return;
    this.retiredRemotes.add(remote);
    this.pendingCandidates.delete(remote);
    this.pendingCookies.delete(remote);
    const listener = this.cookieListeners.get(remote);
    if (listener) remote.removeListener?.('cookie', listener);
    this.cookieListeners.delete(remote);
    await stopRemote(remote);
  }

  async speak(text, devices = this.getDefaultSpeakDevices()) {
    this.assertReady();
    const targets = this.normalizeDevices(devices);
    this.assertDevices(targets);
    return await this.sendSequenceToTargets('speak', text, targets);
  }

  async speakConfirmationPhrase(devices) {
    this.assertReady();
    return this.sendSequence('curatedtts', 'confirmations', devices);
  }

  async alarm(text, devices = firstNonEmpty(this.config.alarmDevices, this.config.allDevices, this.config.defaultDevices), volume = this.config.alarmVolume) {
    this.assertReady();
    return await this.speakAtVolume(text, normalizeVolume(volume, 100), devices);
  }

  async speakAtVolume(text, volume, devices = this.getDefaultSpeakDevices()) {
    this.assertReady();
    return await this.sendSequence('speakAtVolume', text, devices, normalizeVolume(volume, this.config.defaultVolume ?? 40));
  }

  async setVolume(volume, devices = firstNonEmpty(this.config.allDevices, this.config.defaultDevices)) {
    this.assertReady();
    const value = normalizeVolume(volume, NaN);
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      throw new Error(`Ungültige Alexa-Lautstärke: ${volume}`);
    }

    const targets = this.normalizeDevices(devices);
    this.assertDevices(targets);
    return await this.sendCommandToTargets('volume', value, targets);
  }

  async getDeviceInventory({ refresh = true } = {}) {
    if (!refresh) return normalizeDeviceList(serialNumberMapToDevices(this.remote?.serialNumbers));
    this.assertReady();
    await this.refreshDeviceInventory();
    return normalizeDeviceList(serialNumberMapToDevices(this.remote?.serialNumbers));
  }

  async refreshDeviceInventory() {
    const remote = this.remote;
    if (this.inventoryRefreshPromise && this.inventoryRefreshRemote === remote) return this.inventoryRefreshPromise;
    this.inventoryRefreshRemote = remote;
    const operation = (async () => {
      try {
        await refreshRemoteInventory(remote);
        if (this.disposed || remote !== this.remote) throw new Error('Alexa-Verbindung wurde zwischenzeitlich ersetzt.');
        this.inventoryReady = true;
        this.lastInventoryRefreshAt = new Date().toISOString();
        this.lastDeviceError = null;
        for (const target of this.missingTargets) if (this.findNativeDevice(target)) this.missingTargets.delete(target);
      } catch (error) {
        if (!this.disposed && remote === this.remote) {
          this.inventoryReady = false;
          this.lastDeviceError = 'Alexa-Geräteinventar konnte nicht bestätigt werden.';
        }
        throw error;
      }
    })();
    this.inventoryRefreshPromise = operation.finally(() => {
      if (this.inventoryRefreshRemote === remote) {
        this.inventoryRefreshPromise = null;
        this.inventoryRefreshRemote = null;
      }
    });
    return this.inventoryRefreshPromise;
  }

  async withDeviceRecovery(action, targets = []) {
    if (this.inventoryRefreshPromise) await this.inventoryRefreshPromise;
    try { return await action(); }
    catch (error) {
      if (!isUnknownDeviceError(error)) throw error;
      this.emitAuthEvent('device-inventory-refresh', 'Alexa-Ziel nicht gefunden. Inventar wird aktualisiert.');
      await this.refreshDeviceInventory();
      try { return await action(); }
      catch (retryError) {
        if (isUnknownDeviceError(retryError)) {
          const target = retryError.target || (targets.length === 1 ? targets[0] : '');
          if (target && this.missingTargets.size < 100) this.missingTargets.add(String(target).slice(0, 200));
        }
        throw retryError;
      }
    }
  }

  async sendSequence(type, text, devices, volume) {
    if (!text || typeof text !== 'string') {
      throw new Error('TTS braucht einen Text im Request-Body.');
    }
    const targets = this.normalizeDevices(devices);
    this.assertDevices(targets);
    return await this.sendSequenceToTargets(type, text, targets, volume);
  }

  async sendSequenceToTargets(type, text, targets, volume) {
    try { return await this.sendSequenceToTargetsOnce(type, text, targets, volume); }
    catch (error) {
      if (!error.delivery) this.recordDelivery(targets.map((device) => ({ device, ok: false, unconfirmed: error.code === 'TTS_TIMEOUT', error: summarizeAuthError(error) })), type);
      throw error;
    }
  }

  async sendSequenceToTargetsOnce(type, text, targets, volume) {
    if (!text || typeof text !== 'string') {
      throw new Error('TTS braucht einen Text im Request-Body.');
    }
    if (await this.withDeviceRecovery(() => this.withAuthRetry(`tts-${type}`, () => this.tryNativeSequence(type, text, targets, volume)), targets)) {
      return this.recordDelivery(targets.map((device) => ({ device, ok: true })), type);
    }
    return await this.runForTargets(targets, (device) => this.withDeviceRecovery(() => this.withAuthRetry(`tts-${type}`, () => this.exec(device, type, text, volume)), [device]), type);
  }

  async sendCommandToTargets(type, value, targets) {
    try { return await this.sendCommandToTargetsOnce(type, value, targets); }
    catch (error) {
      if (!error.delivery) this.recordDelivery(targets.map((device) => ({ device, ok: false, unconfirmed: error.code === 'TTS_TIMEOUT', error: summarizeAuthError(error) })), type);
      throw error;
    }
  }

  async sendCommandToTargetsOnce(type, value, targets) {
    if (await this.withDeviceRecovery(() => this.withAuthRetry(`tts-${type}`, () => this.tryNativeCommand(type, value, targets)), targets)) {
      return this.recordDelivery(targets.map((device) => ({ device, ok: true })), type);
    }
    return await this.runForTargets(targets, (device) => this.withDeviceRecovery(() => this.withAuthRetry(`tts-${type}`, () => this.exec(device, type, value)), [device]), type);
  }

  async withAuthRetry(reason, action) {
    try {
      return await action();
    } catch (error) {
      if (!isAuthError(error)) throw error;
      this.lastAuthError = summarizeAuthError(error);
      if (await this.refreshExistingRemoteAuth(reason, error)) {
        try {
          return await action();
        } catch (retryError) {
          if (!isAuthError(retryError)) throw retryError;
          this.lastAuthError = summarizeAuthError(retryError);
          error = retryError;
        }
      }
      await this.refreshAuth(reason, error, { forceCandidate: true });
      const retryRemote = this.remote;
      try { return await action(); }
      catch (finalError) {
        if (isAuthError(finalError) && !this.disposed && retryRemote === this.remote) {
          this.ready = false;
          this.lastAuthError = summarizeAuthError(finalError);
          this.lastError = 'Amazon lehnt den TTS-Aufruf auch nach dem Wiederherstellungsversuch ab. TTS neu verbinden oder Login prüfen.';
          this.authState = this.loginProxyActive ? AUTH_STATE.WAIT_PROXY : AUTH_STATE.ERROR;
          this.stopAuthRefreshTimer();
          this.emitAuthEvent('refresh-failed', this.lastError);
        }
        throw finalError;
      }
    }
  }

  async refreshExistingRemoteAuth(reason = 'auth-error', error = null) {
    if (this.disposed) return false;
    if (this.existingRefreshPromise) return this.existingRefreshPromise;
    this.existingRefreshPromise = this.refreshExistingRemoteAuthInternal(reason, error).finally(() => { this.existingRefreshPromise = null; });
    return this.existingRefreshPromise;
  }

  async refreshExistingRemoteAuthInternal(reason = 'auth-error', error = null) {
    if (!this.ready || !this.remote) return false;
    const method = ['refreshAlexaCookies', 'refreshCookie'].find((name) => typeof this.remote?.[name] === 'function');

    this.emitAuthEvent('existing-cookie-refresh-started', `Alexa-Auth wird auf der bestehenden Verbindung erneuert (${reason}).`);
    let methodError = null;
    if (method) {
      try {
        const refreshResult = await withTimeout(callMaybeCallback(this.remote, method), NATIVE_SEQUENCE_TIMEOUT_MS, 'Alexa-Auth-Refresh Timeout.');
        if (isPlainObject(refreshResult)) {
          this.remote.cookieData = {
            ...(isPlainObject(this.remote.cookieData) ? this.remote.cookieData : {}),
            ...refreshResult
          };
        }
        if (isPlainObject(this.remote.cookieData)) {
          await this.applyCookieDataToRemote(this.remote.cookieData);
        }
        await this.persistCookie(undefined, undefined, undefined, this.remote, this.auth);
        this.lastAuthRefreshAt = new Date().toISOString();
        this.lastAuthError = null;
        this.authState = AUTH_STATE.READY;
        this.emitAuthEvent('existing-cookie-refresh-ok', 'Alexa-Auth wurde auf der bestehenden Verbindung erneuert.');
        return true;
      } catch (refreshError) {
        methodError = refreshError;
      }
    }

    try {
      if (await this.refreshStoredAlexaCookieData(reason)) {
        this.emitAuthEvent('existing-cookie-refresh-ok', 'Alexa-Auth wurde mit gespeicherten Cookie-Daten erneuert.');
        return true;
      }
    } catch (refreshError) {
      methodError = refreshError;
    }

    this.lastAuthError = summarizeAuthError(methodError || error);
    this.emitAuthEvent('existing-cookie-refresh-failed', 'Alexa-Auth konnte auf der bestehenden Verbindung nicht erneuert werden.');
    return false;
  }

  async refreshAuth(reason = 'auth-error', error = null, options = {}) {
    if (this.disposed) throw new Error('TTS wurde beendet.');
    while (this.authRefreshPromise) {
      const alreadyForced = this.activeForceCandidate;
      try { await this.authRefreshPromise; }
      catch (refreshError) { if (!options.forceCandidate || alreadyForced) throw refreshError; }
      if (!options.forceCandidate || alreadyForced) return;
    }
    this.activeForceCandidate = options.forceCandidate === true;
    this.authRefreshPromise = this.refreshAuthInternal(reason, error, options).finally(() => {
      this.authRefreshPromise = null;
      this.activeForceCandidate = false;
    });
    return await this.authRefreshPromise;
  }

  async refreshAuthInternal(reason, error, options = {}) {
    if (this.disposed) throw new Error('TTS wurde beendet.');
    const previousReady = this.ready && this.remote;
    const forceCandidate = options.forceCandidate === true;
    if (reason === 'scheduled-refresh') {
      this.emitAuthEvent('scheduled-refresh-started', 'Geplanter Alexa-Auth-Refresh wurde gestartet.');
    }
    if (this.loginProxySession && this.loginProxyActive) {
      if (previousReady) {
        const refreshed = await this.refreshExistingRemoteAuth(reason, error);
        if (this.loginProxySession && this.loginProxyActive) {
          this.authState = AUTH_STATE.WAIT_PROXY;
        }
        if (this.ready) {
          this.startAuthRefreshTimer();
        }
        if (refreshed) return;
      }
      throw new Error(this.lastError || this.lastAuthError || 'Amazon-Login wartet auf Abschluss.');
    }

    if (previousReady && !forceCandidate) {
      this.stopAuthRefreshTimer();
      const refreshed = await this.refreshExistingRemoteAuth(reason, error);
      if (refreshed) {
        this.ready = true;
        this.authState = AUTH_STATE.READY;
        this.lastError = null;
        this.startAuthRefreshTimer();
        return;
      }
    }

    this.stopAuthRefreshTimer();
    this.authState = AUTH_STATE.REFRESHING;
    this.lastAuthError = summarizeAuthError(error);
    this.emitAuthEvent('candidate-refresh-started', `Neue Alexa-TTS-Verbindung wird vorbereitet (${reason}).`);

    if (forceCandidate) {
      try {
        await this.refreshStoredAlexaCookieData(`${reason}-candidate`);
      } catch (refreshError) {
        this.lastAuthError = summarizeAuthError(refreshError);
      }
    }

    if (!hasReusableAuthData(this.auth)) {
      if (previousReady) {
        this.lastAuthError = 'Keine wiederverwendbaren Cookie-Daten vorhanden; bestehende TTS-Verbindung bleibt aktiv.';
        this.authState = AUTH_STATE.READY;
        this.startAuthRefreshTimer();
      } else {
        this.markWaitingForLogin(new Error('Keine wiederverwendbaren Cookie-Daten vorhanden.'));
      }
      this.emitAuthEvent('refresh-failed', 'Alexa-Auth konnte nicht automatisch erneuert werden.');
      throw new Error(this.lastError || this.lastAuthError || 'Amazon-Login erforderlich.');
    }

    let AlexaRemote = this.AlexaRemote;
    if (!AlexaRemote) {
      AlexaRemote = loadAlexaRemote2();
      this.AlexaRemote = AlexaRemote;
    }

    const auth = this.auth;
    const candidateRemote = new AlexaRemote();
    this.attachCookiePersistence(candidateRemote, auth);
    const sequence = ++this.initSequence;
    const result = await this.initAlexaRemote(candidateRemote, auth, { commit: false, sequence });
    if (!result.ok) {
      if (result.waitProxy) {
        this.emitAuthEvent('refresh-failed', 'Alexa-Auth wartet auf Amazon-Login.');
        throw new Error(this.lastError || 'Amazon-Login wartet auf Abschluss.');
      }
      if (previousReady) {
        this.lastAuthError = summarizeAuthError(result.error);
        if (result.loginRequired) {
          this.setLoginProxyRecommendation(result.error, candidateRemote, auth, previousReady, this.remote, sequence);
          this.startAuthRefreshTimer();
          this.emitAuthEvent('candidate-refresh-login-required', 'Neue Amazon-Anmeldung empfohlen; bestehende TTS-Verbindung bleibt aktiv.');
        } else {
          this.authState = AUTH_STATE.READY;
          this.startAuthRefreshTimer();
          await this.disposeRemote(candidateRemote);
        }
      } else if (result.loginRequired) {
        this.markWaitingForLogin(result.error, { remote: candidateRemote, auth, sequence });
      } else {
        this.markUnavailable('Alexa-Auth konnte nicht automatisch erneuert werden.', result.error);
        await this.disposeRemote(candidateRemote);
      }
      this.emitAuthEvent('refresh-failed', 'Alexa-Auth konnte nicht automatisch erneuert werden.');
      throw new Error(this.lastError || 'Amazon-Login erforderlich.');
    }

    await this.commitRemoteCandidate(candidateRemote, auth);
    this.lastAuthRefreshAt = new Date().toISOString();
    this.emitAuthEvent('refresh-ok', 'Alexa-Auth wurde erneuert.');
    await this.persistCookie(undefined, undefined, undefined, candidateRemote, auth);
  }

  emitAuthEvent(status, text) {
    if (this.disposed || typeof this.handlers.addEvent !== 'function') return;
    this.handlers.addEvent({
      type: 'tts-auth',
      status,
      text
    });
  }

  async runForTargets(targets, runner, type) {
    const results = await Promise.all(targets.map(async (device) => {
      try {
        const result = await runner(device);
        if (result?.timedOut) {
          throw Object.assign(new Error('Ausführung unbestätigt.'), { code: 'TTS_TIMEOUT' });
        }
        return { device, ok: true };
      } catch (error) {
        return { device, ok: false, unconfirmed: error.code === 'TTS_TIMEOUT', error: summarizeAuthError(error) || 'Alexa-Ausgabe fehlgeschlagen.' };
      }
    }));
    return this.recordDelivery(results, type);
  }

  recordDelivery(results, type) {
    for (const result of results) if (result.ok) this.missingTargets.delete(result.device);
    const failed = results.filter((result) => !result.ok);
    const status = !failed.length ? 'sent' : failed.length < results.length ? 'partial' : failed.some((result) => result.unconfirmed) ? 'unconfirmed' : 'error';
    this.lastDelivery = { at: new Date().toISOString(), type, status, requested: results.length, confirmed: results.length - failed.length, failed: failed.length };
    if (failed.length) throw Object.assign(new Error(`Alexa-Ausgabe ${status === 'partial' ? 'nur teilweise bestätigt' : status === 'unconfirmed' ? 'unbestätigt' : 'fehlgeschlagen'} (${results.length - failed.length}/${results.length} Geräte).`), { code: 'TTS_DELIVERY', delivery: { ...this.lastDelivery, targets: results } });
    return { ...this.lastDelivery, targets: results };
  }

  async tryNativeSequence(type, text, targets, volume) {
    if (!this.hasNativeSequenceSupport() || (!this.remote?.serialNumbers && typeof this.remote?.find !== 'function')) return false;
    try {
      const devices = this.resolveNativeDevices(targets);
      if (!devices.length) return false;
      const sender = this.getNativeSequenceSender(devices);
      if (!sender) return false;

      if (type === 'speakAtVolume') {
        const sequence = await this.buildNativeSpeakAtVolumeNode(text, normalizeVolume(volume, 40), devices);
        await this.sendNativeSequence(sequence, sender);
        return true;
      }

      if (type === 'speak') {
        await this.sendNativeSequence(this.parallelNode(devices.map((device) => this.speakNode(text, device))), sender);
        return true;
      }

      if (type === 'curatedtts') {
        const nodes = devices.map((device) => {
          const node = this.remote.createSequenceNode?.('curatedtts', 'confirmations', device.serialNumber, device.customerId);
          if (!node || node.operationPayload?.deviceSerialNumber !== device.serialNumber) throw new Error('Bestätigungsphrase für dieses Ziel nicht verfügbar.');
          node.operationPayload.locale = this.getLocale();
          return node;
        });
        await this.sendNativeSequence(this.parallelNode(nodes), sender);
        return true;
      }

      return false;
    } catch (error) {
      throw error;
    }
  }

  async tryNativeCommand(type, value, targets) {
    if (type !== 'volume') return false;
    if (!this.hasNativeSequenceSupport() || (!this.remote?.serialNumbers && typeof this.remote?.find !== 'function')) return false;

    try {
      const devices = this.resolveNativeDevices(targets);
      if (!devices.length) return false;
      const sender = this.getNativeSequenceSender(devices);
      if (!sender) return false;

      const volume = normalizeVolume(value, NaN);
      await this.sendNativeSequence(this.parallelNode(devices.map((device) => this.volumeNode(volume, device))), sender);
      return true;
    } catch (error) {
      throw error;
    }
  }

  getNativeSequenceSender(devices = []) {
    if (typeof this.remote?.sendSequenceNodeExt === 'function') {
      return this.remote.sendSequenceNodeExt.bind(this.remote);
    }
    if (typeof this.remote?.sendSequenceNode === 'function') {
      return this.remote.sendSequenceNode.bind(this.remote);
    }
    if (typeof this.remote?.sendSequenceCommand === 'function' && devices[0]?.serialNumber) {
      return (startNode) => new Promise((resolve, reject) => {
        this.remote.sendSequenceCommand(
          devices[0].serialNumber,
          {
            sequence: {
              '@type': 'com.amazon.alexa.behaviors.model.Sequence',
              startNode
            }
          },
          (error, response) => {
            if (error) reject(error);
            else resolve(response);
          }
        );
      });
    }
    return null;
  }

  hasNativeSequenceSupport() {
    return Boolean(
      typeof this.remote?.sendSequenceNodeExt === 'function' ||
      typeof this.remote?.sendSequenceNode === 'function' ||
      typeof this.remote?.sendSequenceCommand === 'function'
    );
  }

  async sendNativeSequence(sequenceNode, sender) {
    if (!sequenceNode) {
      throw new Error('Leere Alexa-Sequenz.');
    }

    const result = await withTimeout(new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error, response) => {
        if (settled) return;
        settled = true;
        if (error) reject(error);
        else resolve(response);
      };

      try {
        const response = sender(sequenceNode, finish);
        if (response && typeof response.then === 'function') {
          response.then((payload) => finish(null, payload)).catch((error) => finish(error));
        }
      } catch (error) {
        finish(error);
      }
    }), this.handlers.commandTimeoutMs || NATIVE_SEQUENCE_TIMEOUT_MS, 'Keine Antwort von der nativen Alexa-Sequenz; Ausführung unbestätigt.');

    if (isPlainObject(result) && typeof result.message === 'string' && result.message) {
      throw new Error(result.message);
    }
  }

  async buildNativeSpeakAtVolumeNode(text, volume, devices) {
    const setVolume = this.parallelNode(devices.map((device) => this.volumeNode(volume, device)));
    const speak = this.parallelNode(devices.map((device) => this.speakNode(text, device)));
    const restore = await this.buildRestoreVolumeNode(devices);
    return this.serialNode([setVolume, speak, restore].filter(Boolean));
  }

  async buildRestoreVolumeNode(devices) {
    const nodes = [];
    await Promise.all(devices.map(async (device) => {
      const previousVolume = await this.readCurrentVolume(device);
      if (!Number.isFinite(previousVolume)) {
        this.handlers.addEvent?.({ type: 'tts-volume', status: 'warning', devices: [device.serialNumber], text: 'Vorherige Lautstärke unbekannt; keine Wiederherstellung für dieses Gerät geplant.' });
        return;
      }
      nodes.push(this.volumeNode(previousVolume, device));
    }));
    return nodes.length ? this.parallelNode(nodes) : null;
  }

  async readCurrentVolume(device) {
    try {
      const remote = this.remote;
      const media = typeof remote?.getMedia === 'function'
        ? await callRemote(remote, 'getMedia', [device.raw || device], MEDIA_VOLUME_TIMEOUT_MS)
        : typeof remote?.getMediaPromise === 'function'
          ? await withTimeout(remote.getMediaPromise(device.raw || device), MEDIA_VOLUME_TIMEOUT_MS, 'Media-Status Timeout')
          : null;
      const value = media?.volume;
      if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return NaN;
      const volume = Number(value);
      return volume >= 0 && volume <= 100 ? Math.round(volume) : NaN;
    } catch (error) {
      if (isAuthError(error)) throw error;
      return NaN;
    }
  }

  resolveNativeDevices(targets) {
    const devices = [];
    const seen = new Set();
    const visiting = new Set();
    const visit = (target) => {
      const device = this.findNativeDevice(target);
      if (!device) throw Object.assign(new Error('Unknown Device or Serial number'), { code: 'UNKNOWN_DEVICE', target });
      const serial = device.serialNumber || target;
      if (seen.has(serial)) return;
      if (visiting.has(serial) || visiting.size >= 32) throw new Error('Ungültige Alexa-Gruppenstruktur.');
      if (Array.isArray(device.clusterMembers) && device.clusterMembers.length) {
        visiting.add(serial);
        for (const member of device.clusterMembers) visit(member);
        visiting.delete(serial);
      } else {
        const native = this.toNativeDevice(device, target);
        if (!native) throw Object.assign(new Error('Alexa-Gerätedaten sind unvollständig.'), { code: 'UNKNOWN_DEVICE' });
        if (seen.has(native.serialNumber)) return;
        seen.add(native.serialNumber);
        devices.push(native);
      }
      seen.add(serial);
    };
    for (const target of targets) visit(target);
    return devices;
  }

  findNativeDevice(target) {
    const value = typeof target === 'string' ? target.trim() : target;
    if (!value) return null;

    if (typeof this.remote?.find === 'function') {
      try {
        const found = this.remote.find(value);
        if (found) return found;
      } catch {
        // Fall through to serialNumbers.
      }
    }

    const serial = String(value);
    const device = this.remote?.serialNumbers?.[serial];
    if (isPlainObject(device)) {
      return { ...device, serialNumber: firstText(device.serialNumber, serial) };
    }
    return null;
  }

  toNativeDevice(device, fallbackSerial) {
    if (!isPlainObject(device)) return null;

    const serialNumber = firstText(device.serialNumber, device.deviceSerialNumber, device.deviceSerial, fallbackSerial);
    const deviceType = firstText(device.deviceType, device.deviceTypeId);
    const customerId = firstText(device.deviceOwnerCustomerId, device.customerId, this.remote?.ownerCustomerId);
    if (!serialNumber || !deviceType || !customerId) return null;

    return {
      raw: device,
      serialNumber,
      deviceType,
      customerId
    };
  }

  speakNode(text, device) {
    return {
      '@type': 'com.amazon.alexa.behaviors.model.OpaquePayloadOperationNode',
      type: 'Alexa.Speak',
      operationPayload: {
        deviceType: device.deviceType,
        deviceSerialNumber: device.serialNumber,
        locale: this.getLocale(),
        customerId: device.customerId,
        textToSpeak: text
      }
    };
  }

  volumeNode(volume, device) {
    return {
      '@type': 'com.amazon.alexa.behaviors.model.OpaquePayloadOperationNode',
      type: 'Alexa.DeviceControls.Volume',
      operationPayload: {
        deviceType: device.deviceType,
        deviceSerialNumber: device.serialNumber,
        locale: this.getLocale(),
        customerId: device.customerId,
        value: normalizeVolume(volume, 40)
      }
    };
  }

  serialNode(nodes) {
    return this.containerNode('SerialNode', nodes);
  }

  parallelNode(nodes) {
    if (nodes.length === 1) return nodes[0];
    return this.containerNode('ParallelNode', nodes);
  }

  containerNode(type, nodes) {
    return {
      '@type': `com.amazon.alexa.behaviors.model.${type}`,
      nodesToExecute: nodes,
      name: null
    };
  }

  getLocale() {
    return this.config.acceptLanguage || defaultAcceptLanguage(this.config.amazonPage || this.auth?.amazonPage);
  }

  exec(device, type, value, volume) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error, result = {}) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve(result);
      };
      const timer = setTimeout(() => finish(Object.assign(new Error('Alexa-Rückmeldung ausgeblieben; Ausführung unbestätigt.'), { code: 'TTS_TIMEOUT' })), this.handlers.commandTimeoutMs || COMMAND_TIMEOUT_MS);
      const callback = (error) => finish(error);

      try {
        if (type === 'speakAtVolume') {
          finish(new Error('Lautstärke-Sequenz benötigt vollständige Alexa-Gerätedaten. Bitte Geräte aktualisieren.'));
          return;
        }

        this.remote.sendSequenceCommand(device, type, value, callback);
      } catch (error) {
        finish(error);
      }
    });
  }

  assertReady() {
    if (this.disposed) throw new Error('TTS wurde beendet.');
    if (!this.config.enabled) {
      throw new Error('TTS ist in config.json deaktiviert.');
    }
    if (!this.ready) {
      throw new Error(this.lastError || 'TTS ist noch nicht initialisiert.');
    }
  }

  normalizeDevices(devices) {
    if (Array.isArray(devices)) {
      return configuredDeviceList(devices);
    }
    const device = String(devices || '').trim();
    return isConfiguredDevice(device) ? [device] : [];
  }

  assertDevices(devices) {
    if (!devices.length) {
      throw new Error('Keine Alexa-Geräte für TTS konfiguriert.');
    }
  }
}

function loadAlexaRemote2() {
  const requires = [
    appRequire,
    createRequire(join(getDependencyInstallDir(), 'package.json'))
  ];

  let lastError;
  for (const requireFn of requires) {
    try {
      const module = requireFn('alexa-remote2');
      if (requireFn('alexa-remote2/package.json').version !== TESTED_ALEXA_REMOTE_VERSION) continue;
      return module.default || module;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

function loadAlexaCookie2() {
  const requires = [
    appRequire,
    createRequire(join(getDependencyInstallDir(), 'package.json'))
  ];

  for (const requireFn of requires) {
    try {
      if (requireFn('alexa-remote2/package.json').version !== TESTED_ALEXA_REMOTE_VERSION) continue;
      const remoteRequire = createRequire(requireFn.resolve('alexa-remote2'));
      const module = remoteRequire('alexa-cookie2');
      return module.default || module;
    } catch {
      // Optional dependency path; fall through to the next resolver.
    }
  }
  return null;
}

function normalizeVolume(value, fallback) {
  const volume = Number(value);
  if (!Number.isFinite(volume)) {
    if (Number.isFinite(fallback)) return fallback;
    throw new Error(`Ungültige Alexa-Lautstärke: ${value}`);
  }
  return Math.min(100, Math.max(0, Math.round(volume)));
}

function numberInRange(value, fallback, min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function serialNumberMapToDevices(value) {
  if (!isPlainObject(value)) return [];
  return Object.entries(value).map(([serialNumber, device]) => ({
    ...(isPlainObject(device) ? device : {}),
    serialNumber
  }));
}

function normalizeDeviceList(value) {
  const rawDevices = extractDeviceCandidates(value);
  const devices = new Map();
  rawDevices.forEach((device) => {
    if (!isPlainObject(device)) return;
    const serial = firstText(
      device.serialNumber,
      device.deviceSerialNumber,
      device.deviceSerial,
      device.serial,
      device.id
    );
    if (!serial) return;

    devices.set(serial, {
      serial,
      name: firstText(
        device.accountName,
        device.deviceAccountName,
        device.name,
        device.friendlyName,
        device.deviceName,
        serial
      ),
      type: firstText(device.deviceTypeFriendlyName, device.deviceFamily, device.deviceType, device.productName),
      family: firstText(device.deviceFamily),
      isGroup: (Array.isArray(device.clusterMembers) && device.clusterMembers.length > 0)
        || /^(?:WHA|GROUP)$/i.test(firstText(device.deviceFamily, device.deviceType)),
      online: device.online !== false && device.available !== false && device.isConnected !== false
    });
  });

  return Array.from(devices.values()).sort((left, right) => (
    left.name.localeCompare(right.name, 'de', { sensitivity: 'base' })
  ));
}

function extractDeviceCandidates(value) {
  const candidates = [];
  const seen = new Set();

  const visit = (item, mapKey = '') => {
    if (Array.isArray(item)) {
      item.forEach((entry) => visit(entry));
      return;
    }
    if (!isPlainObject(item)) return;
    if (seen.has(item)) return;
    seen.add(item);

    const nestedKeys = ['devices', 'deviceList', 'deviceStates', 'alexaDevices'];
    let usedNestedList = false;
    for (const key of nestedKeys) {
      if (Array.isArray(item[key])) {
        usedNestedList = true;
        visit(item[key]);
      }
    }

    if (looksLikeAlexaDevice(item)) {
      candidates.push(withFallbackSerial(item, mapKey));
      return;
    }

    if (usedNestedList) return;

    for (const [key, entry] of Object.entries(item)) {
      if (isPlainObject(entry) || Array.isArray(entry)) {
        visit(entry, key);
      }
    }
  };

  visit(value);
  return candidates;
}

function looksLikeAlexaDevice(value) {
  return Boolean(
    isPlainObject(value) &&
    firstText(
      value.serialNumber,
      value.deviceSerialNumber,
      value.deviceSerial,
      value.accountName,
      value.deviceAccountName,
      value.deviceType,
      value.deviceFamily
    )
  );
}

function withFallbackSerial(device, fallbackSerial) {
  if (!fallbackSerial || firstText(device.serialNumber, device.deviceSerialNumber, device.deviceSerial, device.serial, device.id)) {
    return device;
  }
  return { ...device, serialNumber: fallbackSerial };
}

function firstText(...values) {
  for (const value of values) {
    const text = String(value || '').trim();
    if (text) return text;
  }
  return '';
}

function firstNonEmptyString(...values) {
  return values.find((value) => typeof value === 'string' && value.trim().length > 0);
}

function normalizeRefreshedCookieData(previousData = {}, refreshedData = {}) {
  const refreshed = Object.fromEntries(Object.entries(isPlainObject(refreshedData) ? refreshedData : {}).filter(([, value]) => value !== undefined && value !== null && value !== ''));
  const data = {
    ...(isPlainObject(previousData) ? previousData : {}),
    ...refreshed
  };
  const localCookie = firstNonEmptyString(
    refreshed.localCookie,
    refreshed.cookie,
    data.localCookie,
    data.cookie,
    data.loginCookie
  );
  if (localCookie) {
    data.localCookie = localCookie;
  }
  const loginCookie = firstNonEmptyString(refreshed.loginCookie, data.loginCookie);
  if (loginCookie) {
    data.loginCookie = loginCookie;
  }
  const csrf = firstNonEmptyString(refreshed.csrf, data.csrf);
  if (csrf) {
    data.csrf = csrf;
  }
  const macDmsValue = firstNonEmptyObject(refreshed.macDms, data.macDms);
  if (macDmsValue) {
    data.macDms = macDmsValue;
  }
  data.dataVersion = data.dataVersion || 2;
  if (refreshed.tokenDate || previousData.tokenDate) data.tokenDate = refreshed.tokenDate || previousData.tokenDate;
  return data;
}

function callAlexaCookieRefresh(alexaCookie, options) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve(value);
    };

    try {
      const result = alexaCookie.refreshAlexaCookie(options, finish);
      if (result && typeof result.then === 'function') {
        result.then((value) => finish(null, value)).catch((error) => finish(error));
      } else if (result !== undefined) {
        finish(null, result);
      }
    } catch (error) {
      finish(error);
    }
  });
}

function getSetCookieHeaders(headers) {
  if (!headers) return [];
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie().filter(Boolean);
  }
  if (typeof headers.raw === 'function') {
    const raw = headers.raw();
    if (Array.isArray(raw?.['set-cookie'])) {
      return raw['set-cookie'].filter(Boolean);
    }
  }
  if (typeof headers.get === 'function') {
    const value = headers.get('set-cookie');
    if (value) return splitSetCookieHeader(value);
  }
  return [];
}

function splitSetCookieHeader(value) {
  return String(value || '')
    .split(/,(?=\s*[^;,=]+=)/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function mergeCookieHeader(currentCookie, setCookies = []) {
  const cookies = new Map();
  const addPair = (entry) => {
    const pair = String(entry || '').split(';')[0].trim();
    const index = pair.indexOf('=');
    if (index <= 0) return;
    cookies.set(pair.slice(0, index), pair);
  };

  String(currentCookie || '').split(';').forEach(addPair);
  setCookies.forEach(addPair);
  return Array.from(cookies.values()).join('; ');
}

function extractCookieValue(cookieHeader, name) {
  const target = String(name || '').trim();
  if (!target) return '';
  for (const entry of String(cookieHeader || '').split(';')) {
    const pair = entry.trim();
    const index = pair.indexOf('=');
    if (index <= 0) continue;
    if (pair.slice(0, index) === target) {
      return pair.slice(index + 1);
    }
  }
  return '';
}

export function parseAlexaCookieFile(content) {
  const raw = String(content || '').trim();
  if (!raw) {
    throw new Error('Cookie-Datei ist leer.');
  }

  if (!raw.startsWith('{')) {
    if (/^[<[]/.test(raw) || /[\r\n]/.test(raw)) throw new Error('Cookie-Datei enthält keine gültigen Cookie-Daten.');
    return {
      cookie: raw,
      isJson: false,
      originalData: null,
      cookieData: null
    };
  }

  let parsed;
  try { parsed = JSON.parse(raw); }
  catch { throw new Error('Cookie-Datei enthält ungültiges JSON.'); }
  const cookie = parsed.localCookie || parsed.cookie || parsed.loginCookie;
  if (typeof cookie !== 'string' || !cookie.trim() || /[\r\n]/.test(cookie) || cookie.trim().startsWith('<')) {
    throw new Error('Cookie-Datei ist JSON, enthaelt aber keinen localCookie oder loginCookie.');
  }

  const cookieData = {
    ...parsed,
    localCookie: parsed.localCookie || cookie
  };

  return {
    cookie,
    isJson: true,
    originalData: parsed,
    cookieData,
    remoteCookie: cookieData,
    csrf: typeof parsed.csrf === 'string' ? parsed.csrf : undefined,
    amazonPage: typeof parsed.amazonPage === 'string' ? parsed.amazonPage : undefined,
    deviceAppName: typeof parsed.deviceAppName === 'string' ? parsed.deviceAppName : undefined,
    macDms: isPlainObject(parsed.macDms) ? parsed.macDms : undefined,
    formerRegistrationData: buildFormerRegistrationData(parsed)
  };
}

function buildFormerRegistrationData(parsed) {
  if (!isPlainObject(parsed)) return undefined;
  return structuredClone(parsed);
}

function defaultAcceptLanguage(amazonPage) {
  const page = String(amazonPage || '').toLowerCase();
  if (page.endsWith('.de')) return 'de-DE';
  if (page.endsWith('.fr')) return 'fr-FR';
  if (page.endsWith('.it')) return 'it-IT';
  if (page.endsWith('.es')) return 'es-ES';
  if (page.endsWith('.co.uk')) return 'en-GB';
  return 'en-US';
}

function isProxyLoginPrompt(error) {
  return /please open https?:\/\//i.test(error?.message || String(error || ''));
}

function extractLoginUrl(error) {
  const text = String(error?.message || error || '');
  const match = text.match(/https?:\/\/[^\s"'<>]+/i);
  return match ? match[0].replace(/[).,;]+$/, '') : null;
}

function startupResultNeedsLogin(result) {
  return Boolean(
    result?.waitProxy ||
    result?.loginRequired ||
    isAuthError(result?.error)
  );
}

function isAuthError(error) {
  const rawCode = error?.statusCode ?? error?.status;
  const code = Number(rawCode);
  const message = String(error?.message || error || '').toLowerCase();
  return (
    code === 401 ||
    code === 403 ||
    /\b401\b/.test(message) ||
    /\b403\b/.test(message) ||
    message.includes('unauthorized') ||
    message.includes('forbidden') ||
    message.includes('authentication failed') ||
    message.includes('not authenticated') ||
    message.includes('login required') ||
    isProxyLoginPrompt(error)
  );
}

function summarizeAuthError(error) {
  if (!error) return null;
  const code = error?.statusCode || error?.status || error?.code || '';
  const message = redactDiagnosticText(String(error?.message || error || '').replace(/https?:\/\/\S+/g, '[login-url]'));
  return [code, message].filter(Boolean).join(' ');
}

function hasReusableAuthData(auth) {
  if (!auth) return false;
  const data = isPlainObject(auth.originalData) ? auth.originalData : {};
  return Boolean(firstNonEmptyString(
    auth.cookie,
    data.localCookie,
    data.loginCookie,
    data.cookie,
    data.refreshToken
  ));
}

function tokenAgeMsFromDate(value) {
  if (!value) return NaN;
  const date = typeof value === 'number' ? new Date(value) : new Date(String(value));
  const time = date.getTime();
  return Number.isFinite(time) ? Date.now() - time : NaN;
}

function cookieDataTimeMs(value) {
  if (!value) return NaN;
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  const parsed = Number(value);
  if (Number.isFinite(parsed)) return parsed;
  const date = new Date(String(value));
  const time = date.getTime();
  return Number.isFinite(time) ? time : NaN;
}

function cookieDataFingerprint(value) {
  if (!isPlainObject(value)) return null;
  const data = {};
  for (const key of ['localCookie', 'cookie', 'loginCookie', 'csrf', 'refreshToken', 'deviceSerial', 'deviceId', 'tokenDate']) {
    if (value[key] !== undefined) {
      data[key] = value[key];
    }
  }
  return Object.keys(data).length ? stableStringify(data) : null;
}

function isSameJsonData(left, right) {
  return stableStringify(left || {}) === stableStringify(right || {});
}

function firstNonEmptyObject(...values) {
  return values.find((value) => isPlainObject(value) && Object.keys(value).length > 0);
}

function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  if (isPlainObject(value)) {
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function callMaybeCallback(target, method, ...args) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve(value);
    };

    try {
      const result = target[method](...args, finish);
      if (result && typeof result.then === 'function') {
        result.then((value) => finish(null, value)).catch((error) => finish(error));
      } else if (result !== undefined) {
        finish(null, result);
      }
    } catch (error) {
      finish(error);
    }
  });
}

function withTimeout(promise, timeoutMs, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error(message), { code: 'TTS_TIMEOUT' })), timeoutMs);
    Promise.resolve(promise)
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch((error) => {
        clearTimeout(timer);
        reject(error);
      });
  });
}

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null));
}

export function isUnknownDeviceError(error) {
  return error?.code === 'UNKNOWN_DEVICE' || /unknown device|unknown.*serial number/i.test(String(error?.message || error || ''));
}

function firstLanAddress() {
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses || []) {
      if (address.family === 'IPv4' && !address.internal) {
        return address.address;
      }
    }
  }
  return '';
}

function getDependencyInstallDir() {
  if (process.env.DEPENDENCY_INSTALL_DIR) {
    return process.env.DEPENDENCY_INSTALL_DIR;
  }
  if (process.env.CONFIG_PATH) {
    return resolve(dirname(process.env.CONFIG_PATH));
  }
  return process.cwd();
}

export { firstNonEmpty as firstDeviceList };
function firstNonEmpty(...lists) {
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    const devices = configuredDeviceList(list);
    if (devices.length) return devices;
  }
  return [];
}

function isConfiguredDevice(device) {
  const value = String(device || '').trim();
  return Boolean(value && !value.includes('replace-with'));
}

function configuredDeviceList(value) {
  return Array.isArray(value) ? [...new Set(value.map((device) => String(device ?? '').trim()).filter(isConfiguredDevice))] : [];
}
