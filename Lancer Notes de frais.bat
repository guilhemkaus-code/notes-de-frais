@echo off
setlocal
title Notes de frais
cd /d "%~dp0"

rem Toujours le meme port : les donnees de l'appli sont liees a cette adresse.
set "PORT=4173"
set "URL=http://localhost:%PORT%/"

rem Deja lance ? On ouvre simplement la fenetre.
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing '%URL%' -TimeoutSec 2 | Out-Null; exit 0 } catch { exit 1 }"
if not errorlevel 1 goto ouvrir

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js n'est pas installe. Telechargez-le sur https://nodejs.org puis relancez ce fichier.
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo Premiere installation, patientez une minute...
  call npm install
  if errorlevel 1 goto erreur
)

rem Reconstruire seulement si le code a change depuis la derniere fois.
powershell -NoProfile -Command "if (-not (Test-Path 'dist\index.html')) { exit 1 }; $t = (Get-Item 'dist\index.html').LastWriteTime; $n = Get-ChildItem src, public, index.html, package.json, vite.config.ts -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -gt $t } | Select-Object -First 1; if ($n) { exit 1 } else { exit 0 }"
if errorlevel 1 (
  echo Mise a jour de l'appli...
  call npx vite build --logLevel error
  if not exist "dist\index.html" goto erreur
)

rem Serveur local en arriere-plan, sans fenetre.
powershell -NoProfile -Command "Start-Process -WindowStyle Hidden -WorkingDirectory '%CD%' -FilePath cmd.exe -ArgumentList '/c','npx vite preview --port %PORT% --strictPort'"

powershell -NoProfile -Command "for ($i = 0; $i -lt 60; $i++) { try { Invoke-WebRequest -UseBasicParsing '%URL%' -TimeoutSec 1 | Out-Null; exit 0 } catch { Start-Sleep -Milliseconds 500 } }; exit 1"
if errorlevel 1 goto erreur

:ouvrir
rem Edge en mode application (toujours le meme navigateur = toujours les memes donnees)
set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if exist "%EDGE%" (
  start "" "%EDGE%" --app=%URL%
  exit /b 0
)
set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if exist "%CHROME%" (
  start "" "%CHROME%" --app=%URL%
  exit /b 0
)
start "" "%URL%"
exit /b 0

:erreur
echo.
echo Le demarrage a echoue. Lisez les messages ci-dessus.
pause
exit /b 1
