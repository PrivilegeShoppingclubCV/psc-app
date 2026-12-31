<#
  Sincronizzazione tra ReadyPro e l'app del Privilege Shopping Club.

  Gira sul server dei negozi come attivita' pianificata. Fa solo connessioni in
  uscita verso l'app (HTTPS): nessuna porta aperta, nessuna cartella condivisa.

  1. Se ReadyPro ha esportato un nuovo CSV dei clienti o delle vendite, invia
     all'app le righe nuove o modificate (e ogni tanto tutto il file).
     Il file dei prodotti parte sempre intero, quando cambia.
  2. Scarica le tessere create in app e le aggiunge al file che ReadyPro importa,
     poi conferma all'app di averle salvate.

  Uso (PowerShell come amministratore, nella cartella dello script):
    .\sincronizza.ps1 -ImpostaChiave   salva la chiave, cifrata, leggibile solo da amministratori e SYSTEM
    .\sincronizza.ps1 -Installa        crea l'attivita' pianificata
    .\sincronizza.ps1                  una sincronizzazione ora (e' quello che esegue l'attivita')

  Istruzioni complete: README.md nella stessa cartella.
#>
param(
  [switch]$ImpostaChiave,
  [switch]$Installa,
  [string]$Config = (Join-Path $PSScriptRoot 'config.json')
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.Security

$NomeAttivita = 'PSC - Sincronizzazione ReadyPro'
$FileChiave = Join-Path $PSScriptRoot 'chiave.bin'
# Latin-1 legge e riscrive ogni byte cosi' com'e': il file arriva all'app nella sua
# codifica originale (UTF-8 o Windows-1252), che l'app riconosce da sola.
$Latin1 = [Text.Encoding]::GetEncoding(28591)

if (-not (Test-Path $Config)) { throw "Manca $Config : copia config.esempio.json in config.json e compilalo." }
$cfg = Get-Content $Config -Raw -Encoding UTF8 | ConvertFrom-Json
$Url = $cfg.UrlApp.TrimEnd('/')
$RighePerInvio = if ($cfg.RighePerInvio) { [int]$cfg.RighePerInvio } else { 1000 }
$GiorniTraInviiCompleti = if ($cfg.GiorniTraInviiCompleti) { [int]$cfg.GiorniTraInviiCompleti } else { 7 }
$MinutiFileFermo = if ($cfg.MinutiFileFermo) { [int]$cfg.MinutiFileFermo } else { 10 }

# Solo amministratori e SYSTEM (per SID, cosi' funziona anche su Windows in italiano).
function Limita-Accesso([string]$Percorso) {
  $eredita = if (Test-Path $Percorso -PathType Container) { '(OI)(CI)' } else { '' }
  & icacls $Percorso /inheritance:r /grant:r "*S-1-5-18:$($eredita)F" "*S-1-5-32-544:$($eredita)F" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Impossibile limitare l'accesso a $Percorso (serve PowerShell come amministratore)." }
}

# ---------------------------------------------------------------------------
# Configurazione iniziale
# ---------------------------------------------------------------------------

if ($ImpostaChiave) {
  $sicura = Read-Host 'Incolla la chiave del gestionale (inizia con psc_)' -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sicura)
  try { $chiave = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr).Trim() }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  if (-not $chiave.StartsWith('psc_')) { throw 'La chiave deve iniziare con psc_.' }

  # Cifrata con DPAPI legata a questo computer: copiata altrove non si apre.
  $cifrata = [Security.Cryptography.ProtectedData]::Protect(
    [Text.Encoding]::UTF8.GetBytes($chiave), $null, [Security.Cryptography.DataProtectionScope]::LocalMachine)
  [IO.File]::WriteAllBytes($FileChiave, $cifrata)
  Limita-Accesso $FileChiave
  Write-Host "Chiave salvata in $FileChiave."
  exit 0
}

if ($Installa) {
  $azione = New-ScheduledTaskAction -Execute 'powershell.exe' `
    -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$PSCommandPath`"" `
    -WorkingDirectory $PSScriptRoot
  $avvio = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
    -RepetitionInterval (New-TimeSpan -Minutes ([int]$cfg.MinutiTraInvii))
  $utente = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  $opzioni = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
  Register-ScheduledTask -TaskName $NomeAttivita -Action $azione -Trigger $avvio -Principal $utente `
    -Settings $opzioni -Description 'Invia i clienti di ReadyPro all''app PSC e scarica le tessere create in app.' -Force | Out-Null
  Limita-Accesso $PSScriptRoot
  Write-Host "Attivita' ""$NomeAttivita"" creata: parte tra un minuto e poi ogni $($cfg.MinutiTraInvii) minuti."
  exit 0
}

# ---------------------------------------------------------------------------
# Sincronizzazione
# ---------------------------------------------------------------------------

New-Item -ItemType Directory -Force -Path $cfg.CartellaLog | Out-Null
$FileLog = Join-Path $cfg.CartellaLog ("sincronizza-{0:yyyyMMdd}.log" -f (Get-Date))

function Scrivi-Log([string]$Messaggio) {
  $riga = '{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $Messaggio
  Add-Content -Path $FileLog -Value $riga -Encoding UTF8
  Write-Host $riga
}

function Leggi-Chiave {
  if (-not (Test-Path $FileChiave)) { throw 'Chiave non impostata: esegui .\sincronizza.ps1 -ImpostaChiave.' }
  $chiaro = [Security.Cryptography.ProtectedData]::Unprotect(
    [IO.File]::ReadAllBytes($FileChiave), $null, [Security.Cryptography.DataProtectionScope]::LocalMachine)
  [Text.Encoding]::UTF8.GetString($chiaro)
}

# Invoke-WebRequest con il messaggio d'errore dell'app nel log, invece di un generico 4xx/5xx.
function Chiama-App([string]$Metodo, [string]$Percorso, [hashtable]$Intestazioni, $Corpo = $null, [string]$Tipo = 'text/csv') {
  $parametri = @{
    Uri = "$Url$Percorso"; Method = $Metodo; Headers = $Intestazioni
    UseBasicParsing = $true; TimeoutSec = 120
  }
  if ($null -ne $Corpo) { $parametri.Body = $Corpo; $parametri.ContentType = $Tipo }
  try {
    Invoke-WebRequest @parametri
  } catch [Net.WebException] {
    $risposta = $_.Exception.Response
    if ($null -eq $risposta) { throw }
    $testo = (New-Object IO.StreamReader($risposta.GetResponseStream())).ReadToEnd()
    throw "$Metodo $Percorso -> $([int]$risposta.StatusCode): $testo"
  }
}

# Una voce per riga del CSV: un a capo dentro le virgolette (es. nelle note) non spezza il cliente.
function Righe-Csv([string]$Testo) {
  $righe = New-Object Collections.Generic.List[string]
  $aperta = $null
  foreach ($pezzo in $Testo -split "`r?`n") {
    $aperta = if ($null -eq $aperta) { $pezzo } else { "$aperta`r`n$pezzo" }
    if ((($aperta.Length - $aperta.Replace('"', '').Length) % 2) -eq 0) { $righe.Add($aperta); $aperta = $null }
  }
  if ($null -ne $aperta) { $righe.Add($aperta) }
  ,$righe.ToArray()
}

# 1. ReadyPro -> app: un CSV (clienti o vendite), solo le righe cambiate
# dall'ultimo invio riuscito (una riga diversa = nuova o modificata), a blocchi.
# Ogni GiorniTraInviiCompleti giorni, o se cambiano le colonne, si manda tutto.
# $Stato e' il prefisso dei file con cui lo script ricorda l'ultimo invio.
# Con -ControllaLunghezza un file molto piu' corto dell'ultimo inviato non parte
# (export di ReadyPro interrotto a meta'): errore nel log, come gli altri.
# Con -SempreIntero (prodotti) il file parte sempre tutto, se e' cambiato: tutti
# i blocchi hanno lo stesso X-Invio e l'ultimo X-Ultimo-Blocco: 1, cosi' l'app
# mette a 0 pezzi i prodotti che nel file non ci sono piu'.
# Restituisce l'esito del giro (inviato, invariato, in_scrittura, aperto,
# senza_acapo, mancante) e un messaggio; gli errori sono eccezioni.
function Invia-CsvGiro([string]$Percorso, [string]$Endpoint, [string]$Stato, [string]$Cosa, $Auth, [switch]$ControllaLunghezza, [switch]$SempreIntero) {
  $FileUltimoInvio = Join-Path $PSScriptRoot "$Stato.txt"
  $FileUltimoCsv = Join-Path $PSScriptRoot "$Stato.csv"
  $FileUltimoCompleto = Join-Path $PSScriptRoot "$Stato-completo.txt"

  if (-not (Test-Path $Percorso)) {
    $m = "Nessun file $Cosa in $Percorso."; Scrivi-Log $m
    return @{ Esito = 'mancante'; Messaggio = $m }
  }
  $file = Get-Item $Percorso
  # ReadyPro puo' aver appena riscritto il file: invece di saltare il giro (se ReadyPro
  # esporta sempre poco prima dello script si salterebbe per ore), aspetto che sia
  # fermo da 15 secondi e che nessuno lo stia scrivendo. Al massimo 2 minuti.
  # Chi lo tiene aperto solo per leggerlo (antivirus, l'altra macchina in rete,
  # un'anteprima) non conta: conta solo chi lo tiene aperto anche in scrittura.
  # Un file fermo da piu' di MinutiFileFermo (10) ma ancora tenuto aperto in
  # scrittura (Excel, un export di ReadyPro rimasto appeso) si legge lo stesso:
  # se e' a meta' lo fermano i controlli sotto (a capo finale, lunghezza) e l'app
  # scarta l'ultima riga tagliata. Prima restava bloccato per ore senza dirlo.
  $scadenza = (Get-Date).AddMinutes(2)
  while ($true) {
    $file.Refresh()
    $fermo = $file.LastWriteTime -lt (Get-Date).AddSeconds(-15)
    if ($fermo) {
      $libero = $false
      try { $prova = [IO.File]::Open($file.FullName, 'Open', 'Read', 'Read'); $prova.Close(); $libero = $true } catch { }
      if ($libero) { break }
      if ($file.LastWriteTime -lt (Get-Date).AddMinutes(-$MinutiFileFermo)) {
        Scrivi-Log ("File $Cosa fermo dalle {0:HH:mm} ma tenuto aperto da un altro programma (Excel? export di ReadyPro appeso?): lo leggo lo stesso." -f $file.LastWriteTime)
        break
      }
    }
    if ((Get-Date) -gt $scadenza) {
      if ($fermo) {
        $m = "File $Cosa tenuto aperto da un altro programma (Excel? export di ReadyPro appeso?): lo invio al prossimo giro."
        Scrivi-Log $m; return @{ Esito = 'aperto'; Messaggio = $m }
      }
      $m = "File $Cosa ancora in scrittura dopo 2 minuti (continua a cambiare): lo invio al prossimo giro."
      Scrivi-Log $m; return @{ Esito = 'in_scrittura'; Messaggio = $m }
    }
    Start-Sleep -Seconds 5
  }

  # Lettura che non da' fastidio a chi lo tiene aperto (e non si blocca per lui).
  try {
    $flusso = New-Object IO.FileStream($file.FullName, 'Open', 'Read', 'ReadWrite, Delete')
    try { $memoria = New-Object IO.MemoryStream; $flusso.CopyTo($memoria); $bytes = $memoria.ToArray() } finally { $flusso.Dispose() }
  } catch {
    $m = "File $Cosa non leggibile, un altro programma lo blocca del tutto (Excel?): $($_.Exception.Message)"
    Scrivi-Log $m; return @{ Esito = 'aperto'; Messaggio = $m }
  }

  # Un file a cui manca l'a capo finale, quando di solito ReadyPro lo mette, e'
  # quasi sempre un file ancora a meta' (l'ultima riga e' tagliata): lo si lascia
  # al giro dopo. Lo script impara da solo se ReadyPro mette l'a capo finale:
  # se non lo mette mai, questo controllo non scatta e nessun cliente si perde.
  $FileACapo = Join-Path $PSScriptRoot "$Stato-acapo.txt"
  $finisceACapo = $bytes.Length -gt 0 -and ($bytes[-1] -eq 10 -or $bytes[-1] -eq 13)
  if ($finisceACapo) {
    if (-not (Test-Path $FileACapo)) { Set-Content -Path $FileACapo -Value (Get-Date -Format o) }
  } elseif (Test-Path $FileACapo) {
    $m = "File $Cosa senza l'a capo finale (ultima riga forse tagliata): lo invio al prossimo giro."
    Scrivi-Log $m; return @{ Esito = 'senza_acapo'; Messaggio = $m }
  }
  $impronta = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($bytes)).Replace('-', '')
  $completo = -not (Test-Path $FileUltimoCompleto) -or
    ((Get-Item $FileUltimoCompleto).LastWriteTime -lt (Get-Date).AddDays(-$GiorniTraInviiCompleti))
  if ($SempreIntero) {
    if ((Test-Path $FileUltimoInvio) -and ((Get-Content $FileUltimoInvio -Raw).Trim() -eq $impronta)) {
      return @{ Esito = 'invariato'; Messaggio = $null }
    }
    $completo = $true
  }
  if (-not $completo -and (Test-Path $FileUltimoInvio) -and ((Get-Content $FileUltimoInvio -Raw).Trim() -eq $impronta)) {
    return @{ Esito = 'invariato'; Messaggio = $null }
  }

  $righe = Righe-Csv ($Latin1.GetString($bytes))
  $intestazione = $righe[0]
  $dati = @($righe | Select-Object -Skip 1 | Where-Object { $_.Trim() -ne '' })

  $precedenti = if (Test-Path $FileUltimoCsv) { Righe-Csv ([IO.File]::ReadAllText($FileUltimoCsv, $Latin1)) } else { @() }
  $righePrima = [Math]::Max($precedenti.Count - 1, 0)
  if ($ControllaLunghezza -and $righePrima -ge 100 -and $dati.Count -lt [Math]::Floor($righePrima * 0.9)) {
    throw ("File $Cosa con $($dati.Count) righe, l'ultima volta $($righePrima): l'export di ReadyPro si e' " +
      "probabilmente fermato a meta', non lo invio. Se il filtro e' stato ristretto apposta, cancella $FileUltimoCsv.")
  }

  $daInviare = $dati
  if (-not $completo -and $precedenti.Count -gt 0) {
    if ($precedenti[0] -eq $intestazione) {
      $giaInviati = [Collections.Generic.HashSet[string]]::new([string[]]$precedenti)
      $daInviare = @($dati | Where-Object { -not $giaInviati.Contains($_) })
    } else {
      $completo = $true
    }
  }

  $blocchi = [Math]::Ceiling($daInviare.Count / $RighePerInvio)
  $invio = [guid]::NewGuid().ToString()
  $rifiutate = 0
  for ($b = 0; $b -lt $blocchi; $b++) {
    $da = $b * $RighePerInvio
    $a = [Math]::Min($da + $RighePerInvio, $daInviare.Count) - 1
    $corpo = $Latin1.GetBytes(((@($intestazione) + $daInviare[$da..$a]) -join "`r`n") + "`r`n")
    $nome = if ($blocchi -gt 1) { "$($file.Name) ($($b + 1) di $blocchi)" } else { $file.Name }
    $intestazioni = $Auth + @{ 'X-Nome-File' = $nome }
    if ($SempreIntero) {
      $intestazioni['X-Invio'] = $invio
      if ($b -eq $blocchi - 1) { $intestazioni['X-Ultimo-Blocco'] = '1' }
    }
    $r = Chiama-App 'POST' $Endpoint $intestazioni $corpo
    Scrivi-Log "File $Cosa inviato ($nome): $($r.Content)"
    try { $rifiutate += [int](($r.Content | ConvertFrom-Json).righe_errore) } catch { }
  }

  # Solo dopo che tutti i blocchi sono andati: se uno fallisce, al prossimo giro si rimanda tutto il cambiato.
  [IO.File]::WriteAllText($FileUltimoCsv, ((@($intestazione) + $dati) -join "`r`n"), $Latin1)
  Set-Content -Path $FileUltimoInvio -Value $impronta
  if ($completo) { Set-Content -Path $FileUltimoCompleto -Value (Get-Date -Format o) }
  $tipo = if ($completo) { 'invio completo' } else { 'solo cambiate' }
  $m = "$($daInviare.Count) righe di $($dati.Count) inviate ($tipo)."
  Scrivi-Log "File ${Cosa}: $m"
  # Righe arrivate ma rifiutate dall'app (motivo in Admin -> Gestionale): non si
  # rimandano a ogni giro, tornerebbero rifiutate; ripartono con l'invio completo
  # settimanale o subito cancellando $Stato-completo.txt dopo aver corretto.
  if ($rifiutate -gt 0) { return @{ Esito = 'righe_rifiutate'; Messaggio = "$m L'app ne ha rifiutate $rifiutate." } }
  @{ Esito = 'inviato'; Messaggio = $m }
}

# Un giro su un file, e poi l'esito all'app (POST /api/gestionale/stato), anche
# quando non si e' mandato nulla: cosi' il pannello vede un file bloccato.
# $Nome = clienti, vendite o righe. Se l'app non risponde, l'esito si perde e
# basta: non e' un motivo per fermare il resto.
function Invia-Csv([string]$Nome, [string]$Percorso, [string]$Endpoint, [string]$Stato, [string]$Cosa, $Auth, [switch]$ControllaLunghezza, [switch]$SempreIntero) {
  $esito = $null; $errore = $null
  try {
    $esito = Invia-CsvGiro $Percorso $Endpoint $Stato $Cosa $Auth -ControllaLunghezza:$ControllaLunghezza -SempreIntero:$SempreIntero
  } catch {
    $errore = $_
    $esito = @{ Esito = 'errore'; Messaggio = $_.Exception.Message }
  }
  $modificato = if ($Percorso -and (Test-Path $Percorso)) { (Get-Item $Percorso).LastWriteTime.ToString('o') } else { $null }
  $json = @{ file = $Nome; esito = $esito.Esito; messaggio = $esito.Messaggio; file_modificato_il = $modificato } | ConvertTo-Json -Compress
  try { Chiama-App 'POST' '/api/gestionale/stato' $Auth ([Text.Encoding]::UTF8.GetBytes($json)) 'application/json; charset=utf-8' | Out-Null } catch { }
  if ($errore) { throw $errore }
}

function Invia-Clienti($Auth) {
  Invia-Csv 'clienti' $cfg.FileClienti '/api/gestionale/clienti' 'ultimo-invio' 'clienti' $Auth -ControllaLunghezza
}

# Le vendite servono per i punti: se FileVendite non e' configurato si salta.
function Invia-Vendite($Auth) {
  if (-not $cfg.FileVendite) { return }
  Invia-Csv 'vendite' $cfg.FileVendite '/api/gestionale/vendite' 'ultimo-invio-vendite' 'vendite' $Auth
}

# I prodotti dentro gli scontrini: dopo le vendite, cosi' lo scontrino esiste gia'.
# Se FileRighe non e' configurato si salta.
function Invia-Righe($Auth) {
  if (-not $cfg.FileRighe) { return }
  Invia-Csv 'righe' $cfg.FileRighe '/api/gestionale/righe' 'ultimo-invio-righe' 'righe scontrini' $Auth
}

# Il magazzino (prodotti.csv, esportato da ReadyPro alle 8, alle 14 e alle 20):
# sempre intero quando cambia. Se FileProdotti non e' configurato si salta.
function Invia-Prodotti($Auth) {
  if (-not $cfg.FileProdotti) { return }
  Invia-Csv 'prodotti' $cfg.FileProdotti '/api/gestionale/prodotti' 'ultimo-invio-prodotti' 'prodotti' $Auth -ControllaLunghezza -SempreIntero
}

# 2. app -> ReadyPro: tessere create in app e recapiti modificati in app.
# ReadyPro importa sempre lo stesso file. Se c'e' ancora il file del giro prima
# (ReadyPro non l'ha ancora importato), le righe nuove si aggiungono in fondo;
# una tessera gia' presente viene sostituita dalla riga nuova, che ha i dati piu'
# recenti.
function Scarica-NuoviIscritti($Auth) {
  $r = Chiama-App 'GET' '/api/gestionale/nuovi-iscritti' $Auth
  if ($r.StatusCode -eq 204) { return }

  $lotto = $r.Headers['X-Lotto']
  $righe = [Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray()).TrimStart([char]0xFEFF) -split "`r`n" | Where-Object { $_ -ne '' }
  $codifica = [Text.Encoding]::GetEncoding([string]$cfg.CodificaNuoviIscritti)
  $destinazione = $cfg.FileNuoviIscritti
  New-Item -ItemType Directory -Force -Path (Split-Path $destinazione) | Out-Null

  # Intestazione + righe per tessera (prima colonna), nell'ordine in cui sono arrivate.
  $intestazione = $righe[0]
  $perTessera = [ordered]@{}
  if (Test-Path $destinazione) {
    $vecchie = [IO.File]::ReadAllLines($destinazione, $codifica) | Where-Object { $_ -ne '' }
    if ($vecchie) { $intestazione = @($vecchie)[0] }
    foreach ($riga in $vecchie | Select-Object -Skip 1) { $perTessera[$riga.Split(';')[0]] = $riga }
  }
  $aggiunte = 0
  foreach ($riga in $righe | Select-Object -Skip 1) {
    $tessera = $riga.Split(';')[0]
    if ($perTessera.Contains($tessera)) { $perTessera.Remove($tessera) }
    $perTessera[$tessera] = $riga
    $aggiunte++
  }
  $contenuto = New-Object Collections.Generic.List[string]
  $contenuto.Add($intestazione)
  foreach ($riga in $perTessera.Values) { $contenuto.Add($riga) }

  # Scrittura in un file temporaneo e poi rinomina: ReadyPro non legge mai un file a meta'.
  $temporaneo = "$destinazione.tmp"
  [IO.File]::WriteAllLines($temporaneo, $contenuto, $codifica)
  Move-Item -Force $temporaneo $destinazione

  Chiama-App 'POST' "/api/gestionale/nuovi-iscritti/conferma?lotto=$lotto" $Auth | Out-Null
  Scrivi-Log "Nuovi iscritti: $aggiunte righe (tessere nuove o recapiti modificati) scritte in $destinazione (lotto $lotto)."
}

# Un giro alla volta: l'attivita' pianificata non ne lancia due insieme, ma un
# lancio a mano (.\sincronizza.ps1) puo' capitare mentre gira quella. Due giri
# insieme mandano gli stessi clienti nello stesso momento: uno aspetta l'altro
# nel database e va oltre il tempo (statement timeout), e tutti e due scrivono
# nuovi-iscritti.csv. Il secondo aspetta fino a 10 minuti che il primo finisca.
$giro = New-Object Threading.Mutex($false, 'Global\PSC-Sincronizzazione-ReadyPro')
$mio = $false
try { $mio = $giro.WaitOne(0) } catch [Threading.AbandonedMutexException] { $mio = $true }
if (-not $mio) {
  Scrivi-Log "Un altro giro di sincronizza.ps1 e' in corso: aspetto che finisca."
  try { $mio = $giro.WaitOne([TimeSpan]::FromMinutes(10)) } catch [Threading.AbandonedMutexException] { $mio = $true }
  if (-not $mio) { Scrivi-Log "L'altro giro dura da piu' di 10 minuti: questo lo salto."; exit 0 }
}

try {
  $auth = @{ Authorization = "Bearer $(Leggi-Chiave)" }
  $errori = 0
  foreach ($passo in 'Invia-Clienti', 'Invia-Vendite', 'Invia-Righe', 'Invia-Prodotti', 'Scarica-NuoviIscritti') {
    try { & $passo $auth } catch { $errori++; Scrivi-Log "ERRORE in ${passo}: $($_.Exception.Message)" }
  }
  Get-ChildItem $cfg.CartellaLog -Filter 'sincronizza-*.log' |
    Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-30) } | Remove-Item -Force
  exit $errori
} catch {
  Scrivi-Log "ERRORE: $($_.Exception.Message)"
  exit 1
} finally {
  $giro.ReleaseMutex()
}
