@echo off
rem ---------------------------------------------------------------------------
rem Stops the API and web app (only node.exe processes listening on ports 5000 and 5173)
rem and stops the database container. YOUR DATA IS KEPT: this uses "docker stop",
rem never "docker rm" or "down -v". Run start.bat to continue where you left off.
rem ---------------------------------------------------------------------------
setlocal EnableExtensions
cd /d "%~dp0"

echo Stopping API and web app...
for %%P in (5000 5173) do (
  for /f "tokens=5" %%A in ('netstat -ano ^| findstr /R /C:":%%P .*LISTENING"') do (
    tasklist /FI "PID eq %%A" /FI "IMAGENAME eq node.exe" 2>nul | find /I "node.exe" >nul
    if not errorlevel 1 (
      taskkill /PID %%A /T /F >nul 2>&1
      echo   Stopped node process %%A on port %%P.
    )
  )
)

docker info >nul 2>&1
if errorlevel 1 goto :no_docker
echo Stopping the PostgreSQL container (data is kept in its Docker volume)...
docker stop school-postgres >nul 2>&1
if errorlevel 1 (
  echo   The database container was not running.
) else (
  echo   Database stopped.
)
goto :done

:no_docker
echo Docker is not running, so the database was left as it is.

:done
echo.
echo Stopped. You can close the two "Attendance" windows. Run start.bat to start again.
if /i not "%~1"=="nopause" pause
exit /b 0
