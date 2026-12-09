@echo off
rem Starts the whole system: Docker version (https://localhost), dev version (http://localhost:5173)
rem and the phone tunnel. Each server runs in its own window - close a window to stop that server.
cd /d "%~dp0"

echo Starting Docker...
docker info >nul 2>&1
if not errorlevel 1 goto dockerready
if exist "%LOCALAPPDATA%\Programs\DockerDesktop\Docker Desktop.exe" start "" "%LOCALAPPDATA%\Programs\DockerDesktop\Docker Desktop.exe"
if exist "C:\Program Files\Docker\Docker\Docker Desktop.exe" start "" "C:\Program Files\Docker\Docker\Docker Desktop.exe"
echo Waiting for Docker to start - this can take a minute...
:waitdocker
timeout /t 3 /nobreak >nul
docker info >nul 2>&1
if errorlevel 1 goto waitdocker
:dockerready
set COMPOSE_BAKE=false
docker compose up -d

echo Starting the dev servers...
start "Inventory API (dev)" /d "%~dp0backend" cmd /k ".venv\Scripts\python -m uvicorn app.main:app --host 0.0.0.0 --port 8000"
start "Inventory website (dev)" /d "%~dp0frontend" cmd /k "npm run dev -- --host"

echo Starting the phone tunnel...
start "Phone link" cmd /k "cloudflared tunnel --url https://localhost --no-tls-verify"

echo.
echo  Computer:  http://localhost:5173   (Docker version: https://localhost)
echo  Phone:     look in the "Phone link" window for the https://....trycloudflare.com address
echo.
pause
