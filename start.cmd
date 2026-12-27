@echo off
chcp 65001 >nul
cd /d "%~dp0"
if exist dist\app.js goto run
echo.
echo  まだ組み立てていません。npm ci と npm run build を順に実行してください。
echo.
pause
exit /b 1
:run
node --disable-warning=ExperimentalWarning dist\app.js %*
pause
