@echo off
rem ---------------------------------------------------------------------------
rem First-time setup. SAFE to run again at any time: it never deletes data,
rem never overwrites your backend\.env (except replacing a missing or weak JWT_SECRET),
rem and seeding only adds demo rows that are missing.
rem Usage: setup.bat            (add "nopause" as first argument to skip the final pause)
rem ---------------------------------------------------------------------------
setlocal EnableExtensions
cd /d "%~dp0"

echo.
echo ===== School Attendance Management System - setup =====
echo.

echo [1/7] Checking Node.js...
where node >nul 2>&1
if errorlevel 1 goto :no_node
node -e "process.exit(parseInt(process.versions.node)>=20?0:1)"
if errorlevel 1 goto :old_node
for /f "delims=" %%V in ('node -v') do echo       Node.js %%V found.
where npm >nul 2>&1
if errorlevel 1 goto :no_node

echo [2/7] Starting PostgreSQL in Docker...
call "%~dp0scripts\db-up.bat"
if errorlevel 1 goto :failed

echo [3/7] Creating environment files...
pushd backend
call npm run env:init
if errorlevel 1 ( popd & goto :failed )
popd
if not exist "frontend\.env" (
  copy /y "frontend\.env.example" "frontend\.env" >nul
  echo       Created frontend\.env
) else (
  echo       frontend\.env already exists - kept.
)

echo [4/7] Installing backend packages (this can take a few minutes)...
pushd backend
call npm install
if errorlevel 1 ( popd & goto :failed )
popd

echo [5/7] Installing frontend packages (this can take a few minutes)...
pushd frontend
call npm install
if errorlevel 1 ( popd & goto :failed )
popd

echo [6/7] Applying database migrations (existing data is preserved)...
pushd backend
call npm run db:migrate
if errorlevel 1 ( popd & goto :failed )

echo [7/7] Adding demo data (only what is missing; passwords are never reset)...
call npm run db:seed
if errorlevel 1 ( popd & goto :failed )
popd

echo.
echo ===== Setup complete =====
echo   Start the app:  start.bat
echo   Stop the app:   stop.bat
echo   Web app:        http://localhost:5173
echo   API health:     http://localhost:5000/api/health
echo   Demo logins:    admin / School@123    teacher1 / School@123
echo   Note: WhatsApp notifications run in SIMULATION mode - no real messages are sent.
echo.
if /i not "%~1"=="nopause" pause
exit /b 0

:no_node
echo.
echo [ERROR] Node.js / npm was not found. Install the LTS version from https://nodejs.org , then open a NEW Command Prompt and run setup.bat again.
if /i not "%~1"=="nopause" pause
exit /b 1

:old_node
echo.
echo [ERROR] Node.js 20 or newer is required. Install the current LTS from https://nodejs.org and run setup.bat again.
if /i not "%~1"=="nopause" pause
exit /b 1

:failed
echo.
echo [ERROR] Setup stopped because a step failed. Read the message above, fix it, and run setup.bat again - it is safe to repeat.
if /i not "%~1"=="nopause" pause
exit /b 1
