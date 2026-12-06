// Prijslijst op het kioskscherm: de staffels voor printen en de opstartkosten
// komen uit stations.json (via /station/prices/<station>). Zo staan de prijzen
// op één plek en rekent de kiosk met dezelfde prijzen die de klant ziet.
// Laden na files-page.js. Lukt het ophalen niet, dan blijft de vaste lijst staan.
(function () {
  const config = window.FDPFilesPageConfig || {};
  const folder = config.folderName;
  if (!folder) return;

  function euro(cents) {
    return '€ ' + (cents / 100).toFixed(2).replace('.', ',');
  }

  // Rijen 'van-tot' met de prijs voor A4 en A3 naast elkaar.
  // A4 en A3 moeten dezelfde staffelgrenzen hebben, anders blijft de vaste lijst staan.
  function fillTable(headerId, a4, a3) {
    const header = document.getElementById(headerId);
    const tbody = header && header.closest('.flyer-card') ? header.closest('.flyer-card').querySelector('tbody') : null;
    if (!tbody || !a4 || !a3 || !Array.isArray(a4.tiers) || !Array.isArray(a3.tiers)) return;
    if (a4.tiers.length !== a3.tiers.length || a4.tiers.some(function (tier, i) { return tier[0] !== a3.tiers[i][0]; })) return;

    const onRequestCell = tbody.querySelector('[id$="-on-request"]');
    const onRequestRow = onRequestCell ? onRequestCell.closest('tr') : null;
    const onRequestFrom = Number(a4.onRequestFrom) || null;
    let from = 1;
    const rows = a4.tiers.map(function (tier, i) {
      const upTo = tier[0];
      let label;
      if (upTo === null) label = onRequestFrom ? from + '-' + (onRequestFrom - 1) : from + '&gt;';
      else label = from + '-' + upTo;
      from = upTo === null ? from : upTo + 1;
      return '<tr><td>' + label + '</td><td class="prijs">' + euro(tier[1]) + '</td><td class="prijs">' + euro(a3.tiers[i][1]) + '</td></tr>';
    });
    tbody.innerHTML = rows.join('');
    if (onRequestRow && onRequestFrom) {
      onRequestRow.cells[0].innerHTML = onRequestFrom + '&gt;';
      tbody.appendChild(onRequestRow);
    }
  }

  function fillStartup(pricing) {
    const first = document.getElementById('prijzen-startup-row-1');
    const cell = first ? first.closest('tr').querySelector('.prijs') : null;
    if (cell && pricing && Number.isFinite(pricing.baseCents)) cell.textContent = euro(pricing.baseCents);
  }

  fetch('/station/prices/' + encodeURIComponent(folder), { cache: 'no-store' })
    .then(function (response) { return response.ok ? response.json() : null; })
    .then(function (data) {
      if (!data) return;
      const p = data.printPricing || {};
      fillTable('prijzen-bw-header', p.bwA4, p.bwA3);
      fillTable('prijzen-color-header', p.colorA4, p.colorA3);
      fillStartup(data.pricing);
    })
    .catch(function () { /* vaste prijslijst blijft staan */ });
})();
