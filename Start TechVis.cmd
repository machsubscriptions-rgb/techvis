@echo off
rem Starts TechVis on this computer: double-click this file. Anything after the name is passed to the server,
rem for example:  "Start TechVis.cmd" --auth=accounts
rem Another port, if 8790 is taken:  set PORT=8791 and then run it.
setlocal
title TechVis
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto nonode
for /f "tokens=1 delims=v." %%v in ('node -v') do set "NODEMAJOR=%%v"
if %NODEMAJOR% LSS 20 goto oldnode

if exist "server\node_modules" goto run
echo First run: fetching the server's optional parts. This happens once and takes a minute.
pushd server
call npm install --omit=dev --no-audit --no-fund --loglevel=error || echo Some optional parts did not install. TechVis still runs; the remote viewport and server stills need them.
popd

:run
if not defined PORT set "PORT=8790"
rem The remote viewport and server stills draw in a hidden Chrome. Without Chrome, Microsoft Edge is used.
set "TV_RENDER_CHANNEL="
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" goto haschrome
if exist "%LocalAppData%\Google\Chrome\Application\chrome.exe" goto haschrome
if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" goto haschrome
set "TV_RENDER_CHANNEL=msedge"
:haschrome
echo.
echo   TechVis is starting at http://127.0.0.1:%PORT%/
echo   Only this computer can open it. Your projects are kept in the server\data folder here.
echo   Keep this window open while you use TechVis. Close it to stop.
echo.
if not defined TV_NO_BROWSER start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process 'http://127.0.0.1:%PORT%/'"
node server\server.mjs %*
echo.
echo TechVis has stopped.
pause
exit /b

:nonode
echo TechVis needs Node.js 20 or newer, which is free.
echo Install the LTS version from https://nodejs.org (the page is opening now), then double-click this file again.
start "" https://nodejs.org/en/download
pause
exit /b 1

:oldnode
echo This computer has Node.js %NODEMAJOR%. TechVis needs Node.js 20 or newer.
echo Install the LTS version from https://nodejs.org (the page is opening now), then double-click this file again.
start "" https://nodejs.org/en/download
pause
exit /b 1
