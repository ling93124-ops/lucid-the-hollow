@echo off
cd /d "%~dp0"
echo.
echo   LUCID: THE HOLLOW
 echo.
if not defined ADMIN_KEY (
  set /p ADMIN_KEY=Set a private global admin key (leave blank to disable admin): 
)
node server.js
if errorlevel 1 (
  echo.
  echo The server could not start. Make sure Node.js 18+ is installed.
)
pause
