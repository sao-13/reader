@echo off
title Reader
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Reader needs Node.js. Install it from https://nodejs.org and try again.
  pause
  exit /b
)
node server.js --open
pause
