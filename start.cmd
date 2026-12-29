@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Serve Node.js 24 o superiore ^(Node.js 24 or later is needed^): https://nodejs.org & pause & exit /b 1)
rem on one line: an update can replace this file while it runs
node scripts\start.mjs & pause & exit /b
