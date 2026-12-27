@echo off
rem ---------------------------------------------------------------------------
rem Makes sure the PostgreSQL container "school-postgres" is running.
rem SAFE: never deletes containers, volumes or data.
rem  - already running            -> nothing to do
rem  - exists but stopped         -> docker start (this also adopts a container created earlier by hand)
rem  - does not exist             -> docker compose up -d (creates it with a persistent volume)
rem Exit code 0 = database is accepting connections.
rem ---------------------------------------------------------------------------
setlocal EnableExtensions

docker info >nul 2>&1
if errorlevel 1 goto :no_docker

set "STATE="
for /f "delims=" %%S in ('docker inspect -f "{{.State.Status}}" school-postgres 2^>nul') do set "STATE=%%S"

if /i "%STATE%"=="running" goto :wait
if defined STATE goto :start_existing

echo Creating the PostgreSQL container with a persistent volume...
docker compose -f "%~dp0..\docker-compose.yml" up -d postgres
if errorlevel 1 goto :compose_failed
goto :wait

:start_existing
echo Starting the existing PostgreSQL container school-postgres (your data is kept)...
docker start school-postgres >nul
if errorlevel 1 goto :compose_failed
goto :wait

:wait
echo Waiting for PostgreSQL to accept connections...
set /a TRIES=0
:waitloop
docker exec school-postgres pg_isready -h localhost >nul 2>&1
if not errorlevel 1 goto :ready
set /a TRIES+=1
if %TRIES% GEQ 40 goto :timeout
ping -n 3 127.0.0.1 >nul
goto :waitloop

:ready
echo PostgreSQL is ready.
exit /b 0

:no_docker
echo.
echo [ERROR] Docker is not running or is not installed.
echo         Start Docker Desktop, wait until it shows "Engine running", then run this script again.
exit /b 1

:compose_failed
echo.
echo [ERROR] Could not start the database container.
echo         Common causes:
echo           - Port 5432 is already used by another PostgreSQL on this computer. Stop that service or
echo             set POSTGRES_PORT in a root .env file and update DATABASE_URL in backend\.env.
echo           - A container named school-postgres exists in a broken state. Run: docker logs school-postgres
echo         Your data was NOT modified.
exit /b 1

:timeout
echo.
echo [ERROR] PostgreSQL did not become ready in time. See the messages above, or run: docker logs school-postgres
exit /b 1
