# Ouvre l'appli Notes de frais : demarre le serveur local (sans fenetre) si besoin, puis ouvre Edge en mode application.
param([switch]$SansNavigateur)
$ErrorActionPreference = 'Stop'
$ici = Split-Path -Parent $MyInvocation.MyCommand.Path
$racine = Join-Path (Split-Path -Parent $ici) 'appli'
$url = 'http://127.0.0.1:4173/'

function Afficher-Message([string]$texte) {
  Add-Type -AssemblyName System.Windows.Forms
  [void][System.Windows.Forms.MessageBox]::Show($texte, 'Notes de frais')
}

function Test-Appli {
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 2
    return ($r.StatusCode -eq 200 -and $r.Content -match 'Notes de frais')
  } catch { return $false }
}

if (-not (Test-Path -LiteralPath (Join-Path $racine 'index.html'))) {
  Afficher-Message "Le dossier de l'appli est incomplet.`n`nDecompressez d'abord le fichier .zip (clic droit > Extraire tout), puis ouvrez 'Ouvrir Notes de frais' depuis le dossier extrait."
  exit 1
}

if (-not (Test-Appli)) {
  $serveur = Join-Path $ici 'serveur.ps1'
  Start-Process -WindowStyle Hidden -FilePath 'powershell.exe' -ArgumentList @(
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
    '-File', ('"' + $serveur + '"'), '-Racine', ('"' + $racine + '"')
  )
  for ($i = 0; $i -lt 60 -and -not (Test-Appli); $i++) { Start-Sleep -Milliseconds 250 }
  if (-not (Test-Appli)) {
    Afficher-Message "L'appli n'a pas pu demarrer : un autre programme utilise peut-etre le port 4173.`nRedemarrez l'ordinateur puis reessayez."
    exit 1
  }
}

if ($SansNavigateur) { exit 0 }

# Edge (ou Chrome) en mode application : toujours le meme navigateur = toujours les memes donnees.
$navigateurs = @(
  (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
  (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'),
  (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
  (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
)
$nav = $navigateurs | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
if ($nav) { Start-Process -FilePath $nav -ArgumentList "--app=$url" } else { Start-Process $url }
