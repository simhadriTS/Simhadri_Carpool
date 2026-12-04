@echo off
title Simhadri Car Pool
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Please install Node.js LTS and try again. & pause & exit /b 1)
node server.js --port 8080
pause
