@echo off
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
set "PCE_ROOT=%CD%"
set "PCE_PACKAGE=klayout-0.30.14-win64"
set "PCE_ZIP=%PCE_PACKAGE%.zip"
set "PCE_SHA=04fecd0b7386f3cd4d601f0a3082d3714e69ef2db415781736217433b1811c0d"
set "PCE_DIR=.tools\%PCE_PACKAGE%"
set "PCE_APP=%PCE_ROOT%\%PCE_DIR%\klayout_app.exe"
set "PCE_MODE=demo"
set "PCE_SOURCE="
set "PCE_VIEW=outputs\PCE.html"
set "PCE_GDS=data\array\crossbar.gds"
if /i "%~1"=="test" set "PCE_MODE=test"
if /i "%~1"=="test" goto checkfiles
if "%~1"=="" goto checkfiles
if not exist "%~f1" goto inputerror
if /i not "%~x1"==".gds" if /i not "%~x1"==".gds2" if /i not "%~x1"==".gdsii" goto inputerror
set "PCE_SOURCE=%~f1"
set "PCE_GDS=%~f1"
set "PCE_VIEW=outputs\PCE-local.html"

:checkfiles
if not exist "check_pc.py" goto unzipped
if not exist "viewer\index.html" goto unzipped
if not exist "data\array\crossbar.gds" goto unzipped
if not exist "data\sky130\SHA256SUMS" goto unzipped
if defined PCE_KLAYOUT_EXE goto custom
if exist "%PCE_DIR%\.pce-ready" if exist "%PCE_APP%" goto test
if exist "%PCE_DIR%" goto partial
if exist "%PCE_ZIP%" goto verify
echo Downloading official KLayout for Windows x64 to this folder [356 MiB].
echo https://www.klayout.org/downloads/Windows/%PCE_ZIP%
"%SystemRoot%\System32\curl.exe" -fL --proto "=https" --retry 2 --connect-timeout 30 -o "%PCE_ZIP%.part" "https://www.klayout.org/downloads/Windows/%PCE_ZIP%"
if errorlevel 1 goto download
ren "%PCE_ZIP%.part" "%PCE_ZIP%" || goto error

:verify
echo Verifying SHA-256...
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; if ((Get-FileHash -LiteralPath $env:PCE_ZIP -Algorithm SHA256).Hash -ne $env:PCE_SHA) { exit 1 }"
if errorlevel 1 goto hash
if not exist ".tools" mkdir ".tools"
if not exist ".tools" goto error
echo Extracting the portable application [1 GiB]. Please wait...
"%SystemRoot%\System32\tar.exe" -xf "%PCE_ZIP%" -C ".tools"
if errorlevel 1 goto partial
if not exist "%PCE_APP%" goto partial
> "%PCE_DIR%\.pce-ready" echo %PCE_SHA%
goto test

:custom
set "PCE_APP=%PCE_KLAYOUT_EXE%"
if not exist "%PCE_APP%" goto error

:test
echo Running PCE tests and reading three SKY130 layouts...
if not exist "outputs" mkdir "outputs"
if not exist "outputs" goto error
> "outputs\check.log" echo Starting KLayout...
if errorlevel 1 goto error
start "" /wait "%PCE_APP%" -b -r "check_pc.py"
if errorlevel 1 goto failed
"%SystemRoot%\System32\findstr.exe" /b /c:"PASS: PCE" "outputs\check.log" >nul
if errorlevel 1 goto failed
type "outputs\check.log"
if /i "%PCE_MODE%"=="test" goto done
start "" "%PCE_APP%" "%PCE_GDS%"
if errorlevel 1 goto error
start "" "%PCE_VIEW%"
if errorlevel 1 goto error
:done
popd
exit /b 0

:inputerror
echo Use a valid GDS file or run START.cmd without arguments.
goto error
:unzipped
echo Extract the entire PCE project ZIP before running START.cmd.
goto error
:download
echo Download failed. See WINDOWS.md for the manual download link.
goto error
:hash
echo Verification failed. Do not run the downloaded ZIP. See WINDOWS.md.
goto error
:partial
echo Incomplete extraction. See WINDOWS.md before retrying.
goto error
:failed
type "outputs\check.log"
echo Test failed. Check outputs\check.log and WINDOWS.md.
:error
echo Setup stopped. See WINDOWS.md.
if /i not "%PCE_MODE%"=="test" pause
popd
exit /b 1
