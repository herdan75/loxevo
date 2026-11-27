import { AlexaBridgeService } from '../src/alexa-bridge.js';
import { TtsService } from '../src/tts.js';

// Requests use the real server/router, never multicast or real Alexa devices.
AlexaBridgeService.prototype.start = async function () { this.ready = true; };
if (process.env.TEST_DELAY_TTS === 'true') {
  TtsService.prototype.init = async function () {
    console.log('TEST_INIT_PENDING');
    await new Promise((resolve) => setTimeout(resolve, 3000));
    console.log('TEST_INIT_COMPLETE');
  };
}
if (process.env.TEST_SPEECH === 'true') {
  TtsService.prototype.init = async function () {
    this.ready = true; this.inventoryReady = true;
    this.remote = {
      ownerCustomerId: 'fixture',
      serialNumbers: { kitchen: { deviceType: 'echo' }, office: { deviceType: 'echo' }, home: { clusterMembers: ['kitchen', 'office'] } },
      sendSequenceCommand() { throw new Error('Unexpected real speech path in HTTP fixture'); }
    };
  };
  const release = new Promise((resolve) => process.once('message', resolve));
  TtsService.prototype.speak = async function (text, devices) {
    console.log('TEST_SPEAK', JSON.stringify([text, devices]));
    await release;
  };
  TtsService.prototype.speakConfirmationPhrase = async function (devices) {
    console.log('TEST_PHRASE', JSON.stringify(devices));
    await release;
  };
}
await import('../src/index.js');
