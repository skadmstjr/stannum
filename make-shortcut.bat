@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" (
  echo 먼저 start.bat을 한 번 실행해서 설치를 마친 뒤 다시 실행하세요.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$d=(Get-Location).Path; $w=New-Object -ComObject WScript.Shell; foreach($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))){ $s=$w.CreateShortcut((Join-Path $dir 'Stannum.lnk')); $s.TargetPath=(Join-Path $d 'node_modules\electron\dist\electron.exe'); $s.Arguments='\"'+$d+'\"'; $s.WorkingDirectory=$d; $s.IconLocation=(Join-Path $d 'icon.ico')+',0'; $s.Description='Stannum'; $s.Save() }"
if errorlevel 1 (
  echo 바로가기를 만들지 못했습니다.
  pause
  exit /b 1
)
echo 바탕화면과 시작 메뉴에 Stannum 바로가기를 만들었습니다.
timeout /t 3 >nul
