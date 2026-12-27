@echo off
rem ---------------------------------------------------------------------------
rem Starts database (if needed), applies pending migrations, then opens the API
rem and the web app in two windows. Does not delete anything.
rem ---------------------------------------------------------------------------
setlocal EnableExtensions
cd /d "%~dp0"

if not exist "backend\node_modules" goto :need_setup
if not exist "frontend\node_modules" goto :need_setup
if not exist "backend\.env" goto :need_setup

echo Starting PostgreSQL...
call "%~dp0scripts\db-up.bat"
if errorlevel 1 goto :failed

echo Applying pending database migrations...
pushd backend
call npm run db:migrate
if errorlevel 1 ( popd & goto :failed )
popd

netstat -ano | findstr /R /C:":5000 .*LISTENING" >nul 2>&1
if not errorlevel 1 echo [WARNING] Something is already listening on port 5000. If the API fails to start, run stop.bat first.
netstat -ano | findstr /R /C:":5173 .*LISTENING" >nul 2>&1
if not errorlevel 1 echo [WARNING] Something is already listening on port 5173. If the web app fails to start, run stop.bat first.

echo Starting the API window...
start "Attendance API" /D "%~dp0backend" cmd /k npm run dev
echo Starting the web app window...
start "Attendance Web" /D "%~dp0frontend" cmd /k npm run dev

echo Waiting a few seconds, then opening the browser...
ping -n 8 127.0.0.1 >nul
start "" "http://localhost:5173"

echo.
echo The app is starting. Keep the two new windows open while you use it.
echo   Web app:     http://localhost:5173
echo   API health:  http://localhost:5000/api/health
echo   Logins:      admin / School@123    teacher1 / School@123
echo   To stop:     stop.bat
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
