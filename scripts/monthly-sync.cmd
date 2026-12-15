@echo off
rem Windows Task Scheduler: add free (fee 0) cars to the monthly list every 15 minutes (log: data\monthly-sync.log)
cd /d "%~dp0.."
"C:\Program Files\nodejs\node.exe" --env-file=.env scripts\monthly-sync.mjs >> data\monthly-sync.log 2>&1
