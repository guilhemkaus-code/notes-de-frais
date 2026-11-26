/**
 * Lecture d'un justificatif, 100 % hors ligne :
 *  - PDF avec texte → texte extrait par pdf.js
 *  - image ou PDF scanné → OCR Tesseract (fra+deu+eng)
 *  - QR-facture suisse détectée sur l'image (jsQR)
 */
import * as pdfjs from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import jsQR from 'jsqr';
import { createWorker, type Worker } from 'tesseract.js';
import { lireQrFacture, type QrFacture } from './qrbill';

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const base = () => new URL(import.meta.env.BASE_URL, location.href).href;

export interface Lecture {
  texte: string;
  qr: QrFacture | null;
  apercu?: Blob;
  source: 'pdf' | 'ocr';
}

export type Progression = (etape: string, fraction: number) => void;

const FORMATS_IMAGE = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp'];

export function formatAccepte(f: File): string | null {
  const nom = f.name.toLowerCase();
  if (f.type === 'application/pdf' || nom.endsWith('.pdf')) return null;
  if (FORMATS_IMAGE.includes(f.type) || /\.(jpe?g|png|webp|gif|bmp)$/.test(nom)) return null;
  if (/\.(heic|heif)$/.test(nom) || f.type.includes('heic') || f.type.includes('heif')) {
    return "Format HEIC (iPhone) non pris en charge : dans Réglages › Appareil photo › Formats, choisissez « Le plus compatible », ou exportez la photo en JPEG.";
  }
  return 'Format non pris en charge (PDF, JPEG ou PNG uniquement).';
}

// ------------------------------------------------------------ Tesseract

let worker: Promise<Worker> | null = null;
let progressionCourante: Progression | null = null;

function obtenirWorker(): Promise<Worker> {
  if (!worker) {
    const b = base();
    worker = createWorker(['fra', 'deu', 'eng'], 1, {
      workerPath: `${b}tesseract/worker.min.js`,
      corePath: `${b}tesseract/`,
      langPath: `${b}tesseract/lang`,
      gzip: true,
      workerBlobURL: false,
      logger: (m: { status: string; progress: number }) => {
        if (m.status === 'recognizing text') progressionCourante?.('Lecture du texte', m.progress);
        else progressionCourante?.('Préparation de la lecture', m.progress);
      },
    }).catch((e) => {
      worker = null;
      throw e;
    });
  }
  return worker;
}

async function ocr(canvas: HTMLCanvasElement, prog?: Progression): Promise<string> {
  const w = await obtenirWorker();
  progressionCourante = prog ?? null;
  try {
    const { data } = await w.recognize(canvas);
    return data.text;
  } finally {
    progressionCourante = null;
  }
}

// ------------------------------------------------------------ outils canvas

function canvasDepuis(source: CanvasImageSource, l: number, h: number, maxCote: number): HTMLCanvasElement {
  const ratio = Math.min(1, maxCote / Math.max(l, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(l * ratio));
  c.height = Math.max(1, Math.round(h * ratio));
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(source, 0, 0, c.width, c.height);
  return c;
}

function versBlob(c: HTMLCanvasElement, type = 'image/jpeg', qualite = 0.8): Promise<Blob> {
  return new Promise((ok, ko) => c.toBlob((b) => (b ? ok(b) : ko(new Error('canvas vide'))), type, qualite));
}

async function apercuDepuis(c: HTMLCanvasElement): Promise<Blob> {
  return versBlob(canvasDepuis(c, c.width, c.height, 480), 'image/jpeg', 0.75);
}

/** Cherche un QR-code SPC sur l'image entière puis dans des zones agrandies (bas de page). */
function chercherQr(c: HTMLCanvasElement): QrFacture | null {
  const essais: [number, number, number, number][] = [
    [0, 0, 1, 1],
    [0, 0.55, 1, 0.45], // bulletin de versement en bas de page
    [0, 0.55, 0.5, 0.45],
    [0.25, 0.55, 0.5, 0.45],
  ];
  for (const [x, y, l, h] of essais) {
    const sx = Math.round(x * c.width), sy = Math.round(y * c.height);
    const sl = Math.round(l * c.width), sh = Math.round(h * c.height);
    const zone = document.createElement('canvas');
    const ratio = Math.min(2, 1600 / Math.max(sl, sh));
    zone.width = Math.round(sl * ratio);
    zone.height = Math.round(sh * ratio);
    const ctx = zone.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(c, sx, sy, sl, sh, 0, 0, zone.width, zone.height);
    const img = ctx.getImageData(0, 0, zone.width, zone.height);
    const code = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
    if (code?.data) {
      const qr = lireQrFacture(code.data);
      if (qr) return qr;
    }
  }
  return null;
}

// ------------------------------------------------------------ PDF

const optionsPdf = () => {
  const b = base();
  return {
    cMapUrl: `${b}pdfjs/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${b}pdfjs/standard_fonts/`,
    wasmUrl: `${b}pdfjs/wasm/`,
    iccUrl: `${b}pdfjs/iccs/`,
    isEvalSupported: false,
  };
};

async function rendrePage(page: pdfjs.PDFPageProxy, largeurCible: number): Promise<HTMLCanvasElement> {
  const vp1 = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(4, largeurCible / vp1.width) });
  const c = document.createElement('canvas');
  c.width = Math.round(viewport.width);
  c.height = Math.round(viewport.height);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvas: c, viewport }).promise;
  return c;
}

async function lirePdf(blob: Blob, prog?: Progression): Promise<Lecture> {
  const tache = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), ...optionsPdf() });
  const doc = await tache.promise;
  try {
    const nbPages = Math.min(doc.numPages, 3);
    let texte = '';
    for (let p = 1; p <= nbPages; p++) {
      const page = await doc.getPage(p);
      const contenu = await page.getTextContent();
      for (const item of contenu.items) {
        if ('str' in item) texte += item.str + (item.hasEOL ? '\n' : ' ');
      }
      texte += '\n';
    }
    prog?.('Recherche de QR-facture', 0.5);
    const premiere = await rendrePage(await doc.getPage(1), 1700);
    let qr = chercherQr(premiere);
    if (!qr && doc.numPages > 1) qr = chercherQr(await rendrePage(await doc.getPage(doc.numPages), 1700));
    const apercu = await apercuDepuis(premiere);

    if (texte.replace(/\s/g, '').length >= 40) return { texte, qr, apercu, source: 'pdf' };

    // PDF scanné : OCR des premières pages
    let texteOcr = '';
    for (let p = 1; p <= nbPages; p++) {
      const c = p === 1 ? premiere : await rendrePage(await doc.getPage(p), 1700);
      texteOcr += (await ocr(c, (e, f) => prog?.(`${e} (page ${p}/${nbPages})`, f))) + '\n';
    }
    return { texte: texteOcr, qr, apercu, source: 'ocr' };
  } finally {
    await tache.destroy();
  }
}

// ------------------------------------------------------------ image

async function lireImage(blob: Blob, prog?: Progression): Promise<Lecture> {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const c = canvasDepuis(bmp, bmp.width, bmp.height, 2400);
  bmp.close();
  prog?.('Recherche de QR-facture', 0);
  const qr = chercherQr(c);
  const apercu = await apercuDepuis(c);
  const texte = await ocr(c, prog);
  return { texte, qr, apercu, source: 'ocr' };
}

export async function lireJustificatif(blob: Blob, type: string, prog?: Progression): Promise<Lecture> {
  return type === 'application/pdf' ? lirePdf(blob, prog) : lireImage(blob, prog);
}

/** Rendu d'une page de PDF en JPEG (utilisé pour les annexes de relevés si le PDF ne peut être copié). */
export async function pdfEnImages(blob: Blob, maxPages = 5): Promise<Blob[]> {
  const tache = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), ...optionsPdf() });
  const doc = await tache.promise;
  try {
    const res: Blob[] = [];
    for (let p = 1; p <= Math.min(doc.numPages, maxPages); p++) {
      res.push(await versBlob(await rendrePage(await doc.getPage(p), 1400), 'image/jpeg', 0.85));
    }
    return res;
  } finally {
    await tache.destroy();
  }
}

/** Convertit n'importe quelle image en JPEG (pour l'intégrer à un PDF). */
export async function imageEnJpeg(blob: Blob, maxCote = 2000): Promise<Blob> {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const c = canvasDepuis(bmp, bmp.width, bmp.height, maxCote);
  bmp.close();
  return versBlob(c, 'image/jpeg', 0.85);
}
