// Vérifie le paquet « livraison/Notes de frais.zip » comme le ferait la personne qui le reçoit :
// extraction dans un dossier neuf, fichiers marqués « téléchargés d'internet », lancement par lancer.ps1
// (Windows PowerShell 5.1, sans Node), puis parcours rapide de l'appli servie par le petit serveur PowerShell.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const ok = (c, m) => { console.log(`${c ? '✔' : '✘'} ${m}`); if (!c) process.exitCode = 1; };
// Windows PowerShell 5.1 « propre », comme lancé par un double-clic (sans les modules de PowerShell 7)
const envPropre = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PSMODULEPATH'));
const ps = (cmd) => execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', cmd], { encoding: 'utf8', env: envPropre });
const URL_APP = 'http://127.0.0.1:4173/';

const base = mkdtempSync(join(tmpdir(), 'paquet notes de frais '));
const dossier = join(base, 'Notes de frais');
try {
  ps(`Expand-Archive -LiteralPath 'livraison\\Notes de frais.zip' -DestinationPath '${base}'`);
  // comme un fichier reçu par e-mail : « Mark of the Web » sur les scripts
  ps(`Get-ChildItem -LiteralPath '${dossier}' -Recurse -Include *.bat,*.ps1 | ForEach-Object { Set-Content -LiteralPath $_.FullName -Stream Zone.Identifier -Value "[ZoneTransfer]\`r\`nZoneId=3" }`);
  ok(true, `extrait dans « ${dossier} » (scripts marqués comme venant d'internet)`);

  const t0 = Date.now();
  ps(`& '${join(dossier, 'outils', 'lancer.ps1')}' -SansNavigateur`);
  ok(true, `serveur démarré par lancer.ps1 en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const ecoute = ps(`(Get-NetTCPConnection -LocalPort 4173 -State Listen).LocalAddress -join ','`).trim();
  ok(ecoute === '127.0.0.1', `n'écoute que sur 127.0.0.1 (pas sur le réseau) : ${ecoute}`);

  const nav = await chromium.launch();
  const ctx = await nav.newContext({ locale: 'fr-CH' });
  const page = await ctx.newPage();
  const erreurs = [];
  page.on('pageerror', (e) => erreurs.push(e.message));
  page.on('console', (m) => m.type() === 'error' && erreurs.push(m.text()));
  page.on('dialog', (d) => d.accept());

  await page.goto(URL_APP);
  await page.evaluate(() => navigator.serviceWorker.ready);
  ok(await page.getByText('Notes de frais').first().isVisible(), 'l’appli s’affiche');

  // dossier du PC simulé (système de fichiers privé du navigateur)
  await page.evaluate(async () => {
    const dossier = await (await navigator.storage.getDirectory()).getDirectoryHandle('Compta', { create: true });
    await new Promise((ok, ko) => {
      const req = indexedDB.open('notes-de-frais');
      req.onsuccess = () => {
        const tx = req.result.transaction('parametres', 'readwrite');
        tx.objectStore('parametres').put({ cle: 'dossier', valeur: dossier });
        tx.oncomplete = () => { req.result.close(); ok(); };
        tx.onerror = () => ko(tx.error);
      };
      req.onerror = () => ko(req.error);
    });
  });
  await page.goto(URL_APP + '#reglages');
  const m = page.locator('#membres');
  await m.getByRole('button', { name: 'Ajouter un membre' }).click();
  await m.getByLabel('Nom et prénom').fill('Alice Test');
  await m.getByLabel('IBAN (pour le remboursement)').fill('CH93 0076 2011 6238 5295 7');
  await m.getByRole('button', { name: 'Enregistrer' }).click();
  const p = page.locator('#projets');
  await p.getByRole('button', { name: 'Ajouter un projet' }).click();
  await p.getByLabel('Nom du projet').fill('Spectacle');
  await p.getByRole('button', { name: 'Enregistrer' }).click();

  await page.goto(URL_APP + '#boite');
  await page.getByLabel('Payé par').selectOption({ label: 'Alice Test' });
  await page.getByLabel('Projet / spectacle').first().selectOption({ label: 'Spectacle' });
  const t1 = Date.now();
  await page.locator('input[type=file][multiple]').setInputFiles(['samples/facture-bois-fr.pdf', 'samples/ticket-coop-fr.jpg']);
  await page.waitForFunction(() => document.querySelectorAll('.fiche').length === 2 && !document.querySelector('.fiche.en-analyse'), null, { timeout: 180_000 });
  const montants = await page.$$eval('.fiche', (f) => f.map((x) => [...x.querySelectorAll('label')].find((l) => l.textContent.trim().startsWith('Montant'))?.querySelector('input')?.value));
  ok(montants.includes('280.9') && montants.includes('11.35'), `PDF et photo lus (OCR) en ${((Date.now() - t1) / 1000).toFixed(1)} s : ${montants.join(', ')}`);
  const wasm = await fetch(URL_APP + 'pdfjs/wasm/openjpeg.wasm');
  ok(wasm.ok && wasm.headers.get('content-type') === 'application/wasm', `fichiers WebAssembly servis avec le bon type (${wasm.headers.get('content-type')})`);
  const hors = await fetch(URL_APP + '..%5C..%5Coutils%5Cserveur.ps1');
  ok(hors.status === 404, `impossible de lire un fichier hors de l'appli (${hors.status})`);

  for (let i = 0; i < 2; i++) {
    const fiche = page.locator('.fiche').first();
    await fiche.locator('fieldset.segments label').first().click();
    await fiche.getByRole('button', { name: 'Valider et ranger' }).click();
    await page.waitForTimeout(400);
  }
  await page.goto(URL_APP + '#remboursements');
  await page.getByRole('button', { name: /Alice Test/ }).click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Générer le relevé PDF' }).click()]);
  ok(/^NF-\d{4}-001_Alice-Test\.pdf$/.test(dl.suggestedFilename()), `relevé PDF : ${dl.suggestedFilename()}`);

  // fonctionne ensuite sans le serveur (appli installée dans le navigateur)
  ps(`Get-NetTCPConnection -LocalPort 4173 -State Listen | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`);
  await ctx.setOffline(true);
  await page.reload();
  ok(await page.getByText('Notes de frais').first().isVisible(), 'rouvre sans serveur ni internet');
  ok(!erreurs.length, `aucune erreur${erreurs.length ? ' : ' + erreurs.join(' | ') : ''}`);
  await nav.close();

  const lisezMoi = readFileSync(join(dossier, 'LISEZ-MOI.txt'));
  ok(lisezMoi[0] === 0xef && lisezMoi[1] === 0xbb, 'LISEZ-MOI lisible dans le Bloc-notes (accents)');
} finally {
  try { ps(`Get-NetTCPConnection -LocalPort 4173 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`); } catch { /* déjà arrêté */ }
  rmSync(base, { recursive: true, force: true });
}
