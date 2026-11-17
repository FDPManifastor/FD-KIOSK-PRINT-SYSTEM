#!/usr/bin/env node
// Nagebootste Canon-printer voor tests zonder echte printer.
// Antwoordt op SNMP GET voor de Canon-tellers. Tik in het venster:
//   z = 1 zwart-wit A4, Z = 1 zwart-wit A3, k = 1 kleur A4, K = 1 kleur A3, q = stoppen
// Gebruik: node fake-printer.js [poort]   (standaard 1161)
// In printer-agent.json: "host": "127.0.0.1", "port": 1161
'use strict';

const dgram = require('dgram');
const { parseResponse } = require('./printer-agent');

const BASE = '1.3.6.1.4.1.1602.1.11.1.3.1.4.';
const counters = { 112: 2000, 113: 50000, 122: 1500, 123: 30000 };
function values() {
  return {
    [BASE + '101']: counters[112] + counters[113] + counters[122] + counters[123],
    [BASE + '108']: counters[112] + counters[113],
    [BASE + '112']: counters[112],
    [BASE + '113']: counters[113],
    [BASE + '122']: counters[122],
    [BASE + '123']: counters[123]
  };
}

function tlv(tag, value) {
  const len = value.length < 0x80 ? Buffer.from([value.length]) : Buffer.from([0x82, value.length >> 8, value.length & 0xff]);
  return Buffer.concat([Buffer.from([tag]), len, value]);
}
function encUInt(tag, n) {
  const bytes = [];
  do { bytes.unshift(n & 0xff); n = Math.floor(n / 256); } while (n > 0);
  if (bytes[0] & 0x80) bytes.unshift(0);
  return tlv(tag, Buffer.from(bytes));
}
function encOid(oid) {
  const parts = oid.split('.').map(Number);
  const bytes = [parts[0] * 40 + parts[1]];
  for (const part of parts.slice(2)) {
    const chunk = []; let n = part;
    do { chunk.unshift(n & 0x7f); n = Math.floor(n / 128); } while (n > 0);
    for (let i = 0; i < chunk.length - 1; i++) chunk[i] |= 0x80;
    bytes.push(...chunk);
  }
  return tlv(0x06, Buffer.from(bytes));
}

const port = Number(process.argv[2]) || 1161;
const socket = dgram.createSocket('udp4');
socket.on('message', (msg, rinfo) => {
  // Hergebruik de parser: de vraag heeft dezelfde opbouw als een antwoord.
  const req = parseResponse(msg);
  const current = values();
  const varbinds = Object.keys(req.values).map((oid) => tlv(0x30, Buffer.concat([
    encOid(oid), current[oid] != null ? encUInt(0x41, current[oid]) : Buffer.from([0x81, 0x00])
  ])));
  const pdu = tlv(0xa2, Buffer.concat([encUInt(0x02, req.requestId), encUInt(0x02, 0), encUInt(0x02, 0), tlv(0x30, Buffer.concat(varbinds))]));
  socket.send(tlv(0x30, Buffer.concat([encUInt(0x02, 1), tlv(0x04, Buffer.from('public')), pdu])), rinfo.port, rinfo.address);
});
socket.bind(port, () => {
  console.log('Nep-printer luistert op UDP ' + port + '. z/Z/k/K = printje maken, q = stoppen.');
});

// Printjes via toetsen (interactief) of via een bestand (voor automatische tests).
const keys = { z: 113, Z: 112, k: 123, K: 122 };
if (process.stdin.isTTY) {
  process.stdin.setRawMode(true);
  process.stdin.on('data', (data) => {
    const ch = data.toString();
    if (ch === 'q' || ch === '\u0003') process.exit(0);
    if (keys[ch]) { counters[keys[ch]] += 1; console.log('Teller', keys[ch], '=', counters[keys[ch]]); }
  });
} else {
  process.stdin.on('data', (data) => {
    for (const ch of data.toString()) if (keys[ch]) counters[keys[ch]] += 1;
  });
}
