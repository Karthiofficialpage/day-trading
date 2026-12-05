@echo off
REM One-click start for Windows: double-click this file.
setlocal
cd /d "%~dp0"
set PATH=%USERPROFILE%\.local\bin;%PATH%

REM Already running (double-clicked twice)? Then just open it.
if not exist .run mkdir .run
if exist web\.next\dev\lock (
  for /f "usebackq delims=" %%u in (`powershell -NoProfile -Command "$l=Get-Content 'web\.next\dev\lock' -Raw | ConvertFrom-Json; if(Get-Process -Id $l.pid -ErrorAction SilentlyContinue){$l.appUrl}"`) do set RUNNING_URL=%%u
)
if defined RUNNING_URL (
  if exist .run\ports.bat call .run\ports.bat
  if defined RUN_ENGINE_PORT (
    powershell -NoProfile -Command "try{Invoke-WebRequest -UseBasicParsing http://localhost:%RUN_ENGINE_PORT%/health | Out-Null; exit 0}catch{exit 1}"
    if errorlevel 1 start "nselab engine" /min cmd /c "cd /d "%~dp0engine" && uv run uvicorn nselab.api:app --host 127.0.0.1 --port %RUN_ENGINE_PORT% --log-level warning"
  )
  echo [nselab] Already running. Opening %RUNNING_URL%
  start "" %RUNNING_URL%
  exit /b 0
)

REM Pick the first free port at or above the defaults, so a busy port never blocks the start.
set "FREEPORT=$l=[Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port; $p=[int]$env:START; while($l -contains $p){$p++}; $p"
set START=8765
for /f %%p in ('powershell -NoProfile -Command "%FREEPORT%"') do set ENGINE_PORT=%%p
set START=3210
for /f %%p in ('powershell -NoProfile -Command "%FREEPORT%"') do set WEB_PORT=%%p

where uv >nul 2>nul
if errorlevel 1 (
  echo [nselab] Installing uv ^(Python package manager^) ...
  powershell -ExecutionPolicy ByPass -NoProfile -Command "irm https://astral.sh/uv/install.ps1 | iex"
  set PATH=%USERPROFILE%\.local\bin;%PATH%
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

if not exist web\node_modules (
  echo [nselab] Web dependencies ^(first run takes a minute^) ...
  pushd web
  call npm install --no-audit --no-fund || (echo npm install failed & pause & exit /b 1)
  popd
)

(echo set RUN_ENGINE_PORT=%ENGINE_PORT%& echo set RUN_WEB_PORT=%WEB_PORT%) > .run\ports.bat
echo [nselab] Starting engine on http://localhost:%ENGINE_PORT%
start "nselab engine" /min cmd /c "cd /d "%~dp0engine" && uv run uvicorn nselab.api:app --host 127.0.0.1 --port %ENGINE_PORT% --log-level warning"

echo [nselab] Starting web UI on http://localhost:%WEB_PORT%
set "NEXT_PUBLIC_ENGINE_URL=http://localhost:%ENGINE_PORT%"
start "nselab web" /min cmd /c "cd /d "%~dp0web" && npx next dev -p %WEB_PORT%"

powershell -NoProfile -Command "for($i=0;$i -lt 180;$i++){try{Invoke-WebRequest -UseBasicParsing http://localhost:%WEB_PORT% | Out-Null; break}catch{Start-Sleep 1}}"
start "" http://localhost:%WEB_PORT%
echo [nselab] Running at http://localhost:%WEB_PORT%  (engine on %ENGINE_PORT%)
echo [nselab] To stop: close the two minimized "nselab" windows, or run stop.bat
pause
