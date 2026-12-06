@echo off
rem Starts the dashboard at http://localhost:8820 and opens it in the browser (MARKET_LAB_PORT changes the port).
cd /d "%~dp0"
set PYTHONUTF8=1
if not defined MARKET_LAB_PORT set MARKET_LAB_PORT=8820
if not exist .venv\Scripts\python.exe (echo Run install.bat first. & pause & exit /b 1)
start "" http://localhost:%MARKET_LAB_PORT%
.venv\Scripts\python -u app.py
