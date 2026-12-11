@echo off
rem Legt "Atlas" im Startmenue an (nur fuer dich, keine Adminrechte noetig).
rem Danach findest du Atlas ueber die Windows-Suche. Nach dem Verschieben oder
rem Umbenennen des Ordners einfach nochmal doppelklicken.
cd /d "%~dp0"
powershell -NoProfile -Command ^
  "$dir = (Get-Location).Path;" ^
  "$lnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Atlas.lnk';" ^
  "$s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk);" ^
  "$s.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe';" ^
  "$s.Arguments = '\"' + (Join-Path $dir 'Atlas.vbs') + '\"';" ^
  "$s.WorkingDirectory = $dir;" ^
  "$s.IconLocation = (Join-Path $dir 'ui\icon.ico') + ',0';" ^
  "$s.Description = 'Atlas - KI-Chat mit Qwen 4, Websuche und Obsidian-Vault';" ^
  "$s.Save();" ^
  "Write-Host ('Startmenue-Eintrag angelegt: ' + $lnk)"
pause
