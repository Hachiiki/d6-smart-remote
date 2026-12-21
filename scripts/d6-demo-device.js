#!/usr/bin/env node
/**
 * Mock D6 device for developing and demoing without hardware.
 *
 * Implements the same wire protocol (version 1) as the Android app: it
 * connects to the relay as a device, requests pairing, prints the 6-digit
 * code, and answers browser commands (volume, navigation, apps, launch,
 * power) with realistic success/failure results.
 *
 * Usage:
 *   1. Start the relay:  npm run dev   (repo root)
 *   2. In a second terminal:
 *        npm install            # once, at the repo root
 *        node scripts/d6-demo-device.js
 *   3. Open the printed pairing code (also saved to /tmp/d6-code.txt) in the
 *      dashboard at http://localhost:3000 and pair.
 *
 * Point it at a hosted relay with:
 *   RELAY_URL=wss://your-relay.example.com/ws/device node scripts/d6-demo-device.js
 */
const fs = require('node:fs');
const { WebSocket } = require('ws');

const url = process.env.RELAY_URL || 'ws://127.0.0.1:3000/ws/device';
const deviceId = 'demo-device-0001';
let volume = { level: 9, max: 15, percent: 60, muted: false };
let token = null;

function envelope(type, payload, id) {
  const message = { v: 1, type };
  if (id) message.id = id;
  if (payload !== undefined) message.payload = payload;
  return JSON.stringify(message);
}

function send(type, payload, id) {
  if (ws.readyState === WebSocket.OPEN) ws.send(envelope(type, payload, id));
}

function result(id, success, message, code, data) {
  const payload = { success, message };
  if (code) payload.code = code;
  if (data) payload.data = data;
  send('COMMAND_RESULT', payload, id);
}

function stateData() {
  const now = Date.now();
  return {
    volume,
    device: {
      model: 'D6',
      manufacturer: null,
      androidVersion: '12',
      sdkInt: 31,
      appVersion: '1.0.0',
      protocolVersion: 1,
      deviceId,
      connectionState: 'connected',
      lastCommunicationAt: now,
    },
    connection: { state: 'connected', lastCommunicationAt: now },
    timestamp: now,
  };
}

function setVolume(percent) {
  volume = {
    level: Math.round((percent / 100) * 15),
    max: 15,
    percent,
    muted: false,
  };
}

function handleCommand(envelope) {
  const id = envelope.id;
  const action = envelope.payload && envelope.payload.action;
  const payload = (envelope.payload && envelope.payload.payload) || {};
  switch (action) {
    case 'GET_STATE':
      result(id, true, 'State', null, stateData());
      break;
    case 'GET_VOLUME':
      result(id, true, 'Volume', null, { volume });
      break;
    case 'VOLUME_UP':
      setVolume(Math.min(100, volume.percent + 7));
      result(id, true, 'Volume increased', null, { volume });
      break;
    case 'VOLUME_DOWN':
      setVolume(Math.max(0, volume.percent - 7));
      result(id, true, 'Volume decreased', null, { volume });
      break;
    case 'SET_VOLUME':
      setVolume(payload.percent);
      result(id, true, 'Volume set', null, { volume });
      break;
    case 'MUTE':
      volume = { ...volume, muted: true };
      result(id, true, 'Muted', null, { volume });
      break;
    case 'UNMUTE':
      volume = { ...volume, muted: false };
      result(id, true, 'Unmuted', null, { volume });
      break;
    case 'GET_APPS':
      result(id, true, '4 apps', null, {
        apps: [
          { packageName: 'com.netflix.mediaclient', label: 'Netflix' },
          { packageName: 'com.google.android.youtube.tv', label: 'YouTube' },
          { packageName: 'com.android.vending', label: 'Google Play Store' },
          { packageName: 'com.spotify.tv.android', label: 'Spotify' },
        ],
      });
      break;
    case 'LAUNCH_APP':
      result(id, true, `Launch requested for ${payload.packageName || 'app'}`);
      break;
    case 'NAV_UP':
    case 'NAV_DOWN':
    case 'NAV_LEFT':
    case 'NAV_RIGHT':
    case 'NAV_OK':
    case 'NAV_BACK':
    case 'NAV_HOME':
      result(id, true, `Navigation ${action}`);
      break;
    case 'WAKE':
      result(id, true, 'Wake signal sent');
      break;
    case 'SLEEP':
      result(id, false, 'Sleep requires system-only permission', 'SLEEP_REQUIRES_SYSTEM');
      break;
    case 'POWER_OFF':
      result(id, false, 'Power off requires system-level access', 'POWER_OFF_REQUIRES_SYSTEM');
      break;
    default:
      result(id, false, `Unknown action ${action}`, 'UNKNOWN_ACTION');
  }
}

const ws = new WebSocket(url);
ws.on('open', () => {
  console.log('DEVICE_OPEN');
  send('PAIR_REQUEST', {
    deviceId,
    deviceName: 'D6',
    appVersion: '1.0.0',
    protocolVersion: 1,
  });
});
ws.on('message', (data) => {
  const message = JSON.parse(data.toString());
  if (message.type === 'PAIR_PENDING') {
    fs.writeFileSync('/tmp/d6-code.txt', message.payload.code);
    console.log('PAIRING_CODE', message.payload.code);
  } else if (message.type === 'PAIRED') {
    token = message.payload.deviceToken;
    fs.writeFileSync('/tmp/d6-device-token.txt', token);
    console.log('PAIRED');
  } else if (message.type === 'WELCOME') {
    console.log('WELCOME');
  } else if (message.type === 'COMMAND') {
    handleCommand(message);
  } else if (message.type === 'HEARTBEAT_ACK') {
    // Keep the connection alive.
  } else if (message.type === 'ERROR') {
    console.log('RELAY_ERROR', message.payload.code, message.payload.message);
  }
});
ws.on('close', (code, reason) => console.log('DEVICE_CLOSE', code, reason.toString()));
ws.on('error', (error) => console.log('DEVICE_ERROR', error.message));

setInterval(() => send('HEARTBEAT', { ts: Date.now() }), 20000);
