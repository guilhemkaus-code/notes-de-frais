/**
 * Classeur Excel (.xlsx) minimal, sans dépendance : plusieurs feuilles, vraies dates et vrais nombres,
 * formules (sommes vérifiables par le comptable), largeurs de colonnes, en-tête en gras et figé, filtres.
 */
import { zipEnMemoire } from './zip';

export type Format = 'texte' | 'date' | 'montant' | 'taux' | 'nombre';
export interface Colonne {
  titre: string;
  largeur: number; // en caractères
  format?: Format;
}
/** Cellule simple, ou enrichie (gras, formule). */
export type Cellule =
  | string
  | number
  | null
  | undefined
  | { valeur?: string | number | null; formule?: string; gras?: boolean; format?: Format };

export interface Feuille {
  nom: string;
  colonnes: Colonne[];
  lignes: Cellule[][];
  /** En-tête figé et filtres (par défaut : oui). */
  tableau?: boolean;
}

// index des styles (cellXfs)
const S = { texte: 0, gras: 1, date: 2, montant: 3, taux: 4, montantGras: 5, nombre: 0 } as const;
const style = (format: Format, gras: boolean) =>
  gras ? (format === 'montant' ? S.montantGras : S.gras) : S[format];

const echapper = (s: string) =>
  s
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export function lettre(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** "2025-02-04" → numéro de série Excel (jours depuis le 30.12.1899). */
export function serieExcel(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return null;
  return (Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 86_400_000;
}

function cellule(ref: string, c: Cellule, formatColonne: Format): string {
  const riche = c !== null && typeof c === 'object' ? c : { valeur: c };
  const format = riche.format ?? formatColonne;
  const s = style(format, !!riche.gras);
  const v = riche.valeur;
  if (riche.formule) {
    const cache = typeof v === 'number' && Number.isFinite(v) ? `<v>${v}</v>` : '';
    return `<c r="${ref}" s="${s}"><f>${echapper(riche.formule)}</f>${cache}</c>`;
  }
  if (v === null || v === undefined || v === '') return '';
  if (format === 'date' && typeof v === 'string') {
    const n = serieExcel(v);
    if (n !== null) return `<c r="${ref}" s="${S.date}"><v>${n}</v></c>`;
  }
  if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}" s="${s}"><v>${v}</v></c>`;
  return `<c r="${ref}" t="inlineStr" s="${riche.gras ? S.gras : S.texte}"><is><t xml:space="preserve">${echapper(String(v))}</t></is></c>`;
}

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const nomFeuille = (n: string) => n.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31);

function xmlFeuille(f: Feuille): string {
  const tableau = f.tableau !== false;
  const derniere = lettre(f.colonnes.length - 1);
  const entete = `<row r="1">${f.colonnes
    .map((c, i) => `<c r="${lettre(i)}1" t="inlineStr" s="${S.gras}"><is><t>${echapper(c.titre)}</t></is></c>`)
    .join('')}</row>`;
  const corps = f.lignes
    .map((l, j) => `<row r="${j + 2}">${f.colonnes.map((c, i) => cellule(`${lettre(i)}${j + 2}`, l[i], c.format ?? 'texte')).join('')}</row>`)
    .join('');
  return (
    XML +
    `<worksheet xmlns="${NS}" xmlns:r="${NS_R}">` +
    (tableau
      ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      : '') +
    `<cols>${f.colonnes.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.largeur}" customWidth="1"/>`).join('')}</cols>` +
    `<sheetData>${entete}${corps}</sheetData>` +
    (tableau ? `<autoFilter ref="A1:${derniere}${f.lignes.length + 1}"/>` : '') +
    `</worksheet>`
  );
}

const STYLES =
  XML +
  `<styleSheet xmlns="${NS}">` +
  `<numFmts count="2"><numFmt numFmtId="164" formatCode="dd.mm.yyyy"/><numFmt numFmtId="165" formatCode="0.0000"/></numFmts>` +
  `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
  `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
  `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="6">` +
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
  `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
  `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="4" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>` +
  `</cellXfs>` +
  `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
  `</styleSheet>`;

/** Classeur de plusieurs feuilles → octets .xlsx */
export async function classeurXlsx(feuilles: Feuille[]): Promise<Uint8Array<ArrayBuffer>> {
  const noms = feuilles.map((f) => nomFeuille(f.nom));
  const workbook =
    XML +
    `<workbook xmlns="${NS}" xmlns:r="${NS_R}"><sheets>` +
    noms.map((n, i) => `<sheet name="${echapper(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
    `</sheets><definedNames>` +
    feuilles
      .map((f, i) =>
        f.tableau === false
          ? ''
          : `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${echapper(noms[i]).replace(/'/g, "''")}'!$A$1:$${lettre(f.colonnes.length - 1)}$${f.lignes.length + 1}</definedName>`,
      )
      .join('') +
    `</definedNames><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`;

  const fichiers: [string, string][] = [
    [
      '[Content_Types].xml',
      XML +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        feuilles
          .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
          .join('') +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
        `</Types>`,
    ],
    [
      '_rels/.rels',
      XML +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="${NS_R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ],
    ['xl/workbook.xml', workbook],
    [
      'xl/_rels/workbook.xml.rels',
      XML +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        feuilles.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${NS_R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
        `<Relationship Id="rId${feuilles.length + 1}" Type="${NS_R}/styles" Target="styles.xml"/></Relationships>`,
    ],
    ...feuilles.map((f, i) => [`xl/worksheets/sheet${i + 1}.xml`, xmlFeuille(f)] as [string, string]),
    ['xl/styles.xml', STYLES],
  ];
  return (await zipEnMemoire(fichiers)).octets();
}

export const TYPE_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Une seule feuille → Blob .xlsx */
export async function versXlsx(nomFeuille: string, colonnes: Colonne[], lignes: Cellule[][]): Promise<Blob> {
  return new Blob([await classeurXlsx([{ nom: nomFeuille, colonnes, lignes }])], { type: TYPE_XLSX });
}
