@echo off
REM Started by the repo's start.bat: get Market Lab ready (first run only) and serve it on MARKET_LAB_PORT (8820).
REM First run: its own .venv via uv, then ~5 years of daily prices and the swing backtest (5-20 minutes).
cd /d "%~dp0"
set PYTHONUTF8=1
if not defined MARKET_LAB_PORT set MARKET_LAB_PORT=8820
if not exist .venv\Scripts\python.exe (
  echo [market-lab] Setting up its Python environment ...
  call uv venv --quiet --python 3.12 .venv || exit /b 1
  call uv pip install --quiet --python .venv\Scripts\python.exe -r requirements.txt || exit /b 1
)
if not exist data\swing_summary.json (
  echo [market-lab] First run: downloading daily prices and running the backtest ^(5-20 min^) ...
  if not exist data mkdir data
  .venv\Scripts\python -m lab.setup || exit /b 1
)
.venv\Scripts\python -u app.py
