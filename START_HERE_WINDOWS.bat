@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows-launcher.ps1"
set "RESULT=%ERRORLEVEL%"
echo.
if "%RESULT%"=="0" (
  echo Installation check finished. Press any key to close.
) else (
  echo Installation or check did not finish. Follow the messages above. Press any key to close.
)
pause >nul
exit /b %RESULT%
