@echo off
setlocal enabledelayedexpansion
title ICE & COLD STORE PRO ERP

echo ==================================================
echo   ICE ^& COLD STORE PRO ERP - Laptop Launcher
echo ==================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed.
  echo Please install Node.js v22 LTS from https://nodejs.org/ and run this file again.
  pause
  exit /b 1
)

if not exist ".env" (
  echo Creating .env configuration with random AUTH_SECRET...
  for /f "delims=" %%A in ('node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"') do set GEN_SECRET=%%A
  (
    echo PORT=3000
    echo NODE_ENV=production
    echo DATABASE_PATH=./data/erp.sqlite
    echo AUTH_SECRET=!GEN_SECRET!
  ) > .env
)

if not exist "node_modules" (
  echo Installing dependencies...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

if not exist "dist" (
  echo Building production app...
  call npm run build
  if errorlevel 1 (
    echo [ERROR] npm run build failed.
    pause
    exit /b 1
  )
)

echo.
echo Starting server on port 3000...
echo Open on this laptop:  http://localhost:3000
for /f "delims=" %%I in ('node -e "const os=require('os');for(const list of Object.values(os.networkInterfaces())){for(const n of list||[]){if(n.family==='IPv4'&&!n.internal){console.log(n.address);process.exit(0);}}}"') do (
  echo Share on same Wi-Fi:  http://%%I:3000
)
echo.
echo Keep this window open while people are using the software.
echo Press Ctrl+C to stop the server.
echo.

call npm start
pause
