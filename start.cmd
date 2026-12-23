@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Serve Node.js 24 o superiore: https://nodejs.org & pause & exit /b 1)
if not exist node_modules call npm install --no-fund --no-audit || (pause & exit /b 1)
if not exist dist call npm run build || (pause & exit /b 1)
start "" http://localhost:4790
node server/main.ts
pause
