@echo off
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0upload_to_github.ps1"
if errorlevel 1 (
    echo.
    echo Upload encountered an error. Press any key to close...
    pause >nul
)
