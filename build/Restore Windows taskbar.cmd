@echo off
rem Brings the normal Windows taskbar back if Nocturne was closed in an unusual way.
echo Closing Nocturne (if it is running)...
taskkill /f /im Nocturne.exe >nul 2>&1
if exist "%APPDATA%\Nocturne\autohide-changed.flag" (
  echo Turning taskbar auto-hide back off...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$p='HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StuckRects3'; $v=(Get-ItemProperty $p).Settings; $v[8]=2; Set-ItemProperty $p -Name Settings -Value $v"
  del "%APPDATA%\Nocturne\autohide-changed.flag"
)
echo Restarting Windows Explorer...
taskkill /f /im explorer.exe >nul 2>&1
start explorer.exe
echo Done. Your normal taskbar should be back.
timeout /t 3 >nul
