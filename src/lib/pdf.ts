/** Relevé de frais PDF par membre, justificatifs en annexe. */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { Categorie, Config, Depense, Membre, Projet, Releve } from '../db';
import { formatIban } from './iban';
import { formatDate, formatMontant } from './money';
import { imageEnJpeg, pdfEnImages } from './ocr';

const A4: [number, number] = [595.28, 841.89];
const MARGE = 48;
const ENCRE = rgb(0.13, 0.12, 0.12);
const GRIS = rgb(0.45, 0.43, 0.42);
const ACCENT = rgb(0.12, 0.37, 0.66);
const FILET = rgb(0.81, 0.84, 0.87);

/** Helvetica (WinAnsi) ne connaît pas tous les caractères : on remplace l'inconnu. */
function sur(texte: string, police: PDFFont): string {
  let r = '';
  for (const c of texte.normalize('NFC')) {
    try {
      police.encodeText(c);
      r += c;
    } catch {
      const sansAccent = c.normalize('NFD').replace(/[̀-ͯ]/g, '');
      try {
        police.encodeText(sansAccent);
        r += sansAccent;
      } catch {
        r += '?';
      }
    }
  }
  return r;
}

function couper(texte: string, police: PDFFont, taille: number, largeur: number): string {
  let t = sur(texte, police);
  if (police.widthOfTextAtSize(t, taille) <= largeur) return t;
  while (t.length > 1 && police.widthOfTextAtSize(t + '…', taille) > largeur) t = t.slice(0, -1);
  return t + '…';
}

export interface DonneesReleve {
  releve: Releve;
  membre: Membre;
  depenses: Depense[];
  projets: Map<number, Projet>;
  categories: Map<number, Categorie>;
  config: Config;
  avecAnnexes?: boolean;
}

export async function genererRelevePdf(d: DonneesReleve): Promise<Blob> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Relevé de frais ${d.releve.numero}`);
  pdf.setAuthor(d.config.nomCompagnie);
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const gras = await pdf.embedFont(StandardFonts.HelveticaBold);

  let page: PDFPage = pdf.addPage(A4);
  let y = A4[1] - MARGE;
  const texte = (t: string, x: number, yy: number, taille = 10, police = normal, couleur = ENCRE) =>
    page.drawText(sur(t, police), { x, y: yy, size: taille, font: police, color: couleur });
  const aDroite = (t: string, xDroite: number, yy: number, taille = 10, police = normal) => {
    const s = sur(t, police);
    page.drawText(s, { x: xDroite - police.widthOfTextAtSize(s, taille), y: yy, size: taille, font: police, color: ENCRE });
  };

  // En-tête compagnie
  texte(d.config.nomCompagnie, MARGE, y, 16, gras, ACCENT);
  y -= 16;
  for (const l of [...d.config.adresseCompagnie.split('\n'), d.config.emailCompagnie].filter(Boolean)) {
    texte(l, MARGE, y, 9, normal, GRIS);
    y -= 12;
  }
  aDroite(`Relevé de frais ${d.releve.numero}`, A4[0] - MARGE, A4[1] - MARGE, 13, gras);
  aDroite(`Date : ${formatDate(d.releve.date)}`, A4[0] - MARGE, A4[1] - MARGE - 16, 10);

  // Bénéficiaire
  y -= 18;
  page.drawRectangle({ x: MARGE, y: y - 58, width: A4[0] - 2 * MARGE, height: 66, color: rgb(0.96, 0.97, 0.98) });
  texte('Bénéficiaire', MARGE + 10, y - 8, 8, gras, GRIS);
  texte(d.membre.nom, MARGE + 10, y - 22, 11, gras);
  const adr = (d.membre.adresse ?? '').split('\n').filter(Boolean).join(', ');
  if (adr) texte(couper(adr, normal, 9, 260), MARGE + 10, y - 35, 9, normal, GRIS);
  texte('IBAN', MARGE + 300, y - 8, 8, gras, GRIS);
  texte(formatIban(d.membre.iban) || '—', MARGE + 300, y - 22, 11, gras);
  y -= 84;

  // Tableau
  const cols = { date: MARGE, projet: MARGE + 58, cat: MARGE + 150, fourn: MARGE + 225, tva: A4[0] - MARGE - 70, mt: A4[0] - MARGE };
  const entete = () => {
    texte('Date', cols.date, y, 8, gras, GRIS);
    texte('Projet', cols.projet, y, 8, gras, GRIS);
    texte('Catégorie', cols.cat, y, 8, gras, GRIS);
    texte('Fournisseur / description', cols.fourn, y, 8, gras, GRIS);
    if (d.config.gererTVA) aDroite('dont TVA', cols.tva, y, 8, gras);
    aDroite('Montant CHF', cols.mt, y, 8, gras);
    y -= 6;
    page.drawLine({ start: { x: MARGE, y }, end: { x: A4[0] - MARGE, y }, thickness: 0.8, color: ENCRE });
    y -= 13;
  };
  entete();

  const deps = [...d.depenses].sort((a, b) => a.date.localeCompare(b.date));
  let totalTVA = 0;
  for (const [i, dep] of deps.entries()) {
    const hauteur = dep.devise !== 'CHF' ? 24 : 16;
    if (y - hauteur < MARGE + 120) {
      page = pdf.addPage(A4);
      y = A4[1] - MARGE;
      texte(`Relevé ${d.releve.numero} (suite)`, MARGE, y, 9, gras, GRIS);
      y -= 22;
      entete();
    }
    const projet = dep.projetId ? d.projets.get(dep.projetId)?.nom ?? '' : '';
    const cat = dep.categorieId ? d.categories.get(dep.categorieId)?.nom ?? '' : '';
    const libelle = [dep.fournisseur, dep.description].filter(Boolean).join(' — ');
    texte(formatDate(dep.date), cols.date, y, 9);
    texte(couper(projet, normal, 9, 88), cols.projet, y, 9);
    texte(couper(cat, normal, 9, 70), cols.cat, y, 9);
    texte(couper(`${dep.piece ?? `${i + 1}.`}  ${libelle}`, normal, 9, cols.tva - cols.fourn - 50), cols.fourn, y, 9);
    if (d.config.gererTVA && dep.montantTVA) aDroite(`${formatMontant(dep.montantTVA)}${dep.tauxTVA ? ` (${dep.tauxTVA}%)` : ''}`, cols.tva, y, 8);
    aDroite(formatMontant(dep.montantTTC), cols.mt, y, 9);
    if (dep.devise !== 'CHF') {
      texte(
        sur(`${formatMontant(dep.montantOrigine)} ${dep.devise} au taux ${dep.tauxChange}`, normal),
        cols.fourn + 10, y - 10, 7.5, normal, GRIS,
      );
    }
    totalTVA += dep.montantTVA ?? 0;
    y -= hauteur;
    page.drawLine({ start: { x: MARGE, y: y + 11 }, end: { x: A4[0] - MARGE, y: y + 11 }, thickness: 0.4, color: FILET });
  }

  // Totaux
  y -= 6;
  aDroite('Total à rembourser', cols.tva, y, 11, gras);
  aDroite(`CHF ${formatMontant(d.releve.total)}`, cols.mt, y, 11, gras);
  if (d.config.gererTVA) {
    y -= 14;
    aDroite('dont TVA', cols.tva, y, 8);
    aDroite(formatMontant(totalTVA), cols.mt, y, 8);
  }
  y -= 14;
  texte(`${deps.length} justificatif${deps.length > 1 ? 's' : ''} en annexe, dans l'ordre du tableau, avec leur numéro de pièce.`, MARGE, y, 8, normal, GRIS);

  // Signatures
  y = Math.min(y - 40, MARGE + 90);
  for (const [x, lib] of [[MARGE, 'Bénéficiaire'], [MARGE + 270, 'Pour la compagnie (trésorier·e)']] as const) {
    texte(lib, x, y, 8, gras, GRIS);
    texte('Date et signature :', x, y - 14, 8, normal, GRIS);
    page.drawLine({ start: { x, y: y - 50 }, end: { x: x + 220, y: y - 50 }, thickness: 0.6, color: GRIS });
  }
  if (d.releve.dateRemboursement) {
    texte(
      `Remboursé le ${formatDate(d.releve.dateRemboursement)}${d.releve.refPaiement ? ` — réf. ${d.releve.refPaiement}` : ''}`,
      MARGE, MARGE - 10, 9, gras, ACCENT,
    );
  }

  // Annexes
  if (d.avecAnnexes !== false) {
    for (const [i, dep] of deps.entries()) {
      if (!dep.fichier) continue;
      const titre = `${dep.piece ? `Pièce ${dep.piece}` : `Annexe ${i + 1}`} — ${formatDate(dep.date)} — ${dep.fournisseur} — ${formatMontant(dep.montantOrigine)} ${dep.devise}`;
      await ajouterAnnexe(pdf, dep.fichier.blob, dep.fichier.type, titre, normal, gras);
    }
  }

  const octets = await pdf.save();
  return new Blob([octets as BlobPart], { type: 'application/pdf' });
}

async function ajouterAnnexe(pdf: PDFDocument, blob: Blob, type: string, titre: string, normal: PDFFont, gras: PDFFont) {
  const enTete = (p: PDFPage) => {
    p.drawRectangle({ x: 0, y: A4[1] - 26, width: A4[0], height: 26, color: rgb(1, 1, 1) });
    p.drawText(couper(titre, gras, 9, A4[0] - 2 * MARGE), { x: MARGE, y: A4[1] - 18, size: 9, font: gras, color: ACCENT });
  };
  const placerImage = async (jpeg: Blob) => {
    const img = await pdf.embedJpg(new Uint8Array(await jpeg.arrayBuffer()));
    const p = pdf.addPage(A4);
    const lmax = A4[0] - 2 * MARGE, hmax = A4[1] - 2 * MARGE - 20;
    const r = Math.min(lmax / img.width, hmax / img.height, 1.5);
    p.drawImage(img, { x: (A4[0] - img.width * r) / 2, y: MARGE + (hmax - img.height * r) / 2, width: img.width * r, height: img.height * r });
    enTete(p);
  };
  try {
    if (type === 'application/pdf') {
      try {
        const source = await PDFDocument.load(await blob.arrayBuffer(), { ignoreEncryption: false });
        const indices = source.getPageIndices().slice(0, 10);
        // Essai dans un document jetable : pdf-lib n'intègre vraiment les pages qu'à l'enregistrement,
        // et une page inutilisable (ex. page vide sans contenu) ferait échouer TOUT le relevé.
        const essai = await PDFDocument.create();
        for (const p of await essai.embedPages(indices.map((i) => source.getPage(i)))) await p.embed();
        const pages = await pdf.embedPages(indices.map((i) => source.getPage(i)));
        for (const ep of pages) {
          const p = pdf.addPage(A4);
          const lmax = A4[0] - 2 * MARGE, hmax = A4[1] - 2 * MARGE - 20;
          const r = Math.min(lmax / ep.width, hmax / ep.height);
          p.drawPage(ep, { x: (A4[0] - ep.width * r) / 2, y: MARGE + (hmax - ep.height * r) / 2, width: ep.width * r, height: ep.height * r });
          enTete(p);
        }
      } catch {
        // PDF protégé ou non standard : on passe par une image de chaque page
        for (const img of await pdfEnImages(blob)) await placerImage(img);
      }
    } else {
      await placerImage(type === 'image/jpeg' ? blob : await imageEnJpeg(blob));
    }
  } catch {
    const p = pdf.addPage(A4);
    enTete(p);
    p.drawText('Justificatif illisible : voir le fichier original rangé dans le dossier.', {
      x: MARGE, y: A4[1] / 2, size: 11, font: normal, color: GRIS,
    });
  }
}
