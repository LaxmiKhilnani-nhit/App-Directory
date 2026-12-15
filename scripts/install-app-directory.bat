@echo off
:: App Directory client installer.
:: Works two ways:
::   - Intune package: "App Directory.exe" sits next to this script - it is copied, no download.
::   - Shared link: the script downloads the client from the server, then launches it.
:: Installs to %LOCALAPPDATA%\Programs\AppDirectory (no admin rights) and launches the
:: client once so it creates the desktop / Start Menu shortcuts and caches identity.
:: Idempotent: an existing install is not overwritten; the client self-updates.
setlocal EnableExtensions
set "LOG=%TEMP%\app-directory-install.log"
set "SRC=%~dp0App Directory.exe"
set "DEST=%LOCALAPPDATA%\Programs\AppDirectory"
set "EXE=%DEST%\App Directory.exe"
if not defined APPDIR_SERVER set "APPDIR_SERVER=http://172.168.50.50:8090"

echo [%DATE% %TIME%] install start (dest="%EXE%" server=%APPDIR_SERVER%)>>"%LOG%"

if exist "%EXE%" (
  echo [%DATE% %TIME%] already installed - skipping download>>"%LOG%"
  goto run
)

if not exist "%DEST%" mkdir "%DEST%" 2>nul
if not exist "%DEST%" (
  echo [%DATE% %TIME%] ERROR: cannot create "%DEST%">>"%LOG%"
  exit /b 1
)

if exist "%SRC%" (
  echo [%DATE% %TIME%] copying bundled client>>"%LOG%"
  copy /y "%SRC%" "%EXE%" >nul 2>&1
) else (
  echo [%DATE% %TIME%] downloading client from %APPDIR_SERVER%>>"%LOG%"
  where curl >nul 2>&1
  if not errorlevel 1 (
    curl -L -s -f -o "%EXE%" "%APPDIR_SERVER%/download/app-directory.exe"
  ) else (
    powershell -NoProfile -Command "Invoke-WebRequest -Uri '%APPDIR_SERVER%/download/app-directory.exe' -OutFile '%EXE%' -UseBasicParsing"
  )
)

if not exist "%EXE%" (
  echo [%DATE% %TIME%] ERROR: client not available - no bundled exe and the download failed>>"%LOG%"
  exit /b 1
)
echo [%DATE% %TIME%] client installed at "%EXE%">>"%LOG%"

:run
start "" "%EXE%"
echo [%DATE% %TIME%] launched - success>>"%LOG%"
exit /b 0
