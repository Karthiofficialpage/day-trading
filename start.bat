@echo off
REM One-click start for Windows: double-click this file.
setlocal
cd /d "%~dp0"
set ENGINE_PORT=8765
set WEB_PORT=3210
set PATH=%USERPROFILE%\.local\bin;%PATH%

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

echo [nselab] Starting engine on http://localhost:%ENGINE_PORT%
start "nselab engine" /min cmd /c "cd /d "%~dp0engine" && uv run uvicorn nselab.api:app --host 127.0.0.1 --port %ENGINE_PORT% --log-level warning"

echo [nselab] Starting web UI on http://localhost:%WEB_PORT%
start "nselab web" /min cmd /c "cd /d "%~dp0web" && npx next dev -p %WEB_PORT%"

powershell -NoProfile -Command "for($i=0;$i -lt 120;$i++){try{Invoke-WebRequest -UseBasicParsing http://localhost:%WEB_PORT% | Out-Null; break}catch{Start-Sleep 1}}"
start "" http://localhost:%WEB_PORT%
echo [nselab] Running at http://localhost:%WEB_PORT%
echo [nselab] To stop: close the two minimized "nselab" windows, or run stop.bat
pause
