#!/usr/bin/env node
/**
 * Mock D6 device for developing and demoing without hardware.
 *
 * Implements the same wire protocol (version 1) as the Android app: it
 * connects to the relay as a device, requests pairing, prints the 6-digit
 * code, and answers browser commands (volume, navigation, apps, launch,
 * power, TV notifications) with realistic success/failure results. It also
 * simulates the v1.1 activity reporting: screen on/off state, a rotating
 * foreground app, and ticking on/rest usage counters.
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
 *
 * Once paired, type "c" + Enter to request an additional 6-digit code —
 * the same flow as pressing "New code" on a paired TV — so you can pair a
 * second (and third) browser and try the multi-remote support.
 */
const fs = require('node:fs');
const { WebSocket } = require('ws');

const url = process.env.RELAY_URL || 'ws://127.0.0.1:3000/ws/device';
const deviceId = 'demo-device-0001';
let volume = { level: 9, max: 15, percent: 60, muted: false };
let token = null;
let paired = false;

// --- Simulated activity (what the v1.1 Android app reports) ---
let screenOn = true;
let screenSessionStart = Date.now();
const bootedAt = Date.now();
let onMsAtBoot = 2 * 3600 * 1000 + 14 * 60 * 1000; // pretend it was on earlier today
let restMsAtBoot = 40 * 60 * 1000;
let currentAppIndex = 0;
// --- Simulated message history (what the v1.4 Android app stores on-disk) ---
let messageHistory = [];
let historySeq = 0;
const installedApps = [
  { packageName: 'com.netflix.mediaclient', label: 'Netflix' },
  { packageName: 'com.google.android.youtube.tv', label: 'YouTube' },
  { packageName: 'com.android.vending', label: 'Google Play Store' },
  { packageName: 'com.spotify.tv.android', label: 'Spotify' },
];

function localMidnight() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

function activity() {
  const elapsed = Math.max(0, Date.now() - screenSessionStart);
  return {
    screenOn,
    foreground: screenOn
      ? installedApps[currentAppIndex]
      : null,
    usage: {
      dayStart: localMidnight(),
      onMs: onMsAtBoot + (screenOn ? elapsed : 0),
      restMs: restMsAtBoot + (screenOn ? 0 : elapsed),
      sessionStartedAt: screenSessionStart,
    },
  };
}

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
      appVersion: '1.1.0',
      protocolVersion: 1,
      deviceId,
      connectionState: 'connected',
      lastCommunicationAt: now,
      // Typical D6: no "Display over other apps" screen exists, so the
      // banner works through the accessibility service instead.
      canDrawOverlays: false,
      accessibilityOverlayAvailable: true,
    },
    connection: { state: 'connected', lastCommunicationAt: now },
    activity: activity(),
    timestamp: now,
  };
}

function pushState() {
  const payload = stateData();
  delete payload.device;
  send('STATE', payload);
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
      result(id, true, `${installedApps.length} apps`, null, { apps: installedApps });
      break;
    case 'LAUNCH_APP':
      result(id, true, `Launch requested for ${payload.packageName || 'app'}`);
      if (payload.packageName) {
        const index = installedApps.findIndex(
          (app) => app.packageName === payload.packageName,
        );
        if (index >= 0) currentAppIndex = index;
        pushState();
      }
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
    case 'SHOW_NOTIFICATION':
      console.log(`TV_NOTIFICATION ${payload.title || ''} :: ${payload.message || ''}`);
      // Simulated on-device recording; the real app dedupes by command id.
      messageHistory.unshift({
        id: `demo-${++historySeq}`,
        title: payload.title || '',
        message: payload.message || '',
        sender: 'Web remote',
        receivedAt: Date.now(),
        delivered: true,
        deliveryMethod: 'accessibility_overlay',
      });
      messageHistory = messageHistory.slice(0, 200);
      result(id, true, 'Message shown on the TV');
      break;
    case 'GET_MESSAGE_HISTORY':
      result(id, true, `${messageHistory.length} messages in history`, null, {
        entries: messageHistory,
      });
      break;
    case 'CLEAR_MESSAGE_HISTORY':
      messageHistory = [];
      result(id, true, 'Message history cleared');
      break;
    case 'OPEN_POWER_MENU':
      console.log('TV_POWER_MENU opened (simulated)');
      result(id, true, 'Power menu opened on the D6 — choose an option on the TV screen');
      break;
    case 'WAKE':
      if (!screenOn) {
        screenOn = true;
        screenSessionStart = Date.now();
        pushState();
      }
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
    appVersion: '1.1.0',
    protocolVersion: 1,
  });
});
ws.on('message', (data) => {
  const message = JSON.parse(data.toString());
  if (message.type === 'PAIR_PENDING') {
    fs.writeFileSync('/tmp/d6-code.txt', message.payload.code);
    // While paired, PAIR_PENDING means "additional code for another browser".
    console.log(paired ? 'ADD_REMOTE_CODE' : 'PAIRING_CODE', message.payload.code);
  } else if (message.type === 'PAIRED') {
    token = message.payload.deviceToken;
    fs.writeFileSync('/tmp/d6-device-token.txt', token);
    console.log(paired ? 'ADDITIONAL_BROWSER_PAIRED' : 'PAIRED');
    paired = true;
  } else if (message.type === 'WELCOME') {
    paired = true;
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

// Type "code" (or just "c") + Enter to offer an additional pairing code —
// the multi-remote flow a paired D6 uses when you press "New code" on the
// TV. Works from a TTY and from a pipe (tail -f cmds | node …).
if (process.stdin.isTTY || (process.stdin.readable && !process.stdin.readableEnded)) {
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    const line = chunk.trim().toLowerCase();
    if (line === 'c' || line === 'code') {
      if (ws.readyState !== WebSocket.OPEN) {
        console.log('NOT_CONNECTED');
        return;
      }
      send('PAIR_REQUEST', {
        deviceId,
        deviceName: 'D6',
        appVersion: '1.1.0',
        protocolVersion: 1,
      });
      console.log('REQUESTED_PAIRING_CODE');
    }
  });
  if (process.stdin.isTTY) {
    console.log('TIP type "c" + Enter to issue an additional pairing code (add-remote flow)');
  }
}

setInterval(() => send('HEARTBEAT', { ts: Date.now() }), 20000);

// Simulated activity: rotate the foreground app, push live state, and doze
// off after a while so the Power/Usage cards can be seen in both states.
setInterval(() => {
  if (ws.readyState !== WebSocket.OPEN || !paired) return;
  currentAppIndex = (currentAppIndex + 1) % installedApps.length;
  pushState();
}, 45000);

setInterval(() => {
  if (ws.readyState !== WebSocket.OPEN || !paired) return;
  pushState();
}, 10000);

// After 20 minutes "on", the mock TV takes a 3-minute nap, then wakes again.
setTimeout(() => {
  if (screenOn) {
    screenOn = false;
    screenSessionStart = Date.now();
    pushState();
    console.log('MOCK_SCREEN_OFF');
    setTimeout(() => {
      screenOn = true;
      screenSessionStart = Date.now();
      pushState();
      console.log('MOCK_SCREEN_ON');
    }, 3 * 60 * 1000);
  }
}, 20 * 60 * 1000);
