@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 22 veya ustu gerekli.
  pause
  exit /b 1
)
if not exist "node_modules\imapflow\package.json" (
  call npm.cmd ci --ignore-scripts --no-fund
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
node server.mjs
if errorlevel 1 pause
