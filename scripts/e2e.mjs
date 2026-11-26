// Test de bout en bout, HORS LIGNE : import des justificatifs d'exemple, lecture, validation,
// rangement (dossier simulé via OPFS), relevé PDF, export Excel, sauvegarde.
// Prérequis : npm run build && node scripts/make-samples.mjs
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { PDFDocument } from 'pdf-lib';

const URL_APP = 'http://localhost:4173/';
const SORTIE = 'samples-out';
mkdirSync(SORTIE, { recursive: true });

const serveur = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { shell: true, stdio: 'ignore' });
const fin = (code) => { serveur.kill(); process.exit(code); };
for (let i = 0; i < 60; i++) {
  try { if ((await fetch(URL_APP)).ok) break; } catch { /* attente */ }
  await new Promise((r) => setTimeout(r, 500));
}

const ok = (c, m) => { console.log(`${c ? '✔' : '✘'} ${m}`); if (!c) process.exitCode = 1; };

const nav = await chromium.launch();
const ctx = await nav.newContext({ acceptDownloads: true, locale: 'fr-CH', viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const erreurs = [];
page.on('pageerror', (e) => erreurs.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') erreurs.push(m.text());
  if (m.type() === 'warning') console.log(`  [avertissement de la page] ${m.text()}`);
});

try {
  // 1. Installation du service worker puis passage hors ligne
  await page.goto(URL_APP);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await ctx.setOffline(true);
  await page.reload();
  ok(await page.getByText('Notes de frais').first().isVisible(), 'l’appli se recharge sans internet');

  // 2. « Dossier du PC » simulé avec le système de fichiers privé du navigateur
  await page.evaluate(async () => {
    const racine = await navigator.storage.getDirectory();
    const dossier = await racine.getDirectoryHandle('Compta-Compagnie', { create: true });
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

  // 3. Compagnie, membres, projet
  await page.goto(URL_APP + '#reglages');
  await page.getByLabel('Nom', { exact: true }).fill('Compagnie du Petit Rideau');
  await page.getByLabel('Adresse').fill('Rue des Artistes 3\n1205 Genève');
  await page.getByRole('button', { name: 'Enregistrer' }).first().click();
  await page.getByLabel(/La compagnie récupère la TVA/).check(); // le test vérifie aussi la lecture de la TVA
  await page.getByText('accès autorisé ✓').waitFor();
  ok(true, 'dossier de rangement reconnu et autorisé');

  const membresUI = page.locator('#membres');
  for (const [nom, iban] of [['Marie Dupont', 'CH93 0076 2011 6238 5295 7'], ['Paul Martin', 'CH56 0483 5012 3456 7800 9']]) {
    await membresUI.getByRole('button', { name: 'Ajouter un membre' }).click();
    await membresUI.getByLabel('Nom et prénom').fill(nom);
    await membresUI.getByLabel('IBAN (pour le remboursement)').fill(iban);
    await membresUI.getByRole('button', { name: 'Enregistrer' }).click();
  }
  await membresUI.getByRole('button', { name: 'Ajouter un membre' }).click();
  await membresUI.getByLabel('Nom et prénom').fill('Test IBAN faux');
  await membresUI.getByLabel('IBAN (pour le remboursement)').fill('CH93 0076 2011 6238 5295 8');
  await membresUI.getByRole('button', { name: 'Enregistrer' }).click();
  ok(await page.getByText('IBAN : Clé de contrôle incorrecte').isVisible(), 'IBAN erroné refusé');
  await membresUI.getByRole('button', { name: 'Annuler' }).click();

  const projetsUI = page.locator('#projets');
  await projetsUI.getByRole('button', { name: 'Ajouter un projet' }).click();
  await projetsUI.getByLabel('Nom du projet').fill('Tournée 2026');
  await projetsUI.getByRole('button', { name: 'Enregistrer' }).click();

  // 4. Import en masse
  await page.goto(URL_APP + '#boite');
  await page.getByLabel('Payé par').selectOption({ label: 'Marie Dupont' });
  await page.getByLabel('Projet / spectacle').first().selectOption({ label: 'Tournée 2026' });
  const fichiers = ['facture-bois-fr.pdf', 'rechnung-schminke-de.pdf', 'qr-facture-location.pdf', 'ticket-coop-fr.jpg', 'receipt-cafe-en.png'];
  const t0 = Date.now();
  await page.locator('input[type=file][multiple]').setInputFiles(fichiers.map((f) => `samples/${f}`));
  await page.waitForFunction(
    (n) => document.querySelectorAll('.fiche').length === n && !document.querySelector('.fiche.en-analyse'),
    fichiers.length,
    { timeout: 300_000 },
  );
  ok(true, `${fichiers.length} justificatifs lus hors ligne en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await page.screenshot({ path: `${SORTIE}/boite.png`, fullPage: true });

  const lus = await page.$$eval('.fiche', (fiches) =>
    fiches.map((f) => {
      const champ = (lib) => [...f.querySelectorAll('label')].find((l) => l.textContent.trim().startsWith(lib));
      const val = (lib) => {
        const l = champ(lib);
        const el = l?.querySelector('input,select');
        return el?.tagName === 'SELECT' ? el.selectedOptions[0]?.textContent : el?.value;
      };
      return {
        fichier: f.querySelector('.vignette-nom')?.textContent,
        fournisseur: val('Fournisseur'),
        date: val('Date'),
        montant: val('Montant'),
        devise: val('Devise'),
        tva: val('Taux TVA'),
        dontTVA: val('dont TVA'),
        categorie: f.querySelector('fieldset.segments label.choisi')?.textContent,
        incertains: [...f.querySelectorAll('.incertain')].map((l) => (l.querySelector('legend') ?? l.childNodes[0]).textContent.trim()),
        alerte: f.querySelector('.alerte')?.textContent ?? '',
      };
    }),
  );
  console.table(lus);
  const par = Object.fromEntries(lus.map((l) => [l.fichier, l]));
  const attendu = {
    'facture-bois-fr.pdf': { fournisseur: 'Atelier Bois & Lumière Sàrl', date: '2026-03-02', montant: '280.9', devise: 'CHF', tva: '8.1' },
    'rechnung-schminke-de.pdf': { fournisseur: 'Theaterbedarf Müller GmbH', date: '2026-03-14', montant: '148.75', devise: 'EUR', tva: '19' },
    'qr-facture-location.pdf': { fournisseur: 'Scène Services SA', date: '2026-04-10', montant: '450', devise: 'CHF', tva: '8.1' },
    'ticket-coop-fr.jpg': { fournisseur: 'Coop', date: '2026-03-14', montant: '11.35', devise: 'CHF', tva: '2.6' },
    'receipt-cafe-en.png': { date: '2026-08-22', montant: '30', devise: 'GBP', tva: '20' },
  };
  for (const [f, att] of Object.entries(attendu)) {
    for (const [k, v] of Object.entries(att)) {
      ok(par[f]?.[k] === v, `${f} → ${k} = ${par[f]?.[k]} (attendu ${v})`);
    }
  }

  // 5. Compléter (taux de change, catégories manquantes) puis valider une à une
  for (let i = 0; i < 10; i++) {
    const fiche = page.locator('.fiche').first();
    if (!(await fiche.count())) break;
    const nomFichier = await fiche.locator('.vignette-nom').textContent();
    const taux = fiche.getByLabel(/^Taux : 1 /);
    if (await taux.count()) await taux.fill(nomFichier.includes('schminke') ? '0.94' : '1.12');
    const voulue = nomFichier.includes('schminke') || nomFichier.includes('location') || nomFichier.includes('bois') ? 'Frais de production' : 'Autres frais';
    await fiche.locator('fieldset.segments label', { hasText: voulue }).click();
    await fiche.getByRole('button', { name: 'Valider et ranger' }).click();
    await page.waitForFunction((n) => ![...document.querySelectorAll('.vignette-nom')].some((e) => e.textContent === n), nomFichier);
  }
  ok((await page.locator('.fiche').count()) === 0, 'toutes les fiches validées');

  // 6. Contenu du « dossier du PC »
  const arbo = await page.evaluate(async () => {
    const lister = async (dir, prefixe = '') => {
      const res = [];
      for await (const [nom, h] of dir.entries()) {
        if (h.kind === 'directory') res.push(...(await lister(h, `${prefixe}${nom}/`)));
        else res.push(`${prefixe}${nom}`);
      }
      return res;
    };
    const racine = await navigator.storage.getDirectory();
    return (await lister(await racine.getDirectoryHandle('Compta-Compagnie'))).sort();
  });
  console.log('Dossier rangé :\n  ' + arbo.join('\n  '));
  const justifs = arbo.filter((p) => p.startsWith('2026/À rembourser/'));
  ok(arbo.includes('2026/À rembourser/Tournée 2026/Marie Dupont/2026-001_2026-03-02_Frais-de-production_Atelier-Bois-&-Lumière-Sàrl_280.90CHF.pdf'), 'facture bois : pièce 2026-001, rangée dans 2026/ et renommée');
  ok(justifs.some((p) => /^2026\/À rembourser\/Tournée 2026\/Marie Dupont\/2026-0\d\d_2026-03-14_Autres-frais_Coop_11\.35CHF\.jpg$/.test(p)), 'ticket Coop rangé dans le dossier du membre');
  ok(justifs.length === 5, '5 justificatifs rangés');
  let registre = false;
  for (let i = 0; i < 30 && !registre; i++) {
    registre = await page.evaluate(async () => {
      try {
        const r = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('Compta-Compagnie')).getDirectoryHandle('2026');
        return (await (await r.getFileHandle('Registre 2026.xlsx')).getFile()).size > 1000;
      } catch {
        return false;
      }
    });
    if (!registre) await page.waitForTimeout(500);
  }
  ok(registre, 'registre 2026/Registre 2026.xlsx tenu à jour dans le dossier');

  // 7. Modifier une dépense → le fichier est déplacé
  await page.goto(URL_APP + '#depenses');
  await page.getByRole('cell', { name: 'Coop' }).click();
  await page.locator('.fenetre fieldset.segments label', { hasText: 'Frais de production' }).click();
  await page.locator('.fenetre').getByRole('button', { name: 'Enregistrer' }).click();
  await page.locator('.fenetre').waitFor({ state: 'detached' });
  const arbo2 = await page.evaluate(async () => {
    const r = await navigator.storage.getDirectory();
    const d = await (await (await (await (await r.getDirectoryHandle('Compta-Compagnie')).getDirectoryHandle('2026')).getDirectoryHandle('À rembourser')).getDirectoryHandle('Tournée 2026')).getDirectoryHandle('Marie Dupont');
    const n = [];
    for await (const k of d.keys()) n.push(k);
    return n;
  });
  ok(arbo2.some((n) => n.endsWith('_2026-03-14_Frais-de-production_Coop_11.35CHF.jpg')) && !arbo2.some((n) => n.endsWith('_2026-03-14_Autres-frais_Coop_11.35CHF.jpg')), 'changement de catégorie → fichier renommé (même n° de pièce)');

  // 7b. Mémoire apprise + doublon : on réimporte le ticket Coop (reclassé en Décor)
  await page.goto(URL_APP + '#boite');
  await page.locator('input[type=file][multiple]').setInputFiles('samples/ticket-coop-fr.jpg');
  await page.waitForFunction(() => document.querySelectorAll('.fiche').length === 1 && !document.querySelector('.fiche.en-analyse'), null, { timeout: 120_000 });
  const fiche = page.locator('.fiche').first();
  const catApprise = await fiche.locator('fieldset.segments label.choisi').textContent();
  ok(catApprise === 'Frais de production', `catégorie apprise pour Coop : ${catApprise}`);
  ok(!(await fiche.locator('fieldset.segments.incertain').count()), 'catégorie apprise considérée comme sûre');
  ok(await fiche.getByText('Doublon possible').isVisible(), 'doublon signalé');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${SORTIE}/mobile.png`, fullPage: false });
  await page.setViewportSize({ width: 1280, height: 900 });
  page.once('dialog', (d) => d.accept());
  await fiche.getByRole('button', { name: 'Supprimer' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.fiche').length === 0);
  await page.goto(URL_APP + '#depenses');

  // 8. Export Excel
  const [dlXlsx] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Exporter en Excel' }).click()]);
  await dlXlsx.saveAs(`${SORTIE}/depenses.xlsx`);
  const xlsx = readFileSync(`${SORTIE}/depenses.xlsx`);
  ok(xlsx.subarray(0, 4).toString('hex') === '504b0304', 'export Excel (.xlsx) généré');
  const feuille = xlsx.toString('utf8');
  ok(/<c r="B2" s="2"><v>\d{5}<\/v><\/c>/.test(feuille), 'dates écrites comme vraies dates Excel');
  ok(feuille.includes('<col min="2" max="2" width="11"'), 'colonne Date assez large');
  ok(/<c r="A2" t="inlineStr" s="0"><is><t xml:space="preserve">2026-0\d\d<\/t>/.test(feuille), 'numéro de pièce en première colonne');

  // 9. Relevé PDF
  await page.goto(URL_APP + '#releves');
  await page.getByRole('button', { name: /Marie Dupont/ }).click();
  const [dlPdf] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Générer le relevé PDF' }).click()]);
  const cheminPdf = `${SORTIE}/${dlPdf.suggestedFilename()}`;
  await dlPdf.saveAs(cheminPdf);
  const doc = await PDFDocument.load(readFileSync(cheminPdf));
  ok(dlPdf.suggestedFilename() === 'NF-2026-001_Marie-Dupont.pdf', `relevé ${dlPdf.suggestedFilename()}`);
  ok(doc.getPageCount() >= 6, `relevé de ${doc.getPageCount()} pages (récapitulatif + annexes)`);
  await page.getByRole('button', { name: 'Marquer remboursé' }).click();
  await page.getByRole('button', { name: 'Confirmer' }).click();
  await page.getByText(/Remboursé le/).first().waitFor();
  ok(true, 'relevé marqué remboursé');
  const apresPaiement = await page.evaluate(async () => {
    const lister = async (dir, prefixe = '') => {
      const res = [];
      for await (const [nom, h] of dir.entries()) {
        if (h.kind === 'directory') res.push(...(await lister(h, `${prefixe}${nom}/`)));
        else res.push(`${prefixe}${nom}`);
      }
      return res;
    };
    const racine = await (await navigator.storage.getDirectory()).getDirectoryHandle('Compta-Compagnie');
    // attendre la fin du travail en arrière-plan (déplacements, registre, sauvegarde)
    for (let i = 0; i < 100; i++) {
      const tout = await lister(racine);
      const fini = !tout.some((p) => p.startsWith('2026/À rembourser/')) && tout.includes('2026/Registre 2026.xlsx');
      if (fini) return tout.sort();
      await new Promise((r) => setTimeout(r, 200));
    }
    return (await lister(racine)).sort();
  });
  console.log('Après remboursement :\n  ' + apresPaiement.join('\n  '));
  ok(apresPaiement.filter((p) => p.startsWith('2026/Remboursé/Tournée 2026/Marie Dupont/')).length >= 4, 'justificatifs déplacés dans 2026/Remboursé/');
  ok(!apresPaiement.some((p) => p.startsWith('2026/À rembourser/')), 'plus rien dans 2026/À rembourser/');
  ok(apresPaiement.includes('2026/Relevés/NF-2026-001_Marie-Dupont.pdf'), 'relevé archivé dans 2026/Relevés');
  ok(apresPaiement.includes('2026/Registre 2026.xlsx'), 'registre toujours présent après le paiement');
  // Réouverture de l'appli : sauvegarde automatique dans le dossier
  await page.reload();
  let sauvAuto = 0;
  for (let i = 0; i < 60 && !sauvAuto; i++) {
    sauvAuto = await page.evaluate(async () => {
      try {
        const r = await (await navigator.storage.getDirectory()).getDirectoryHandle('Compta-Compagnie');
        const d = await r.getDirectoryHandle('_Sauvegardes');
        for await (const [n, h] of d.entries()) if (/^Sauvegarde \d{4}-\d{2}-\d{2}\.zip$/.test(n)) return (await h.getFile()).size;
      } catch { /* pas encore */ }
      return 0;
    });
    if (!sauvAuto) await page.waitForTimeout(500);
  }
  ok(sauvAuto > 1000, `sauvegarde automatique à l'ouverture dans _Sauvegardes (${Math.round(sauvAuto / 1024)} Ko)`);

  // 10. Sauvegarde
  await page.goto(URL_APP + '#reglages');
  const [dlSauv] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Télécharger une sauvegarde' }).click()]);
  await dlSauv.saveAs(`${SORTIE}/sauvegarde.zip`);
  const zipSauv = readFileSync(`${SORTIE}/sauvegarde.zip`);
  const debutJson = zipSauv.indexOf('{"format":"notes-de-frais/sauvegarde"');
  const sauv = JSON.parse(zipSauv.subarray(debutJson, zipSauv.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), debutJson)).toString('utf8'));
  ok(sauv.tables.depenses.length === 5 && sauv.tables.depenses[0].fichier.blob.__fichier?.startsWith('fichiers/'), 'sauvegarde .zip avec justificatifs');

  // Restauration dans un profil vierge
  const ctx2 = await nav.newContext({ acceptDownloads: true });
  const p2 = await ctx2.newPage();
  await p2.goto(URL_APP + '#reglages');
  p2.on('dialog', (d) => d.accept());
  await p2.locator('input[type=file][accept*=zip]').setInputFiles(`${SORTIE}/sauvegarde.zip`);
  await p2.getByText('Sauvegarde restaurée (5 dépenses)').waitFor();
  await p2.goto(URL_APP + '#depenses');
  await p2.locator('tbody tr').first().waitFor({ timeout: 10_000 }).catch(() => {});
  const nLignes = await p2.locator('tbody tr').count();
  ok(nLignes === 5, `restauration dans un navigateur vierge : ${nLignes} dépenses`);
  ok(await p2.getByText(/justificatifs? attend/).isVisible(), 'après restauration : invitation à rechoisir le dossier');
  await ctx2.close();

  await page.goto(URL_APP + '#comptabilite');
  await page.getByText('Contrôles').first().waitFor();
  await page.screenshot({ path: `${SORTIE}/comptabilite.png`, fullPage: true });
  await page.goto(URL_APP + '#reglages');
  await page.screenshot({ path: `${SORTIE}/reglages.png`, fullPage: true });

  ok(!erreurs.length, `aucune erreur JavaScript${erreurs.length ? ' : ' + erreurs.join(' | ') : ''}`);
  writeFileSync(`${SORTIE}/lus.json`, JSON.stringify(lus, null, 2));
} catch (e) {
  console.error(e);
  await page.screenshot({ path: `${SORTIE}/erreur.png`, fullPage: true }).catch(() => {});
  if (erreurs.length) console.error('Erreurs page :', erreurs);
  process.exitCode = 1;
} finally {
  await nav.close();
  fin(process.exitCode ?? 0);
}
