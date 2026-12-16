@echo off
REM Double-click: opens Call Audit (Next.js) in your browser. Close this window to stop it.
REM For colleagues on the office network: start_windows.bat --lan
cd /d "%~dp0"
where npm >nul 2>nul || goto :nonode
if not exist node_modules (
  echo First start: installing, please wait...
  call npm install --no-audit --no-fund || goto :failed
)
REM build on first start, and again whenever app\, components\ or lib\ changed since the last build
node -e "const fs=require('fs'),p=require('path');let b;try{b=fs.statSync('.next/BUILD_ID').mtimeMs}catch{process.exit(1)}const w=d=>fs.readdirSync(d,{withFileTypes:true}).some(e=>e.isDirectory()?w(p.join(d,e.name)):fs.statSync(p.join(d,e.name)).mtimeMs>b);process.exit(['app','components','lib'].some(w)?1:0)" || (
  call npm run build || goto :failed
)
start "" cmd /c "timeout /t 4 >nul & start http://localhost:8080"
if "%1"=="--lan" (call npm run start:lan) else (call npm start)
pause
exit /b 0
:nonode
echo.
echo Node.js not found. Install the LTS version from https://nodejs.org
pause
exit /b 1
:failed
echo.
echo Install or build failed. Check the internet connection and try again.
pause
exit /b 1
