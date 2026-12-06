@echo off
taskkill /FI "WINDOWTITLE eq nselab engine*" /T /F >nul 2>nul
taskkill /FI "WINDOWTITLE eq nselab web*" /T /F >nul 2>nul
taskkill /FI "WINDOWTITLE eq nselab market*" /T /F >nul 2>nul
echo nselab stopped.
