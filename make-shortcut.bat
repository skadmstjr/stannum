@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" (
  echo Run start.bat once to finish installing, then run this again.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$d=(Get-Location).Path; $w=New-Object -ComObject WScript.Shell; foreach($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))){ $s=$w.CreateShortcut((Join-Path $dir 'Stannum.lnk')); $s.TargetPath=(Join-Path $d 'node_modules\electron\dist\electron.exe'); $s.Arguments='\"'+$d+'\"'; $s.WorkingDirectory=$d; $s.IconLocation=(Join-Path $d 'icon.ico')+',0'; $s.Description='Stannum'; $s.Save() }"
if errorlevel 1 (
  echo Could not create the shortcuts.
  pause
  exit /b 1
)
echo Created Stannum shortcuts on the desktop and in the Start menu.
timeout /t 3 >nul
