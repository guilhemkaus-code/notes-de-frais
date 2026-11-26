// Copie les fichiers OCR (Tesseract) dans public/tesseract pour un fonctionnement 100 % hors ligne.
import { cpSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const nm = 'node_modules';
const out = join('public', 'tesseract');
mkdirSync(join(out, 'lang'), { recursive: true });

const files = [
  [join(nm, 'tesseract.js', 'dist', 'worker.min.js'), join(out, 'worker.min.js')],
  ...['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js']
    .map((f) => [join(nm, 'tesseract.js-core', f), join(out, f)]),
  ...['fra', 'deu', 'eng'].map((l) => [
    join(nm, '@tesseract.js-data', l, '4.0.0_best_int', `${l}.traineddata.gz`),
    join(out, 'lang', `${l}.traineddata.gz`),
  ]),
];

for (const [src, dst] of files) {
  if (!existsSync(src)) {
    console.warn(`[ocr] fichier manquant : ${src}`);
    continue;
  }
  cpSync(src, dst);
}
console.log('[ocr] fichiers Tesseract copiés dans public/tesseract');

// Ressources pdf.js (polices standard, CMaps, décodeurs wasm) pour lire tous les PDF hors ligne.
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  const src = join(nm, 'pdfjs-dist', dir);
  if (existsSync(src)) cpSync(src, join('public', 'pdfjs', dir), { recursive: true });
}
console.log('[ocr] ressources pdf.js copiées dans public/pdfjs');
