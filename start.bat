@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js가 필요합니다. https://nodejs.org 에서 LTS 버전을 설치한 뒤 다시 실행하세요. & pause & exit /b 1)
where claude >nul 2>nul || echo [주의] Claude Code를 찾지 못했습니다. 설치 방법은 README를 확인하세요.
if not exist node_modules (
  echo 처음 실행이라 필요한 파일을 설치합니다...
  call npm install
)
call npm start
