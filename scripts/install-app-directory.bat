@echo off
:: App Directory client installer for Intune (user context).
:: Package this script together with "App Directory.exe" (same folder).
:: Copies the client to %LOCALAPPDATA%\Programs\AppDirectory and launches it
:: once so it creates the desktop / Start Menu shortcuts and caches identity.
:: Idempotent: an existing install is not overwritten; the client self-updates
:: from the server on launch.
setlocal EnableExtensions
set "LOG=%TEMP%\app-directory-install.log"
set "SRC=%~dp0App Directory.exe"
set "DEST=%LOCALAPPDATA%\Programs\AppDirectory"
set "EXE=%DEST%\App Directory.exe"

echo [%DATE% %TIME%] install start (src="%SRC%" dest="%EXE%")>>"%LOG%"

if exist "%EXE%" (
  echo [%DATE% %TIME%] already installed - skipping copy>>"%LOG%"
  goto run
)

if not exist "%SRC%" (
  echo [%DATE% %TIME%] ERROR: source exe not found next to the script>>"%LOG%"
  exit /b 1
)

if not exist "%DEST%" mkdir "%DEST%" 2>nul
if not exist "%DEST%" (
  echo [%DATE% %TIME%] ERROR: cannot create "%DEST%">>"%LOG%"
  exit /b 1
)

copy /y "%SRC%" "%EXE%" >nul 2>&1
if not exist "%EXE%" (
  echo [%DATE% %TIME%] ERROR: copy failed>>"%LOG%"
  exit /b 1
)
echo [%DATE% %TIME%] copied client to "%EXE%">>"%LOG%"

:run
start "" "%EXE%"
echo [%DATE% %TIME%] launched - success>>"%LOG%"
exit /b 0
