// Nep-Lightspeed om de koppeling te testen zonder echte kassa.
//
//   node tools/fake-lightspeed.js [poort] [--fail 2]
//
// Start daarna de server met LIGHTSPEED_BASE_URL=http://127.0.0.1:4010 en
// LIGHTSPEED_TOKEN=test. Vul in stations.json bij "lightspeed" de ID's in die
// dit script bij het starten toont. Elke bon wordt hier op het scherm getoond,
// met een controle of de regels optellen tot de betaling.
// --fail 2: de eerste 2 bonnen krijgen "503" (om de wachtrij te testen).
const http = require('http');

const args = process.argv.slice(2);
const port = Number(args.find((a) => /^\d+$/.test(a)) || 4010);
let failNext = args.includes('--fail') ? Number(args[args.indexOf('--fail') + 1] || 1) : 0;

const ids = {
  register: '0a6f6e36-8b3a-11ef-a000-000000000001',
  user: '0a6f6e36-8b3a-11ef-a000-000000000002',
  tax: '0a6f6e36-8b3a-11ef-a000-000000000003',
  pin: '0a6f6e36-8b3a-11ef-a000-000000000004',
  contant: '0a6f6e36-8b3a-11ef-a000-000000000005',
  computer: '0a6f6e36-8b3a-11ef-a000-000000000010',
  bwA4: '0a6f6e36-8b3a-11ef-a000-000000000011',
  bwA3: '0a6f6e36-8b3a-11ef-a000-000000000012',
  colorA4: '0a6f6e36-8b3a-11ef-a000-000000000013',
  colorA3: '0a6f6e36-8b3a-11ef-a000-000000000014'
};
const productNames = { computer: 'Computergebruik', bwA4: 'Print zwart-wit A4', bwA3: 'Print zwart-wit A3', colorA4: 'Print kleur A4', colorA3: 'Print kleur A3' };
const sales = new Map();
let invoice = 1000;

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function check(sale) {
  const problems = [];
  if (!sale.source || !sale.source.author_id) problems.push('source.author_id ontbreekt');
  if (!['closed', 'parked', 'pending', 'voided'].includes(sale.state)) problems.push('ongeldige state');
  let total = 0;
  (sale.line_items || []).forEach((line, i) => {
    if (!line.product || !line.product.id) problems.push('regel ' + i + ': product.id ontbreekt');
    if (!line.tax || !line.tax.id) problems.push('regel ' + i + ': tax.id ontbreekt');
    total += line.quantity * (line.pricing.price + line.tax.amount);
  });
  total = Math.round(total * 100) / 100;
  const paid = (sale.payments || []).reduce((sum, p) => sum + p.amount, 0);
  if (sale.state === 'closed' && Math.abs(total - paid) > 0.001) problems.push('betaling ' + paid + ' is niet gelijk aan totaal ' + total);
  (sale.payments || []).forEach((p) => { if (!p.type || !p.type.config_id) problems.push('betaling zonder type.config_id'); });
  return { total, paid, problems };
}

http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    if (req.headers.authorization !== 'Bearer test') return send(res, 401, { error: 'Unauthorized' });
    const url = new URL(req.url, 'http://x');
    const m = url.pathname.match(/^\/api\/([^/]+)\/(\w+)(?:\/([^/]+))?$/);
    if (!m) return send(res, 404, { error: 'Not found' });
    const [, , resource, id] = m;
    if (resource === 'sales' && req.method === 'POST') {
      if (failNext > 0) { failNext -= 1; return send(res, 503, { error: 'Service tijdelijk niet beschikbaar (nep)' }); }
      const sale = JSON.parse(raw || '{}');
      if (sale.id && sales.has(sale.id)) return send(res, 409, { error: 'Sale already exists' });
      const result = check(sale);
      if (result.problems.length) {
        console.log('AFGEWEZEN:', result.problems.join('; '));
        return send(res, 400, { error: result.problems.join('; ') });
      }
      const saved = { ...sale, id: sale.id || require('crypto').randomUUID(), invoice_number: 'FD-' + (++invoice) };
      sales.set(saved.id, saved);
      console.log('\nBON ' + saved.invoice_number + ' (' + sale.state + ') ' + sale.note);
      sale.line_items.forEach((l) => {
        const name = Object.keys(ids).find((k) => ids[k] === l.product.id);
        console.log('  ' + l.quantity + ' x ' + (productNames[name] || l.product.id) + '  ' + (l.pricing.price + l.tax.amount).toFixed(2) + ' (excl ' + l.pricing.price + ' + btw ' + l.tax.amount + ')');
      });
      console.log('  totaal ' + result.total.toFixed(2) + (sale.payments ? ', betaald ' + result.paid.toFixed(2) + ' via ' + (sale.payments[0].type.config_id === ids.pin ? 'PIN' : 'contant') : ''));
      return send(res, 200, { data: saved });
    }
    if (resource === 'sales' && req.method === 'GET' && id) {
      return sales.has(id) ? send(res, 200, { data: sales.get(id) }) : send(res, 404, { error: 'Not found' });
    }
    const lists = {
      registers: [{ id: ids.register, name: 'Kassa Test', outlet_id: 'outlet-1' }],
      outlets: [{ id: 'outlet-1', name: 'Amsterdam' }],
      users: [{ id: ids.user, display_name: 'Kiosk', username: 'kiosk', account_type: 'cashier' }],
      taxes: [{ id: ids.tax, name: 'BTW hoog', rate: 0.21 }],
      payment_types: [{ id: '1', name: 'PIN', config_id: ids.pin }, { id: '2', name: 'Contant', config_id: ids.contant }],
      products: Object.keys(productNames).map((k) => ({ id: ids[k], name: productNames[k], sku: 'KIOSK-' + k }))
        .filter((p) => !url.searchParams.get('name') || p.name.toLowerCase().includes(url.searchParams.get('name').toLowerCase()))
    };
    if (req.method === 'GET' && lists[resource]) return send(res, 200, { data: lists[resource] });
    return send(res, 404, { error: 'Not found' });
  });
}).listen(port, '127.0.0.1', () => {
  console.log('Nep-Lightspeed op http://127.0.0.1:' + port + ' (token: test)');
  console.log('ID\'s voor stations.json "lightspeed":');
  console.log(JSON.stringify({
    userId: ids.user,
    taxId: ids.tax,
    paymentTypes: { pin: ids.pin, contant: ids.contant },
    products: { computer: ids.computer, bwA4: ids.bwA4, bwA3: ids.bwA3, colorA4: ids.colorA4, colorA3: ids.colorA3 },
    registers: { test: ids.register }
  }, null, 2));
});
