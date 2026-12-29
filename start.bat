@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is required. Install the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
where claude >nul 2>nul || echo [Note] Claude Code was not found. You can set up an AI in the Setup Guide.
if not exist node_modules (
  echo First run: installing the required files...
  call npm install
)
call npm start
