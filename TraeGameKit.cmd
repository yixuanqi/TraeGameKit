@echo off
setlocal
cd /d "%~dp0"
node desktop.mjs listen
pause
