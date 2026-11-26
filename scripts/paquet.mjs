// Fabrique « livraison/Notes de frais.zip » : l'appli prête à l'emploi, à envoyer à quelqu'un.
// Rien à installer chez la personne : un petit serveur local en PowerShell (inclus dans Windows) + Edge.
// Le paquet ne contient AUCUNE donnée (elles sont dans le navigateur de chaque utilisateur).
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SORTIE = 'livraison';
const DOSSIER = join(SORTIE, 'Notes de frais');
const ZIP = join(SORTIE, 'Notes de frais.zip');
const MODELES = join('scripts', 'paquet');

console.log('Construction de l’appli…');
execFileSync('npx', ['vite', 'build', '--logLevel', 'error'], { stdio: 'inherit', shell: true });

rmSync(SORTIE, { recursive: true, force: true });
mkdirSync(join(DOSSIER, 'outils'), { recursive: true });
cpSync('dist', join(DOSSIER, 'appli'), { recursive: true });

const crlf = (s) => s.replace(/\r?\n/g, '\r\n');
// PowerShell 5.1 et cmd.exe : texte ASCII, fins de ligne Windows
for (const f of ['serveur.ps1', 'lancer.ps1']) {
  const t = readFileSync(join(MODELES, f), 'utf8');
  if (/[^\x00-\x7f]/.test(t)) throw new Error(`${f} doit rester en ASCII (PowerShell 5.1).`);
  writeFileSync(join(DOSSIER, 'outils', f), crlf(t), 'ascii');
}
writeFileSync(
  join(DOSSIER, 'Ouvrir Notes de frais.bat'),
  crlf(`@echo off
cd /d "%~dp0"
if not exist "outils\\lancer.ps1" (
  echo Decompressez d'abord le dossier : clic droit sur le fichier .zip puis "Extraire tout",
  echo ensuite ouvrez "Ouvrir Notes de frais" depuis le dossier extrait.
  pause
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "outils\\lancer.ps1"
`),
  'ascii',
);
// Bloc-notes : UTF-8 avec BOM pour les accents
writeFileSync(join(DOSSIER, 'LISEZ-MOI.txt'), '﻿' + crlf(readFileSync(join(MODELES, 'LISEZ-MOI.txt'), 'utf8')), 'utf8');

// Contrôle : aucune donnée de test ni personnelle dans le paquet
const tous = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? tous(join(d, n)) : [join(d, n)]));
// noms des tests + mots personnels facultatifs, un par ligne, dans « interdits.local » (jamais publié)
const motsLocaux = existsSync('interdits.local')
  ? readFileSync('interdits.local', 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  : [];
const echapper = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const interdits = new RegExp(
  ['camille rossier', 'noé favre', 'marie dupont', 'paul martin', 'compagnie du petit théâtre', 'theaterbedarf', 'corner cafe', ...motsLocaux].map(echapper).join('|'),
  'i',
);
for (const f of tous(DOSSIER)) {
  if (/\.(js|mjs|html|json|webmanifest|txt|ps1|bat|css)$/.test(f) && interdits.test(readFileSync(f, 'utf8'))) {
    throw new Error(`Donnée inattendue dans ${f}`);
  }
}

const envPropre = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PSMODULEPATH'));
execFileSync('powershell.exe', ['-NoProfile', '-Command', `Compress-Archive -Path '${DOSSIER}' -DestinationPath '${ZIP}' -CompressionLevel Optimal -Force`], { stdio: 'inherit', env: envPropre });
if (!existsSync(ZIP)) throw new Error('Le zip n’a pas été créé.');
console.log(`→ ${ZIP} (${(statSync(ZIP).size / 1e6).toFixed(1)} Mo)`);
