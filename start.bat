@echo off
REM One-click start for Windows: double-click this file. Builds the web UI (only when the code changed)
REM and runs the production build, not the dev server.

REM Run inside "cmd /k" so this window never closes on its own, even when a step fails:
REM its messages stay readable, and it closes only when you say so.
if /i not "%~1"=="--inner" (
  cmd /k ""%~f0" --inner"
  exit /b
)
setlocal
cd /d "%~dp0"
title nselab start

REM Node.js 20+ (needed by Next.js 16), Python 3.11+ and uv all need Windows 10 or newer.
set WINMAJOR=
for /f "tokens=2 delims=[]" %%v in ('ver') do set "WINVERSTR=%%v"
for /f "tokens=2 delims=. " %%m in ("%WINVERSTR%") do set WINMAJOR=%%m
if defined WINMAJOR if %WINMAJOR% LSS 10 (
  echo [nselab] This PC runs Windows %WINVERSTR%.
  echo [nselab] nselab needs Windows 10 or newer: Node.js 20, Python 3.11 and uv do not run on Windows 7 / 8 / 8.1.
  goto :waitstop
)
set "PATH=%USERPROFILE%\.local\bin;%PATH%"

REM Already running (double-clicked twice)? Then just open it.
if not exist .run mkdir .run
if exist .run\ports.bat call .run\ports.bat
if defined RUN_WEB_PORT (
  tasklist /FI "WINDOWTITLE eq nselab web*" 2>nul | find /i "cmd.exe" >nul
  if not errorlevel 1 set RUNNING_URL=http://localhost:%RUN_WEB_PORT%
)
REM Running, but the code changed since its build? Stop it and start again with a fresh build.
if defined RUNNING_URL (
  node web\scripts\build-if-needed.mjs %RUN_ENGINE_PORT% --check
  if errorlevel 10 (
    echo [nselab] Restarting with a fresh build ...
    taskkill /FI "WINDOWTITLE eq nselab engine*" /T /F >nul 2>nul
    taskkill /FI "WINDOWTITLE eq nselab web*" /T /F >nul 2>nul
    set RUNNING_URL=
    timeout /t 2 /nobreak >nul
  )
)
if defined RUNNING_URL (
  call :market
  powershell -NoProfile -Command "try{Invoke-WebRequest -UseBasicParsing http://localhost:%RUN_ENGINE_PORT%/health | Out-Null; exit 0}catch{exit 1}"
  if errorlevel 1 start "nselab engine" /min cmd /c "cd /d "%~dp0engine" && uv run uvicorn nselab.api:app --host 127.0.0.1 --port %RUN_ENGINE_PORT% --log-level warning"
  pushd web & call node scripts\build-extension.mjs & popd
  echo [nselab] Already running. Opening %RUNNING_URL%
  start "" %RUNNING_URL%
  goto :waitstop
)

REM Pick the first free port at or above the defaults, so a busy port never blocks the start.
set "FREEPORT=$l=[Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port; $p=[int]$env:START; while($l -contains $p){$p++}; $p"
REM The engine's address is built into the web app, so keep last build's engine port when it is free.
set START=8765
if exist web\.next\nselab-engine-port set /p START=<web\.next\nselab-engine-port
for /f %%p in ('powershell -NoProfile -Command "%FREEPORT%"') do set ENGINE_PORT=%%p
set START=3210
for /f %%p in ('powershell -NoProfile -Command "%FREEPORT%"') do set WEB_PORT=%%p

where uv >nul 2>nul
if errorlevel 1 (
  echo [nselab] Installing uv ^(Python package manager^) ...
  powershell -ExecutionPolicy ByPass -NoProfile -Command "irm https://astral.sh/uv/install.ps1 | iex"
  set "PATH=%USERPROFILE%\.local\bin;%PATH%"
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [nselab] Installing Node.js LTS with winget ...
  winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
  if errorlevel 1 (
    echo [nselab] Please install Node.js LTS from https://nodejs.org and run this again.
    pause
    exit /b 1
  )
  set "PATH=%ProgramFiles%\nodejs;%PATH%"
)

echo [nselab] Python dependencies ...
pushd engine
call uv sync --quiet || (echo uv sync failed & pause & exit /b 1)
popd

REM Web packages: install on the first run and whenever package.json changed since the last install.
set NEED_NPM=
if not exist web\node_modules set NEED_NPM=1
if not defined NEED_NPM powershell -NoProfile -Command "if((Get-Item web\package.json).LastWriteTime -gt (Get-Item web\node_modules).LastWriteTime){exit 1}" || set NEED_NPM=1
if defined NEED_NPM (
  echo [nselab] Web dependencies ^(first run takes a minute^) ...
  pushd web
  call npm install --no-audit --no-fund || (echo npm install failed & pause & exit /b 1)
  popd
  powershell -NoProfile -Command "(Get-Item web\node_modules).LastWriteTime=Get-Date"
)

(echo set RUN_ENGINE_PORT=%ENGINE_PORT%& echo set RUN_WEB_PORT=%WEB_PORT%) > .run\ports.bat
echo [nselab] Starting engine on http://localhost:%ENGINE_PORT%
start "nselab engine" /min cmd /c "cd /d "%~dp0engine" && uv run uvicorn nselab.api:app --host 127.0.0.1 --port %ENGINE_PORT% --log-level warning"

pushd web
call node scripts\build-if-needed.mjs %ENGINE_PORT% || (echo [nselab] Web build failed, see above. & popd & pause & exit /b 1)
popd
rem TradingView extension (tv-extension\dist, loaded once in chrome://extensions): rebuilt on every start
pushd web
call node scripts\build-extension.mjs || echo [nselab] TradingView extension build failed, see above. The apps still start.
popd

echo [nselab] Starting web UI on http://localhost:%WEB_PORT%
start "nselab web" /min cmd /c "cd /d "%~dp0web" && npx next start -p %WEB_PORT%"
call :market

powershell -NoProfile -Command "for($i=0;$i -lt 180;$i++){try{Invoke-WebRequest -UseBasicParsing http://localhost:%WEB_PORT% | Out-Null; break}catch{Start-Sleep 1}}"
start "" http://localhost:%WEB_PORT%
echo [nselab] Running at http://localhost:%WEB_PORT%  (engine on %ENGINE_PORT%, Market Lab on http://localhost:8820)
goto :waitstop

REM Wait for the user: "stop" stops every nselab window; "exit" (or closing this window) leaves it running.
:waitstop
echo.
echo [nselab] Type  stop  and press Enter to stop nselab.
echo [nselab] Type  exit  (or close this window) to leave it running in the background.
:waitloop
set "CMDIN="
set /p "CMDIN=nselab> "
if /i "%CMDIN%"=="stop" (
  call "%~dp0stop.bat"
  echo [nselab] You can close this window now.
  exit /b 0
)
if /i "%CMDIN%"=="exit" exit
goto :waitloop

REM Market Lab (market-lab\, a second app) on 8820, the address the top bar links to. The first run downloads
REM its data (5-20 min) in its own minimized window.
:market
powershell -NoProfile -Command "try{Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://localhost:8820/api/status | Out-Null; exit 0}catch{exit 1}"
if errorlevel 1 (
  echo [nselab] Starting Market Lab on http://localhost:8820 ^(first run downloads its data: 5-20 min^)
  start "nselab market" /min cmd /c "cd /d "%~dp0market-lab" && serve.bat"
) else (
  echo [nselab] Market Lab is already running on http://localhost:8820
)
exit /b 0
