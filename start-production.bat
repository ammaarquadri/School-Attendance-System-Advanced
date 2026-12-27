@echo off
rem ---------------------------------------------------------------------------
rem Production-style start: builds the web app, applies pending migrations, then runs ONE server
rem on http://localhost:5000 that serves both the API and the web app (no separate web window).
rem Safe: deletes nothing. Run setup.bat once first. Stop with stop.bat.
rem ---------------------------------------------------------------------------
setlocal EnableExtensions
cd /d "%~dp0"

if not exist "backend\node_modules" goto :need_setup
if not exist "frontend\node_modules" goto :need_setup
if not exist "backend\.env" goto :need_setup

echo [1/4] Starting PostgreSQL...
call "%~dp0scripts\db-up.bat"
if errorlevel 1 goto :failed

echo [2/4] Applying pending database migrations...
pushd backend
call npm run db:migrate
if errorlevel 1 ( popd & goto :failed )
popd

echo [3/4] Building the web app (this can take a minute)...
pushd frontend
call npm run build
if errorlevel 1 ( popd & goto :failed )
popd

netstat -ano | findstr /R /C:":5000 .*LISTENING" >nul 2>&1
if not errorlevel 1 echo [WARNING] Something is already listening on port 5000. If the server fails to start, run stop.bat first.

echo [4/4] Starting the server window...
start "Attendance (production)" /D "%~dp0backend" cmd /k "set NODE_ENV=production&& npm start"
echo Waiting a few seconds, then opening the browser...
ping -n 6 127.0.0.1 >nul
start "" "http://localhost:5000"

echo.
echo The app is running at http://localhost:5000  (API health: http://localhost:5000/api/health)
echo Keep the server window open while you use it. To stop: stop.bat
echo Note: WhatsApp notifications stay in SIMULATION mode unless you configure backend\.env.
echo.
if /i not "%~1"=="nopause" pause
exit /b 0

:need_setup
echo.
echo [ERROR] The project has not been set up yet (missing packages or backend\.env). Run setup.bat first.
if /i not "%~1"=="nopause" pause
exit /b 1

:failed
echo.
echo [ERROR] Start-up stopped. Read the message above. Nothing was deleted.
if /i not "%~1"=="nopause" pause
exit /b 1
