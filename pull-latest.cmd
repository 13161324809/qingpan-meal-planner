@echo off
setlocal
cd /d "%~dp0"

set "mealNode=node"
where node >nul 2>&1
if errorlevel 1 set "mealNode=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
"%mealNode%" --version >nul 2>&1
if errorlevel 1 (
  echo Node.js is required. Install Node.js and try again.
  goto failed
)

"%mealNode%" pull-latest.cjs
if errorlevel 1 goto failed
goto finished

:failed
echo.
echo Update stopped. Keep this output for troubleshooting.
set "pullExitCode=1"

:finished
if not defined pullExitCode set "pullExitCode=0"
if /i not "%~1"=="--no-pause" pause
exit /b %pullExitCode%
