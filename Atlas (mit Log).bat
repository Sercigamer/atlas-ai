@echo off
rem Wie Atlas.vbs, aber mit sichtbarem Fenster fuer Fehlermeldungen.
cd /d "%~dp0"
node server\server.js --open
pause
