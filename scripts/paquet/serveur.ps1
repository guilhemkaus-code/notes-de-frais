# Petit serveur local pour l'appli Notes de frais (Windows PowerShell 5.1 ou plus, rien a installer).
# - n'ecoute que sur 127.0.0.1 : inaccessible depuis le reseau ;
# - ne sert que les fichiers du dossier de l'appli (lecture seule) ;
# - s'arrete tout seul apres une longue inactivite (l'appli continue de marcher hors ligne).
param(
  [Parameter(Mandatory = $true)][string]$Racine,
  [int]$Port = 4173,
  [int]$InactiviteHeures = 12
)
$ErrorActionPreference = 'Stop'
$Racine = (Resolve-Path -LiteralPath $Racine).Path.TrimEnd('\')

$ecoute = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
try { $ecoute.Start() } catch { exit 1 }   # port deja pris : le serveur tourne deja

$pool = [RunspaceFactory]::CreateRunspacePool(1, 8)
$pool.Open()

$traiter = {
  param($client, $racine)
  $types = @{
    '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.mjs' = 'text/javascript; charset=utf-8'
    '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json'; '.webmanifest' = 'application/manifest+json'
    '.svg' = 'image/svg+xml'; '.png' = 'image/png'; '.ico' = 'image/x-icon'; '.wasm' = 'application/wasm'
    '.ttf' = 'font/ttf'; '.woff2' = 'font/woff2'; '.txt' = 'text/plain; charset=utf-8'
  }
  try {
    $client.ReceiveTimeout = 5000
    $client.SendTimeout = 60000
    $flux = $client.GetStream()
    $lecteur = New-Object System.IO.StreamReader($flux, [System.Text.Encoding]::ASCII, $false, 8192, $true)
    $ligne = $lecteur.ReadLine()
    if ([string]::IsNullOrEmpty($ligne)) { return }
    while ($true) { $h = $lecteur.ReadLine(); if ([string]::IsNullOrEmpty($h)) { break } }
    $morceaux = $ligne.Split(' ')
    $methode = $morceaux[0]
    $chemin = [Uri]::UnescapeDataString($morceaux[1].Split('?')[0].Split('#')[0])
    if ($chemin -eq '/' -or $chemin -eq '') { $chemin = '/index.html' }
    $fichier = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($racine, $chemin.TrimStart('/').Replace('/', '\')))
    $dansRacine = $fichier.StartsWith($racine + '\', [StringComparison]::OrdinalIgnoreCase)
    if (($methode -ne 'GET' -and $methode -ne 'HEAD') -or -not $dansRacine -or -not [System.IO.File]::Exists($fichier)) {
      $statut = '404 Not Found'
      $corps = [System.Text.Encoding]::UTF8.GetBytes('Introuvable')
      $type = 'text/plain; charset=utf-8'
    } else {
      $statut = '200 OK'
      $corps = [System.IO.File]::ReadAllBytes($fichier)
      $type = $types[[System.IO.Path]::GetExtension($fichier).ToLowerInvariant()]
      if (-not $type) { $type = 'application/octet-stream' }
    }
    # l'appli et son service de mise a jour doivent toujours etre relus (nouvelle version)
    $frais = ''
    if ($chemin -match '^/(index\.html|sw\.js|registerSW\.js|manifest\.webmanifest)$') { $frais = "Cache-Control: no-cache`r`n" }
    $entetes = "HTTP/1.1 $statut`r`nContent-Type: $type`r`nContent-Length: $($corps.Length)`r`nX-Content-Type-Options: nosniff`r`n$frais" + "Connection: close`r`n`r`n"
    $octets = [System.Text.Encoding]::ASCII.GetBytes($entetes)
    $flux.Write($octets, 0, $octets.Length)
    if ($methode -ne 'HEAD') { $flux.Write($corps, 0, $corps.Length) }
    $flux.Flush()
  } catch {
  } finally {
    $client.Close()
  }
}

$taches = New-Object System.Collections.ArrayList
$derniere = Get-Date
try {
  while ($true) {
    if ($ecoute.Pending()) {
      $client = $ecoute.AcceptTcpClient()
      $ps = [PowerShell]::Create()
      $ps.RunspacePool = $pool
      [void]$ps.AddScript($traiter).AddArgument($client).AddArgument($Racine)
      [void]$taches.Add(@{ ps = $ps; h = $ps.BeginInvoke() })
      $derniere = Get-Date
    } else {
      Start-Sleep -Milliseconds 15
    }
    for ($i = $taches.Count - 1; $i -ge 0; $i--) {
      $t = $taches[$i]
      if ($t.h.IsCompleted) {
        try { [void]$t.ps.EndInvoke($t.h) } catch { }
        $t.ps.Dispose()
        $taches.RemoveAt($i)
      }
    }
    if (((Get-Date) - $derniere).TotalHours -ge $InactiviteHeures) { break }
  }
} finally {
  $ecoute.Stop()
  $pool.Close()
}
