@echo off
chcp 65001 >nul
where node >nul 2>nul
if errorlevel 1 goto nonode

if exist "%~dp0dist\app.js" goto run
echo.
echo  ビルドがまだです。update.cmd を開くと、ビルドしてから起動します。
echo.
pause
exit /b 1
:run
node --disable-warning=ExperimentalWarning "%~dp0dist\app.js" %*
pause
exit /b
:nonode
echo.
echo  Node.jsが見つかりません。https://nodejs.org/ からインストールして、もう一度開いてください。
echo.
pause
exit /b 1
