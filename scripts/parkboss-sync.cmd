@echo off
rem Windows Task Scheduler: save parkboss free-space history to the database (log: data\parkboss-sync.log)
cd /d "%~dp0.."
"C:\Program Files\nodejs\node.exe" --env-file=.env scripts\parkboss-sync.mjs >> data\parkboss-sync.log 2>&1
