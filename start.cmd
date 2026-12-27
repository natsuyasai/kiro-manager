@echo off
chcp 65001 >nul

if exist "%~dp0dist\app.js" goto run
echo.
echo  まだ組み立てていません。npm ci と npm run build を順に実行してください。
echo.
pause
exit /b 1
:run
node --disable-warning=ExperimentalWarning "%~dp0dist\app.js" %*
pause
