// Parcours complet « comme un vrai utilisateur », avec le dossier de rangement recopié sur le disque
// (parcours/) pour pouvoir l'ouvrir dans l'Explorateur.
//   Partie A : compagnie neuve → import → validation → relevés → fichier de paiement e-banking →
//              un remboursement payé → contrôles et dossier pour le comptable.
//   Partie B : données d'une ancienne version (catégories détaillées, rangement Projet/Catégorie,
//              faux fournisseur « Adresse Numéro de TVA IBAN Contact ») → migrations au démarrage.
// Prérequis : npm run build
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const URL_APP = 'http://localhost:4173/';
const RACINE = 'parcours';
rmSync(RACINE, { recursive: true, force: true });
for (const d of ['justificatifs', 'captures', 'exports']) mkdirSync(join(RACINE, d), { recursive: true });

const ok = (c, m) => { console.log(`${c ? '✔' : '✘'} ${m}`); if (!c) process.exitCode = 1; };
const titre = (t) => console.log(`\n━━━ ${t} ━━━`);

// ------------------------------------------------------------------ justificatifs fictifs
async function pdf(nom, lignes) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const f = await doc.embedFont(StandardFonts.Helvetica);
  const b = await doc.embedFont(StandardFonts.HelveticaBold);
  let y = 790;
  for (const l of lignes) {
    const [g, d, gras] = Array.isArray(l) ? l : [l];
    const police = gras ? b : f;
    page.drawText(g, { x: 50, y, size: 11, font: police });
    if (d) page.drawText(d, { x: 545 - police.widthOfTextAtSize(d, 11), y, size: 11, font: police });
    y -= 18;
  }
  const chemin = join(RACINE, 'justificatifs', nom);
  writeFileSync(chemin, await doc.save());
  return chemin;
}

const J = {
  peage: await pdf('peage-area.pdf', [
    'Adresse   Numéro de TVA   IBAN   Contact',
    ['AREA Autoroutes Rhône-Alpes', '', true],
    '260 avenue Jean Monnet, 69500 Bron',
    'Gare de péage de Chambéry',
    'Date : 04/05/2026   Heure : 08:12',
    'Classe 1',
    ['Montant TTC', '10,90 EUR', true],
    ['dont TVA 20 %', '1,82 EUR'],
  ]),
  sncf: await pdf('billet-sncf.pdf', [
    ['SNCF Connect', '', true],
    'E-billet - Aller simple',
    'Lyon Part-Dieu > Genève Cornavin',
    'Date du voyage : 02/05/2026',
    '1 passager, 2de classe',
    ['Prix total', '90,00 EUR', true],
  ]),
  bricolage: await pdf('hornbach.pdf', [
    ['HORNBACH Baumarkt (Schweiz) AG', '', true],
    'Rue de Lausanne 10, 1950 Sion',
    'Datum: 12.05.2026',
    ['Dachlatte 24x48 mm, 10 Stk.', '39.90'],
    ['Holzleim 750 g', '24.90'],
    ['Total CHF', '64.80', true],
    ['MWST 8.1%  64.80', '4.86'],
  ]),
  hotel: await pdf('hotel-du-lac.pdf', [
    ['Hôtel du Lac', '', true],
    'Quai du Mont-Blanc 2, 1201 Genève',
    'Facture n° 8812',
    'Genève, le 20 avril 2026',
    ['2 nuitées, chambre double', '240.00'],
    ['Total TTC', 'CHF 240.00', true],
    ['TVA hébergement 3.8 %', '8.79'],
  ]),
  restaurant: await pdf('brasserie.pdf', [
    ['Brasserie Le Lyonnais', '', true],
    '12 rue de la République, 69002 Lyon',
    'Le 21/04/2026  20:45   Table 7',
    ['3 menus du jour', '42,00'],
    ['Eau minérale', '4,50'],
    ['Total', '46,50 EUR', true],
  ]),
  tissu: await pdf('tissus.pdf', [
    ['Tissus Mondial SA', '', true],
    'Route de Genève 50, 1004 Lausanne',
    'Facture du 22.04.2026',
    ['Velours rouge, 6 m', '138.00'],
    ['Total à payer', 'CHF 138.00', true],
  ]),
};

// ------------------------------------------------------------------ navigateur
const serveur = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { shell: true, stdio: 'ignore' });
for (let i = 0; i < 60; i++) {
  try { if ((await fetch(URL_APP)).ok) break; } catch { /* attente */ }
  await new Promise((r) => setTimeout(r, 500));
}
const nav = await chromium.launch();

/** Simule « Choisir le dossier » avec le système de fichiers privé du navigateur. */
async function brancherDossier(page, nom) {
  await page.evaluate(async (nom) => {
    const racine = await navigator.storage.getDirectory();
    const dossier = await racine.getDirectoryHandle(nom, { create: true });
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
  }, nom);
}

/** Arborescence du dossier (chemins relatifs). */
const arborescence = (page, nom) =>
  page.evaluate(async (nom) => {
    const lister = async (dir, p = '') => {
      const res = [];
      for await (const [n, h] of dir.entries()) res.push(...(h.kind === 'directory' ? await lister(h, `${p}${n}/`) : [`${p}${n}`]));
      return res;
    };
    return (await lister(await (await navigator.storage.getDirectory()).getDirectoryHandle(nom))).sort();
  }, nom);

/** Recopie le dossier simulé sur le disque. */
async function copierSurDisque(page, nom, dest) {
  const fichiers = await page.evaluate(async (nom) => {
    const res = [];
    const lire = async (dir, p = '') => {
      for await (const [n, h] of dir.entries()) {
        if (h.kind === 'directory') await lire(h, `${p}${n}/`);
        else {
          const o = new Uint8Array(await (await h.getFile()).arrayBuffer());
          let s = '';
          for (let i = 0; i < o.length; i += 0x8000) s += String.fromCharCode(...o.subarray(i, i + 0x8000));
          res.push([`${p}${n}`, btoa(s)]);
        }
      }
    };
    await lire(await (await navigator.storage.getDirectory()).getDirectoryHandle(nom));
    return res;
  }, nom);
  rmSync(dest, { recursive: true, force: true });
  for (const [chemin, b64] of fichiers) {
    mkdirSync(dirname(join(dest, chemin)), { recursive: true });
    writeFileSync(join(dest, chemin), Buffer.from(b64, 'base64'));
  }
}

/** Décompresse un zip « stored » (ceux de l'appli) dans un dossier ; renvoie la liste des fichiers. */
function extraireZip(octets, dest) {
  const v = new DataView(octets.buffer, octets.byteOffset, octets.byteLength);
  let finCd = octets.length - 22;
  while (finCd >= 0 && v.getUint32(finCd, true) !== 0x06054b50) finCd--;
  let pos = v.getUint32(finCd + 16, true);
  const noms = [];
  for (let k = 0; k < v.getUint16(finCd + 10, true); k++) {
    const taille = v.getUint32(pos + 20, true), ln = v.getUint16(pos + 28, true);
    const lx = v.getUint16(pos + 30, true), lc = v.getUint16(pos + 32, true), local = v.getUint32(pos + 42, true);
    const nom = new TextDecoder().decode(octets.subarray(pos + 46, pos + 46 + ln));
    const deb = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    mkdirSync(dirname(join(dest, nom)), { recursive: true });
    writeFileSync(join(dest, nom), octets.subarray(deb, deb + taille));
    noms.push(nom);
    pos += 46 + ln + lx + lc;
  }
  return noms.sort();
}

/** Toutes les requêtes qui quittent l'ordinateur (autre chose que localhost). */
const sortantes = [];
function surveillerReseau(ctx, etiquette) {
  ctx.on('request', (r) => {
    const u = new URL(r.url());
    if (!/^https?:$/.test(u.protocol) || ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return;
    sortantes.push({ etiquette, methode: r.method(), url: r.url(), corps: r.postData() ?? '' });
  });
}
/** Seule sortie admise : la liste publique des taux BCE d'une année, sans aucune donnée de la compagnie. */
const SORTIE_ADMISE = /^https:\/\/api\.frankfurter\.dev\/v1\/\d{4}-01-01\.\.\?from=(EUR|GBP|USD)&to=CHF$/;

const afficher = (liste) => console.log('  ' + (liste.length ? liste.join('\n  ') : '(vide)'));

/** Attend que le dossier se stabilise (rangement en arrière-plan). */
async function attendreDossier(page, nom, condition) {
  let t = [];
  for (let i = 0; i < 75; i++) {
    t = await arborescence(page, nom);
    if (condition(t)) return t;
    await new Promise((r) => setTimeout(r, 200));
  }
  return t;
}

let page;
try {
  // ================================================================= PARTIE A
  titre('A1. Première ouverture, réglages de la compagnie');
  const ctx = await nav.newContext({ acceptDownloads: true, locale: 'fr-CH', viewport: { width: 1280, height: 900 } });
  surveillerReseau(ctx, 'A');
  page = await ctx.newPage();
  page.on('dialog', (d) => d.accept());
  page.on('console', (m) => m.type() === 'error' && console.log(`  [erreur de la page] ${m.text()}`));
  await page.goto(URL_APP);
  await brancherDossier(page, 'Compta-Compagnie');
  await page.goto(URL_APP + '#reglages');
  await page.getByLabel('Nom', { exact: true }).fill('Compagnie du Petit Théâtre');
  await page.getByLabel('IBAN du compte de la compagnie').fill('CH66 0076 2011 6238 5295 8');
  await page.getByRole('button', { name: 'Enregistrer' }).first().click();
  await page.getByText('accès autorisé ✓').waitFor();
  ok(true, 'compagnie « Compagnie du Petit Théâtre » avec son IBAN, dossier « Compta-Compagnie » choisi');
  ok(!(await page.getByLabel(/La compagnie récupère la TVA/).isChecked()), 'TVA désactivée par défaut');
  ok(await page.getByLabel('Taux officiel BCE (recommandé)').isChecked(), 'taux de change : BCE exact par défaut');

  const membresUI = page.locator('#membres');
  for (const [nom, iban, adresse] of [['Camille Rossier', 'CH93 0076 2011 6238 5295 7', 'Rue des Artistes 3\n1205 Genève'], ['Noé Favre', 'CH56 0483 5012 3456 7800 9', '']]) {
    await membresUI.getByRole('button', { name: 'Ajouter un membre' }).click();
    await membresUI.getByLabel('Nom et prénom').fill(nom);
    await membresUI.getByLabel('IBAN (pour le remboursement)').fill(iban);
    if (adresse) await membresUI.getByLabel('Adresse (facultatif)').fill(adresse);
    await membresUI.getByRole('button', { name: 'Enregistrer' }).click();
  }
  const projetsUI = page.locator('#projets');
  for (const p of ['Le Songe', 'Tournée 2026']) {
    await projetsUI.getByRole('button', { name: 'Ajouter un projet' }).click();
    await projetsUI.getByLabel('Nom du projet').fill(p);
    await projetsUI.getByRole('button', { name: 'Enregistrer' }).click();
  }
  ok(true, 'membres Camille Rossier et Noé Favre, projets Le Songe et Tournée 2026 (tout dans Réglages)');
  await page.screenshot({ path: join(RACINE, 'captures', '0-reglages.png'), fullPage: true });

  titre('A2. Import des justificatifs');
  const importer = async (membre, projet, fichiers) => {
    await page.goto(URL_APP + '#boite');
    await page.getByLabel('Payé par').selectOption({ label: membre });
    await page.getByLabel('Projet / spectacle').first().selectOption({ label: projet });
    const avant = await page.locator('.fiche').count();
    await page.locator('input[type=file][multiple]').setInputFiles(fichiers);
    await page.waitForFunction(
      (n) => document.querySelectorAll('.fiche').length === n && !document.querySelector('.fiche.en-analyse'),
      avant + fichiers.length, { timeout: 180_000 },
    );
  };
  await importer('Camille Rossier', 'Le Songe', [J.peage, J.sncf, J.bricolage]);
  await importer('Noé Favre', 'Tournée 2026', [J.hotel, J.restaurant, J.tissu]);
  await page.screenshot({ path: join(RACINE, 'captures', '1-boite-de-reception.png'), fullPage: true });

  const lus = await page.$$eval('.fiche', (fiches) =>
    fiches.map((f) => {
      const val = (lib) => {
        const l = [...f.querySelectorAll('label')].find((x) => x.textContent.trim().startsWith(lib));
        const el = l?.querySelector('input,select');
        return el?.tagName === 'SELECT' ? el.selectedOptions[0]?.textContent : el?.value;
      };
      return {
        fichier: f.querySelector('.vignette-nom')?.textContent,
        fournisseur: val('Fournisseur'), date: val('Date'),
        montant: val('Montant'), devise: val('Devise'), taux: val('Taux :') ?? '',
        categorie: f.querySelector('fieldset.segments label.choisi')?.textContent,
        aide: f.querySelector('p.discret.large')?.textContent?.slice(0, 60) ?? '',
        aVerifier: [...f.querySelectorAll('.incertain')].map((l) => (l.querySelector('legend') ?? l.childNodes[0]).textContent.trim()).join(', '),
      };
    }),
  );
  console.table(lus.map(({ aide, ...r }) => r));
  const par = Object.fromEntries(lus.map((l) => [l.fichier, l]));
  ok(par['peage-area.pdf'].fournisseur?.startsWith('AREA'), `péage : fournisseur « ${par['peage-area.pdf'].fournisseur} » (et pas la ligne Adresse/TVA/IBAN)`);
  ok(par['peage-area.pdf'].devise === 'EUR' && par['billet-sncf.pdf'].devise === 'EUR' && par['brasserie.pdf'].devise === 'EUR', 'EUR reconnu sur les 3 justificatifs français');
  for (const f of ['peage-area.pdf', 'billet-sncf.pdf', 'brasserie.pdf']) {
    console.log(`  ${f} : ${par[f].aide}…`);
    ok(/BCE/.test(par[f].aide), `${f} : taux officiel BCE ${par[f].taux} récupéré tout seul`);
  }
  const attenduCat = { 'peage-area.pdf': 'Autres frais', 'billet-sncf.pdf': 'Autres frais', 'hornbach.pdf': 'Frais de production',
    'hotel-du-lac.pdf': 'Autres frais', 'brasserie.pdf': 'Autres frais', 'tissus.pdf': 'Frais de production' };
  for (const [f, c] of Object.entries(attenduCat)) ok(par[f].categorie === c, `${f} → ${par[f].categorie}`);
  ok(!(await page.getByLabel('Taux TVA %').count()), 'aucun champ TVA affiché');
  const jaunes = lus.reduce((n, l) => n + (l.aVerifier ? l.aVerifier.split(', ').length : 0), 0);
  console.log(`  champs en jaune : ${jaunes} (sur 6 fiches)`);

  titre('A3. Vérification et validation');
  const boutonTout = page.getByRole('button', { name: /^Valider les \d+ fiches? sans doute$/ });
  if (await boutonTout.count()) {
    const libelle = await boutonTout.textContent();
    await boutonTout.click();
    await page.getByText(/validées? et rangées?\./).waitFor();
    ok(true, `« ${libelle} » : validées d'un clic`);
  } else ok(false, 'aucune fiche validable d’un clic');
  for (let i = 0; i < 12; i++) {
    const fiche = page.locator('.fiche').first();
    if (!(await fiche.count())) break;
    const nom = await fiche.locator('.vignette-nom').textContent();
    const choisie = await fiche.locator('fieldset.segments label.choisi').textContent().catch(() => '');
    if (choisie !== attenduCat[nom]) await fiche.locator('fieldset.segments label', { hasText: attenduCat[nom] }).click();
    await fiche.getByRole('button', { name: 'Valider et ranger' }).click();
    await page.waitForFunction((n) => ![...document.querySelectorAll('.vignette-nom')].some((e) => e.textContent === n), nom);
  }
  ok((await page.locator('.fiche').count()) === 0, '6 justificatifs validés');
  let arbre = await attendreDossier(page, 'Compta-Compagnie', (t) => t.filter((p) => p.includes('/À rembourser/')).length >= 6 && t.includes('2026/Registre 2026.xlsx'));
  console.log('\n📁 Compta-Compagnie après validation :');
  afficher(arbre);
  await copierSurDisque(page, 'Compta-Compagnie', join(RACINE, '1-apres-validation', 'Compta-Compagnie'));
  ok(arbre.filter((p) => /^2026\/À rembourser\/Le Songe\/Camille Rossier\/2026-\d{3}_/.test(p)).length === 3, '3 pièces numérotées dans 2026/À rembourser/Le Songe/Camille Rossier');
  ok(arbre.filter((p) => /^2026\/À rembourser\/Tournée 2026\/Noé Favre\/2026-\d{3}_/.test(p)).length === 3, '3 pièces numérotées dans 2026/À rembourser/Tournée 2026/Noé Favre');
  ok(arbre.includes('2026/Registre 2026.xlsx'), 'registre 2026 tenu à jour dans le dossier');

  titre('A4. Remboursements : relevés, puis fichier de paiement pour Camille seulement');
  await page.goto(URL_APP + '#remboursements');
  for (const membre of ['Camille Rossier', 'Noé Favre']) {
    await page.getByRole('button', { name: new RegExp(membre) }).first().click();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Générer le relevé PDF' }).click()]);
    await dl.saveAs(join(RACINE, 'exports', dl.suggestedFilename()));
    ok(true, `relevé ${dl.suggestedFilename()}`);
  }
  // Noé sera payée plus tard : on la décoche
  await page.getByLabel('Payer NF-2026-002').uncheck();
  const bouton = page.getByRole('button', { name: /^Créer le fichier de paiement/ });
  console.log(`  ${await bouton.textContent()}`);
  await page.screenshot({ path: join(RACINE, 'captures', '2-remboursements.png'), fullPage: true });
  const [dlPain] = await Promise.all([page.waitForEvent('download'), bouton.click()]);
  const cheminPain = join(RACINE, 'exports', dlPain.suggestedFilename());
  await dlPain.saveAs(cheminPain);
  const xml = readFileSync(cheminPain, 'utf8');
  ok(/<NbOfTxs>1<\/NbOfTxs><CtrlSum>157\.51<\/CtrlSum>/.test(xml) && xml.includes('<IBAN>CH9300762011623852957</IBAN>'), `fichier de paiement ${dlPain.suggestedFilename()} : 1 virement de CHF 157.51 à Camille`);
  ok(xml.includes('<TwnNm>Genève</TwnNm><Ctry>CH</Ctry>'), 'adresse de Camille structurée (exigence SIX)');
  await page.getByRole('button', { name: /Le paiement est validé dans l'e-banking/ }).click();
  await page.getByText(/1 relevé marqué comme remboursé/).waitFor();
  arbre = await attendreDossier(page, 'Compta-Compagnie', (t) => !t.some((p) => p.startsWith('2026/À rembourser/Le Songe/')) && t.some((p) => p.startsWith('2026/Paiements/')));
  console.log('\n📁 Compta-Compagnie après paiement de Camille :');
  afficher(arbre);
  await copierSurDisque(page, 'Compta-Compagnie', join(RACINE, '2-apres-paiement-camille', 'Compta-Compagnie'));
  ok(arbre.filter((p) => p.startsWith('2026/Remboursé/Le Songe/Camille Rossier/')).length === 3, 'Camille : 3 pièces passées dans 2026/Remboursé/');
  ok(arbre.filter((p) => p.startsWith('2026/À rembourser/Tournée 2026/Noé Favre/')).length === 3, 'Noé : toujours dans 2026/À rembourser/');
  ok(arbre.filter((p) => p.startsWith('2026/Relevés/')).length === 2, '2 relevés dans 2026/Relevés/');
  ok(arbre.filter((p) => p.startsWith('2026/Paiements/')).length === 1, 'fichier de paiement gardé dans 2026/Paiements/');
  await page.screenshot({ path: join(RACINE, 'captures', '3-remboursements-apres-paiement.png'), fullPage: true });

  titre('A5. Comptabilité : contrôles et dossier pour le comptable');
  await page.goto(URL_APP + '#comptabilite');
  await page.getByText('Contrôles').first().waitFor();
  const controles = await page.$$eval('.controles li', (l) => l.map((x) => `${x.className === 'ok' ? '✓' : x.className === 'attention' ? '!' : 'i'} ${x.querySelector('strong').textContent}`));
  console.log('  ' + controles.join('\n  '));
  ok(controles.some((c) => /1 relevé émis mais pas encore payé : CHF 420\.65/.test(c)), 'contrôle : le relevé de Noé reste à payer');
  ok(controles.some((c) => /Numérotation continue de 2026-001 à 2026-006/.test(c)), 'contrôle : numérotation continue');
  await page.screenshot({ path: join(RACINE, 'captures', '4-comptabilite.png'), fullPage: true });
  const [dlCompta] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Télécharger le dossier 2026 pour le comptable/ }).click()]);
  const cheminZip = join(RACINE, 'exports', dlCompta.suggestedFilename());
  await dlCompta.saveAs(cheminZip);
  const contenu = extraireZip(readFileSync(cheminZip), join(RACINE, '3-dossier-pour-le-comptable'));
  console.log('  ' + contenu.join('\n  '));
  ok(contenu.includes('Registre 2026.xlsx') && contenu.includes('Lisez-moi.txt'), `${dlCompta.suggestedFilename()} : registre et lisez-moi`);
  ok(contenu.filter((n) => n.startsWith('Pièces/2026-')).length === 6, '6 pièces numérotées');
  ok(contenu.filter((n) => n.startsWith('Relevés/NF-2026-')).length === 2, '2 relevés');

  await page.goto(URL_APP + '#depenses');
  const [dlX] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Exporter en Excel' }).click()]);
  await dlX.saveAs(join(RACINE, 'exports', dlX.suggestedFilename()));
  await page.screenshot({ path: join(RACINE, 'captures', '5-depenses.png'), fullPage: true });
  await page.locator('tr.cliquable').first().click();
  await page.screenshot({ path: join(RACINE, 'captures', '6-fiche.png') });
  await ctx.close();

  // ================================================================= PARTIE B
  titre('B1. Données d’une ancienne version (comme les tiennes)');
  const ctxB = await nav.newContext({ locale: 'fr-CH', viewport: { width: 1280, height: 900 } });
  surveillerReseau(ctxB, 'A');
  page = await ctxB.newPage();
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log(`  [page] ${m.text()}`));
  await page.goto(URL_APP);
  await page.waitForTimeout(1500); // laisser la base se créer
  await brancherDossier(page, 'Ancien-Dossier');
  const pdfVide = (await PDFDocument.create().then(async (d) => { d.addPage(); return d.save(); }));
  await page.evaluate(async (pdfOctets) => {
    const blob = () => new Blob([new Uint8Array(pdfOctets)], { type: 'application/pdf' });
    const ancien = [
      { id: 1, chemin: ['Le Songe', 'Transport', '2025-05-06_Adresse-Numéro-de-TVA-IBAN-Contact_Camille-rossier_1.83EUR.pdf'],
        fournisseur: 'Adresse Numéro de TVA IBAN Contact', date: '2025-05-06', montant: 1.83, devise: 'EUR', categorieId: 1, statut: 'a_rembourser',
        texte: 'Adresse Numéro de TVA IBAN Contact\nAPRR Autoroutes Paris-Rhin-Rhône\nPéage de Beaune\n06/05/2025\nMontant TTC 1,83 EUR' },
      { id: 2, chemin: ['Le Songe', 'Décor', '2025-03-12_Hornbach_Camille-rossier_64.80CHF.pdf'],
        fournisseur: 'Hornbach', date: '2025-03-12', montant: 64.8, devise: 'CHF', categorieId: 4, statut: 'rembourse', releveId: 1, texte: 'HORNBACH\nTotal CHF 64.80' },
      { id: 3, chemin: ['Le Songe', 'Transport', '2025-03-02_SNCF_Camille-rossier_90.00EUR.pdf'],
        fournisseur: 'SNCF', date: '2025-03-02', montant: 90, devise: 'EUR', categorieId: 1, statut: 'a_rembourser', texte: 'SNCF Connect\nPrix total 90,00 EUR' },
    ];
    // fichiers à l'ancien emplacement (dont un relevé dans _Relevés)
    let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Ancien-Dossier');
    for (const d of [...ancien, { chemin: ['_Relevés', 'NF-2025-001_Camille-rossier.pdf'] }]) {
      let sous = dir;
      for (const s of d.chemin.slice(0, -1)) sous = await sous.getDirectoryHandle(s, { create: true });
      const w = await (await sous.getFileHandle(d.chemin.at(-1), { create: true })).createWritable();
      await w.write(blob());
      await w.close();
    }
    const db = await new Promise((ok, ko) => { const r = indexedDB.open('notes-de-frais'); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
    const tx = db.transaction(['categories', 'depenses', 'membres', 'projets', 'releves', 'fournisseurs', 'parametres'], 'readwrite');
    const st = (n) => tx.objectStore(n);
    st('categories').clear();
    ['Transport', 'Hébergement', 'Repas', 'Décor', 'Costumes', 'Technique', 'Communication', 'Divers']
      .forEach((nom, i) => st('categories').put({ id: i + 1, nom, motsCles: [] }));
    st('membres').put({ id: 1, nom: 'Camille rossier', iban: 'CH9300762011623852957', actif: true });
    st('projets').put({ id: 1, nom: 'Le Songe', saison: '', actif: true });
    st('releves').put({ id: 1, numero: 'NF-2025-001', membreId: 1, date: '2025-03-20', depenseIds: [2], total: 64.8, dateRemboursement: '2025-04-01' });
    st('fournisseurs').put({ cle: 'adresse numero de tva iban contact', nom: 'Adresse Numéro de TVA IBAN Contact', categorieId: 1 });
    st('parametres').put({ cle: 'config', valeur: { nomCompagnie: 'Compagnie du Petit Théâtre', adresseCompagnie: '', emailCompagnie: '', prochainNumero: 2, anneeNumero: 2025, derniersTaux: { EUR: 0.94 } } });
    for (const d of ancien) {
      const taux = d.devise === 'CHF' ? 1 : 0.94;
      st('depenses').put({
        id: d.id, membreId: 1, projetId: 1, categorieId: d.categorieId, fournisseur: d.fournisseur, date: d.date, description: '',
        devise: d.devise, montantOrigine: d.montant, tauxChange: taux, montantTTC: Math.round(d.montant * taux * 100) / 100,
        fichier: { blob: blob(), nom: d.chemin.at(-1), type: 'application/pdf' }, texteOCR: d.texte, analyse: 'ok', incertains: [],
        statut: d.statut, rangement: 'range', cheminRange: d.chemin, releveId: d.releveId, creeLe: Date.now(),
      });
    }
    await new Promise((ok) => (tx.oncomplete = ok));
    db.close();
  }, [...pdfVide]);
  console.log('📁 Ancien-Dossier avant mise à jour :');
  afficher(await arborescence(page, 'Ancien-Dossier'));

  titre('B2. Ouverture de la nouvelle version');
  await page.reload();
  arbre = await attendreDossier(page, 'Ancien-Dossier', (t) =>
    !t.some((p) => p.startsWith('Le Songe/') || p.startsWith('_Relevés/')) &&
    t.includes('2025/Relevés/NF-2025-001_Camille-rossier.pdf') && t.includes('2025/Registre 2025.xlsx') && t.some((p) => p.startsWith('_Sauvegardes/')));
  console.log('📁 Ancien-Dossier après mise à jour :');
  afficher(arbre);
  await copierSurDisque(page, 'Ancien-Dossier', join(RACINE, '4-mise-a-jour-ancien-dossier', 'Ancien-Dossier'));
  const etat = await page.evaluate(async () => {
    const db = await new Promise((ok) => { const r = indexedDB.open('notes-de-frais'); r.onsuccess = () => ok(r.result); });
    const tout = (n) => new Promise((ok) => { const r = db.transaction(n).objectStore(n).getAll(); r.onsuccess = () => ok(r.result); });
    const [cats, deps, fourn] = [await tout('categories'), await tout('depenses'), await tout('fournisseurs')];
    db.close();
    return { cats: cats.map((c) => c.nom), deps: deps.map((d) => ({ id: d.id, piece: d.piece, fournisseur: d.fournisseur, cat: cats.find((c) => c.id === d.categorieId)?.nom })), fourn: fourn.map((f) => f.nom) };
  });
  console.table(etat.deps);
  ok(etat.cats.join(' / ') === 'Frais de production / Autres frais', `catégories : ${etat.cats.join(' / ')}`);
  ok(!etat.deps.find((d) => d.id === 1).fournisseur.includes('Adresse'), `faux fournisseur corrigé → « ${etat.deps.find((d) => d.id === 1).fournisseur} »`);
  ok(!etat.fourn.some((n) => n.includes('Adresse')), 'catégorie apprise pour le faux nom oubliée');
  ok(etat.deps.map((d) => d.piece).sort().join() === '2025-001,2025-002,2025-003', 'pièces numérotées 2025-001 à 2025-003 dans l’ordre des dates');
  ok(arbre.includes('2025/Remboursé/Le Songe/Camille rossier/2025-002_2025-03-12_Frais-de-production_Hornbach_64.80CHF.pdf'), 'Hornbach (déjà payé) → 2025/Remboursé/, pièce 2025-002');
  ok(arbre.filter((p) => p.startsWith('2025/À rembourser/Le Songe/Camille rossier/') && p.includes('Autres-frais')).length === 2, 'péage et SNCF → 2025/À rembourser/, Autres frais');
  ok(!arbre.some((p) => p.startsWith('Le Songe/')), 'ancien dossier Le Songe/Transport, Le Songe/Décor supprimé');
  ok(!arbre.some((p) => p.startsWith('_Relevés/')) && arbre.includes('2025/Relevés/NF-2025-001_Camille-rossier.pdf'), 'relevé déplacé de _Relevés vers 2025/Relevés');
  ok(arbre.includes('2025/Registre 2025.xlsx'), 'registre 2025 créé');
  ok(arbre.some((p) => p.startsWith('_Sauvegardes/')), 'sauvegarde automatique à l’ouverture');
  ok(!arbre.some((p) => p.includes('Adresse')) && arbre.some((p) => p.includes('APRR')), 'fichier renommé avec le fournisseur corrigé');
  await ctxB.close();

  // ================================================================= PARTIE C
  titre('C. Ce qui sort de l’ordinateur');
  const a = sortantes.filter((x) => x.etiquette === 'A');
  const uniques = [...new Set(a.map((x) => `${x.methode} ${x.url}`))];
  console.log(`  Pendant les parties A et B (import, lecture, validation, relevés, paiement, comptabilité, sauvegardes, mise à jour) : ${a.length} requête(s) vers internet`);
  console.log('  ' + (uniques.join('\n  ') || '(aucune)'));
  ok(a.every((x) => x.methode === 'GET' && !x.corps && SORTIE_ADMISE.test(x.url)), 'seule sortie : la liste publique des taux BCE d’une année (aucun montant, nom, date de dépense, fichier)');
  const texteSortant = a.map((x) => x.url + x.corps).join(' ');
  for (const secret of ['Camille', 'Noé', 'CH93', 'CH56', 'CH66', 'AREA', 'Hornbach', '2026-05-04', '10.9', '157.51', 'Le Songe']) {
    ok(!texteSortant.includes(secret) && !texteSortant.includes(encodeURIComponent(secret)), `« ${secret} » n'est jamais envoyé`);
  }

  // Connexion coupée dans Réglages : plus rien ne doit sortir
  const ctxC = await nav.newContext({ locale: 'fr-CH', viewport: { width: 1280, height: 900 } });
  surveillerReseau(ctxC, 'C');
  page = await ctxC.newPage();
  page.on('dialog', (d) => d.accept());
  await page.goto(URL_APP + '#reglages');
  await page.getByLabel('Télécharger les taux officiels par internet').uncheck();
  await page.waitForTimeout(300);
  const avantCoupure = sortantes.length; // la toute première ouverture (réglage par défaut) a pu télécharger les taux
  await page.reload(); // nouvelle ouverture avec la connexion coupée
  await page.goto(URL_APP + '#reglages');
  const membresC = page.locator('#membres');
  await membresC.getByRole('button', { name: 'Ajouter un membre' }).click();
  await membresC.getByLabel('Nom et prénom').fill('Test');
  await membresC.getByRole('button', { name: 'Enregistrer' }).click();
  const projetsC = page.locator('#projets');
  await projetsC.getByRole('button', { name: 'Ajouter un projet' }).click();
  await projetsC.getByLabel('Nom du projet').fill('Test');
  await projetsC.getByRole('button', { name: 'Enregistrer' }).click();
  await page.goto(URL_APP + '#boite');
  await page.getByLabel('Payé par').selectOption({ label: 'Test' });
  await page.getByLabel('Projet / spectacle').first().selectOption({ label: 'Test' });
  await page.locator('input[type=file][multiple]').setInputFiles([J.restaurant]); // facture en EUR
  await page.waitForFunction(() => document.querySelectorAll('.fiche').length === 1 && !document.querySelector('.fiche.en-analyse'), null, { timeout: 120_000 });
  const aide = await page.locator('.fiche p.discret.large').textContent();
  console.log(`  facture en EUR, connexion coupée : « ${aide.trim().slice(0, 90)}… »`);
  const c = sortantes.slice(avantCoupure).filter((x) => x.etiquette === 'C');
  ok(c.length === 0, `connexion coupée dans Réglages : ${c.length} requête vers internet${c.length ? ' : ' + c.map((x) => x.url).join(', ') : ''}`);
  await ctxC.close();
} catch (e) {
  console.error(e);
  await page?.screenshot({ path: join(RACINE, 'captures', 'erreur.png'), fullPage: true }).catch(() => {});
  process.exitCode = 1;
} finally {
  await nav.close();
  serveur.kill();
  process.exit(process.exitCode ?? 0);
}
