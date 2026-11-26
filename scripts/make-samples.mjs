// Génère des justificatifs d'exemple dans samples/ (PDF texte, QR-facture, photos de tickets).
import { mkdirSync, writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import QRCode from 'qrcode';
import { chromium } from 'playwright';

mkdirSync('samples', { recursive: true });

async function pdfTexte(nom, lignes, qrPng) {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const f = await pdf.embedFont(StandardFonts.Helvetica);
  const b = await pdf.embedFont(StandardFonts.HelveticaBold);
  let y = 790;
  for (const l of lignes) {
    const [texte, droite, gras] = Array.isArray(l) ? l : [l];
    page.drawText(texte, { x: 50, y, size: 11, font: gras ? b : f, color: rgb(0, 0, 0) });
    if (droite) page.drawText(droite, { x: 545 - (gras ? b : f).widthOfTextAtSize(droite, 11), y, size: 11, font: gras ? b : f });
    y -= 18;
  }
  if (qrPng) {
    const img = await pdf.embedPng(qrPng);
    page.drawLine({ start: { x: 0, y: 300 }, end: { x: 595, y: 300 }, thickness: 0.5 });
    page.drawText('Section paiement', { x: 200, y: 280, size: 11, font: b });
    page.drawImage(img, { x: 200, y: 90, width: 156, height: 156 });
  }
  writeFileSync(`samples/${nom}`, await pdf.save());
}

await pdfTexte('facture-bois-fr.pdf', [
  ['Atelier Bois & Lumière Sàrl', '', true],
  'Chemin des Ateliers 4, 1020 Renens',
  '',
  'Facture n° 2026-118',
  'Renens, le 2 mars 2026',
  '',
  ['Contreplaqué 18 mm, 4 plaques', '232.00'],
  ['Vis et colle', '48.90'],
  ['Total TTC (TVA incluse)', 'CHF 280.90', true],
  ['TVA 8.1 %', '21.05'],
  '',
  'Échéance : 01.04.2026',
]);

await pdfTexte('rechnung-schminke-de.pdf', [
  ['Theaterbedarf Müller GmbH', '', true],
  'Hauptstraße 5, 10115 Berlin',
  '',
  'Rechnung Nr. 4471',
  'Berlin, 14. März 2026',
  '',
  ['Schminke Set Profi', '125,00 €'],
  ['Zwischensumme', '125,00 €'],
  ['USt 19%', '23,75 €'],
  ['Gesamtbetrag', '148,75 €', true],
  '',
  'Vielen Dank für Ihren Einkauf!',
]);

const spc = [
  'SPC', '0200', '1', 'CH4431999123000889012', 'S', 'Scène Services SA', 'Rue du Lac', '12', '1003', 'Lausanne', 'CH',
  '', '', '', '', '', '', '', '450.00', 'CHF', 'S', 'Compagnie Exemple', 'Rue 1', '', '1200', 'Genève', 'CH',
  'NON', '', 'Location projecteurs avril', 'EPD',
].join('\n');
const qr = await QRCode.toBuffer(spc, { errorCorrectionLevel: 'M', margin: 2, width: 600 });
await pdfTexte('qr-facture-location.pdf', [
  ['Scène Services SA', '', true],
  'Rue du Lac 12, 1003 Lausanne',
  '',
  'Facture 88-2026',
  'Date : 10.04.2026',
  ['Location 6 projecteurs LED, 3 jours', '450.00'],
  ['Montant total', 'CHF 450.00', true],
  ['TVA 8.1 % incluse', '33.70'],
], qr);

// Photos de tickets : rendu HTML puis capture (texte « imprimé » à lire par OCR)
const ticket = (lignes) => `<!doctype html><html><body style="margin:0;background:#ddd">
<div id="t" style="width:420px;padding:28px 26px;background:#fff;font:20px/1.5 'Courier New',monospace;color:#111;transform:rotate(-1.2deg);margin:30px">
${lignes.map((l) => `<div style="display:flex;justify-content:space-between;white-space:pre">${l.split('|').map((x) => `<span>${x}</span>`).join('')}</div>`).join('')}
</div></body></html>`;

const nav = await chromium.launch();
const page = await nav.newPage({ deviceScaleFactor: 2 });
await page.setContent(ticket([
  '      COOP PRONTO', '  Rue du Marché 12', '    1204 Genève', '', '14.03.2026      18:42', '',
  'Sandwich jambon|5.90', 'Eau minérale|1.95', 'Chips|3.50', '', 'TOTAL CHF|11.35', 'Espèces|20.00', 'Rendu|8.65', '',
  'TVA 2.6%  11.35|0.29', '', ' Merci de votre visite',
]));
await page.locator('#t').screenshot({ path: 'samples/ticket-coop-fr.jpg', type: 'jpeg', quality: 85 });
await page.setContent(ticket([
  '   THE CORNER CAFE', '  12 High Street', '  Edinburgh EH1 1SR', '', 'Date: 22/08/2026', '',
  'Flat white x3|£10.50', 'Sandwiches x3|£19.50', '', 'Subtotal|£25.00', 'VAT 20%|£5.00', 'TOTAL|£30.00', '',
  '   Thank you!',
]));
await page.locator('#t').screenshot({ path: 'samples/receipt-cafe-en.png', type: 'png' });
await nav.close();
console.log('Justificatifs d’exemple créés dans samples/');
