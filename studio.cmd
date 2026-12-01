@echo off
rem posts studio: starts the UI server (if it is not running yet) in a minimized window, then opens the browser.
chcp 65001 >nul
cd /d "%~dp0"
curl -s -o nul http://localhost:4747/ && goto open
start "posts studio" /min cmd /k node posts.mjs ui
:wait
ping -n 2 127.0.0.1 >nul
curl -s -o nul http://localhost:4747/ || goto wait
:open
start "" http://localhost:4747/#/approvals
