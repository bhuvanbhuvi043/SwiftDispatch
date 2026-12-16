@echo off
setlocal
title SwiftDispatch
cd /d "%~dp0"
if /i "%~1"=="--check" goto checkdesktop
if /i "%~1"=="--browser" goto workspace
if not exist "desktop\SwiftDispatch.exe" goto missingdesktop
start "" "%~dp0desktop\SwiftDispatch.exe"
exit /b %errorlevel%
:checkdesktop
if not exist "desktop\SwiftDispatch.exe" goto missingdesktop
start "" /wait "%~dp0desktop\SwiftDispatch.exe" --check
if errorlevel 1 goto needruntime
echo SwiftDispatch desktop and WebView2 runtime check passed.
:workspace
where node.exe >nul 2>&1
if errorlevel 1 goto neednode
node.exe -e "const [major,minor]=process.versions.node.split('.').map(Number);process.exit(major>22||(major===22&&minor>=19)?0:1)"
if errorlevel 1 goto neednode
if not exist "node_modules\express\package.json" goto install
if not exist "node_modules\libphonenumber-js\package.json" goto install
if not exist "node_modules\dotenv\package.json" goto install
if exist "dist\index.html" goto run
:install
echo Preparing the local application...
call npm.cmd ci --ignore-scripts --no-fund --no-audit
if errorlevel 1 goto failed
call npm.cmd run build
if errorlevel 1 goto failed
:run
if /i "%~1"=="--check" (
  node.exe server.ts --check
  exit /b
)
echo Starting SwiftDispatch. Keep this window open for scheduled campaigns.
echo To stop the server, press Ctrl+C in this window.
node.exe server.ts --open
if errorlevel 1 goto failed
exit /b 0
:neednode
echo The optional campaign workspace requires Node.js 22.19 or newer with npm.
echo Install the current LTS release from https://nodejs.org/ and open this launcher again.
goto failed
:missingdesktop
echo Extract the complete SwiftDispatch Windows ZIP before opening the app.
goto failed
:needruntime
echo Install Microsoft Edge WebView2 Runtime for Windows x64.
goto failed
:failed
echo SwiftDispatch could not start. Review the message above.
if /i "%~1"=="--check" exit /b 1
pause
exit /b 1
