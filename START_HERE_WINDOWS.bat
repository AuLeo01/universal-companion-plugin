@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows-launcher.ps1"
set "RESULT=%ERRORLEVEL%"
echo.
if "%RESULT%"=="0" (
  echo 完成。按任意鍵關閉。
  echo Finished. Press any key to close.
) else (
  echo 尚未完成。請照上面的訊息處理，按任意鍵關閉。
  echo Did not finish. Follow the messages above. Press any key to close.
)
pause >nul
exit /b %RESULT%
