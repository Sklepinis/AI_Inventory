@echo off
rem Starts AI Inventory: https://localhost on this PC, and the same app (same data) for phones on the same Wi-Fi.
rem   start.bat        the app (Docker)
rem   start.bat dev    also the development servers (http://localhost:5173, separate development data)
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

rem keep the HTTPS certificate valid for this PC's current network address (phones on the same Wi-Fi)
set PY=backend\.venv\Scripts\python.exe
if not exist "%PY%" set PY=python
"%PY%" tools\lan_cert.py

set COMPOSE_BAKE=false
docker compose up -d
rem pick up a renewed certificate without restarting anything
docker compose exec -T web nginx -s reload >nul 2>&1

echo Waiting for the app...
:waitapp
timeout /t 2 /nobreak >nul
curl.exe -sk -o nul -m 3 https://localhost/api/health
if errorlevel 1 goto waitapp

if /i "%1"=="dev" (
  echo Starting the development servers...
  start "Inventory API (dev)" /d "%~dp0backend" cmd /k ".venv\Scripts\python -m uvicorn app.main:app --host 0.0.0.0 --port 8000"
  start "Inventory website (dev)" /d "%~dp0frontend" cmd /k "npm run dev -- --host"
)

start "" https://localhost

echo.
echo  ============================================================
echo   AI Inventory is running.
echo.
echo   This PC:  https://localhost
for /f "usebackq delims=" %%u in (`powershell -NoProfile -Command "try { (Get-Content certs\lan.json -Raw | ConvertFrom-Json).urls -join '   ' } catch { '' }"`) do echo   Phone:    %%u   (same Wi-Fi)
echo.
echo   In the app: profile menu - "Open on phone" shows a QR code.
if /i "%1"=="dev" echo   Development version: http://localhost:5173 (its own data)
echo  ============================================================
echo.
pause
