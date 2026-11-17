#!/usr/bin/env node
// FD Printing Center - printerkoppeling
//
// Draait op een computer in de winkel (bijv. de kioskcomputer). Leest elke paar
// seconden via SNMP de paginatellers van de printer van elk station uit en
// stuurt ze naar de kiosk-server. De server rekent per klant uit hoeveel
// printjes er sinds de start zijn gemaakt.
//
// Gebruik:
//   node printer-agent.js                 starten (leest printer-agent.json)
//   node printer-agent.js --test          printers één keer uitlezen en tonen, niets versturen
//   node printer-agent.js --config pad    ander instellingenbestand
//
// Geen extra pakketten nodig (Node.js 18 of nieuwer).
'use strict';

const dgram = require('dgram');
const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// Tellers per printermerk
//
// Canon imageRUNNER ADVANCE (o.a. C3730i): tellertabel onder
// 1.3.6.1.4.1.1602.1.11.1.3.1.4.<tellernummer>. Large = A3, Small = A4.
//   112 Totaal (zwart/Large)   113 Totaal (zwart/Small)
//   122 Totaal (kleur/Large)   123 Totaal (kleur/Small)
//   101 Totaal 1               108 Totaal (zwart 1)
// Een dubbelzijdig vel telt als 2 pagina's (zoals op de prijslijst: per pagina).
// ---------------------------------------------------------------------------
const CANON_BASE = '1.3.6.1.4.1.1602.1.11.1.3.1.4.';
const STANDARD_TOTAL = '1.3.6.1.2.1.43.10.2.1.4.1.1'; // Printer-MIB: totaal aantal pagina's

const MODELS = {
  canon: {
    oids: {
      t101: CANON_BASE + '101',
      t108: CANON_BASE + '108',
      t112: CANON_BASE + '112',
      t113: CANON_BASE + '113',
      t122: CANON_BASE + '122',
      t123: CANON_BASE + '123'
    },
    counters(v) {
      const bwA3 = v.t112;
      const colorA3 = v.t122;
      // Als een "Small"-teller niet wordt doorgegeven: afleiden uit de totalen.
      const bwA4 = v.t113 != null ? v.t113 : (v.t108 != null && bwA3 != null ? v.t108 - bwA3 : null);
      const colorA4 = v.t123 != null ? v.t123
        : (v.t101 != null && v.t108 != null && colorA3 != null ? v.t101 - v.t108 - colorA3 : null);
      return { bwA4, bwA3, colorA4, colorA3 };
    }
  },
  // Andere printers: alleen het totaal, alles telt als zwart-wit A4.
  standard: {
    oids: { total: STANDARD_TOTAL },
    counters(v) {
      return { bwA4: v.total, bwA3: 0, colorA4: 0, colorA3: 0 };
    }
  }
};

// ---------------------------------------------------------------------------
// Minimale SNMP v1/v2c GET (BER-codering)
// ---------------------------------------------------------------------------
function encLength(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  while (len > 0) { bytes.unshift(len & 0xff); len >>= 8; }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function tlv(tag, value) {
  return Buffer.concat([Buffer.from([tag]), encLength(value.length), value]);
}

function encInt(n) {
  const bytes = [];
  do { bytes.unshift(n & 0xff); n = Math.floor(n / 256); } while (n > 0);
  if (bytes[0] & 0x80) bytes.unshift(0);
  return tlv(0x02, Buffer.from(bytes));
}

function encOid(oid) {
  const parts = oid.split('.').map(Number);
  const bytes = [parts[0] * 40 + parts[1]];
  for (const part of parts.slice(2)) {
    const chunk = [];
    let n = part;
    do { chunk.unshift(n & 0x7f); n = Math.floor(n / 128); } while (n > 0);
    for (let i = 0; i < chunk.length - 1; i++) chunk[i] |= 0x80;
    bytes.push(...chunk);
  }
  return tlv(0x06, Buffer.from(bytes));
}

function buildGet(community, version, requestId, oids) {
  const varbinds = Buffer.concat(oids.map((oid) => tlv(0x30, Buffer.concat([encOid(oid), Buffer.from([0x05, 0x00])]))));
  const pdu = tlv(0xa0, Buffer.concat([encInt(requestId), encInt(0), encInt(0), tlv(0x30, varbinds)]));
  return tlv(0x30, Buffer.concat([encInt(version), tlv(0x04, Buffer.from(community)), pdu]));
}

function readTlv(buf, pos) {
  const tag = buf[pos];
  let len = buf[pos + 1];
  let offset = pos + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[offset + i];
    offset += n;
  }
  return { tag, start: offset, end: offset + len };
}

function decOid(buf) {
  const parts = [Math.floor(buf[0] / 40), buf[0] % 40];
  let n = 0;
  for (let i = 1; i < buf.length; i++) {
    n = n * 128 + (buf[i] & 0x7f);
    if (!(buf[i] & 0x80)) { parts.push(n); n = 0; }
  }
  return parts.join('.');
}

function decUnsigned(buf) {
  let n = 0;
  for (const byte of buf) n = n * 256 + byte;
  return n;
}

function parseResponse(buf) {
  const msg = readTlv(buf, 0);
  const version = readTlv(buf, msg.start);
  const community = readTlv(buf, version.end);
  const pdu = readTlv(buf, community.end);
  const reqId = readTlv(buf, pdu.start);
  const errStatus = readTlv(buf, reqId.end);
  const errIndex = readTlv(buf, errStatus.end);
  const list = readTlv(buf, errIndex.end);
  const values = {};
  let pos = list.start;
  while (pos < list.end) {
    const vb = readTlv(buf, pos);
    const oid = readTlv(buf, vb.start);
    const val = readTlv(buf, oid.end);
    const raw = buf.subarray(val.start, val.end);
    let value = null;
    if ([0x02, 0x41, 0x42, 0x43, 0x46].includes(val.tag)) value = decUnsigned(raw);
    else if (val.tag === 0x04 && /^\d+$/.test(raw.toString())) value = Number(raw.toString());
    values[decOid(buf.subarray(oid.start, oid.end))] = value; // 0x80/0x81 (niet aanwezig) -> null
    pos = vb.end;
  }
  return {
    requestId: decUnsigned(buf.subarray(reqId.start, reqId.end)),
    error: decUnsigned(buf.subarray(errStatus.start, errStatus.end)),
    errorIndex: decUnsigned(buf.subarray(errIndex.start, errIndex.end)),
    values
  };
}

let nextRequestId = Math.floor(Math.random() * 100000);

function snmpGetOnce(host, port, community, version, oids, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    const requestId = (nextRequestId = (nextRequestId + 1) % 2147483647);
    const timer = setTimeout(() => { socket.close(); reject(new Error('geen antwoord van ' + host)); }, timeoutMs);
    socket.on('message', (msg) => {
      try {
        const res = parseResponse(msg);
        if (res.requestId !== requestId) return;
        clearTimeout(timer);
        socket.close();
        resolve(res);
      } catch (error) {
        clearTimeout(timer);
        socket.close();
        reject(new Error('onleesbaar antwoord van ' + host));
      }
    });
    socket.on('error', (error) => { clearTimeout(timer); socket.close(); reject(error); });
    socket.send(buildGet(community, version, requestId, oids), port, host);
  });
}

// Vraagt alle tellers op; tellers die de printer niet kent worden null.
// SNMP v1 geeft bij een onbekende teller een fout voor de hele vraag: dan per stuk.
async function snmpGet(printer, oids) {
  const host = printer.host;
  const port = printer.port || 161;
  const community = printer.community || 'public';
  const version = printer.snmpVersion === 1 ? 0 : 1;
  const timeoutMs = printer.timeoutMs || 2500;
  const ask = async (list) => {
    let lastError;
    for (let attempt = 0; attempt < 2; attempt++) {
      try { return await snmpGetOnce(host, port, community, version, list, timeoutMs); } catch (error) { lastError = error; }
    }
    throw lastError;
  };
  const res = await ask(oids);
  if (res.error === 0) return res.values;
  const values = {};
  for (const oid of oids) {
    const single = await ask([oid]);
    values[oid] = single.error === 0 ? single.values[oid] : null;
  }
  return values;
}

async function readPrinter(printer) {
  const model = MODELS[printer.model || 'canon'];
  if (!model) throw new Error('onbekend printermodel "' + printer.model + '"');
  const names = Object.keys(model.oids);
  const raw = await snmpGet(printer, names.map((name) => model.oids[name]));
  const v = {};
  names.forEach((name) => { v[name] = raw[model.oids[name]] != null ? raw[model.oids[name]] : null; });
  const counters = model.counters(v);
  const missing = Object.keys(counters).filter((type) => counters[type] == null || counters[type] < 0);
  if (missing.length) throw new Error('printer geeft geen teller voor ' + missing.join(', ') + ' (ruw: ' + JSON.stringify(v) + ')');
  return { counters, raw: v };
}

// ---------------------------------------------------------------------------
// Hoofdprogramma
// ---------------------------------------------------------------------------
function loadConfig() {
  const i = process.argv.indexOf('--config');
  const file = i > -1 ? process.argv[i + 1] : path.join(__dirname, 'printer-agent.json');
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(config.printers) || !config.printers.length) throw new Error('Geen printers in ' + file);
  return config;
}

function stamp() {
  return new Date().toLocaleTimeString('nl-NL');
}

async function runOnce(config, send) {
  const reports = await Promise.all(config.printers.map(async (printer) => {
    try {
      const { counters, raw } = await readPrinter(printer);
      return { folder: printer.folder, counters, raw };
    } catch (error) {
      return { folder: printer.folder, error: error.message };
    }
  }));
  if (!send) return reports;
  const response = await fetch(config.server.replace(/\/$/, '') + '/printer-agent/report', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-printer-key': config.key },
    body: JSON.stringify({ reports: reports.map((r) => ({ folder: r.folder, counters: r.counters, error: r.error })) })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error('server: ' + (data.error || response.status));
  return reports;
}

async function main() {
  const config = loadConfig();
  if (process.argv.includes('--test')) {
    const reports = await runOnce(config, false);
    reports.forEach((r) => {
      if (r.error) console.log(r.folder + ': FOUT - ' + r.error);
      else console.log(r.folder + ': zw A4 ' + r.counters.bwA4 + ' · zw A3 ' + r.counters.bwA3 + ' · kleur A4 ' + r.counters.colorA4 + ' · kleur A3 ' + r.counters.colorA3 + '   (ruw ' + JSON.stringify(r.raw) + ')');
    });
    return;
  }

  const intervalMs = Math.max(2, Number(config.intervalSeconds) || 5) * 1000;
  console.log(stamp() + ' Printerkoppeling gestart voor ' + config.printers.map((p) => p.folder + ' (' + p.host + ')').join(', '));
  let lastLine = '';
  const tick = async () => {
    let line;
    try {
      const reports = await runOnce(config, true);
      line = reports.map((r) => r.folder + (r.error ? ' FOUT: ' + r.error : ' ok')).join(' | ');
    } catch (error) {
      line = 'kan server niet bereiken: ' + error.message;
    }
    if (line !== lastLine) console.log(stamp() + ' ' + line); // alleen veranderingen loggen
    lastLine = line;
    setTimeout(tick, intervalMs);
  };
  tick();
}

if (require.main === module) {
  main().catch((error) => { console.error('Fout: ' + error.message); process.exit(1); });
}

module.exports = { readPrinter, parseResponse, buildGet, MODELS };
