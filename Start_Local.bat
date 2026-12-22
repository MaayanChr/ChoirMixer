@echo off
cd /d "%~dp0"
py -3 -c "import sys" >nul 2>&1
if not errorlevel 1 (
    py -3 LocalServer.py
) else (
    python LocalServer.py
)
if errorlevel 1 pause
