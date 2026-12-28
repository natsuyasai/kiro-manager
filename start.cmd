@echo off
chcp 65001 >nul

if exist "%~dp0dist\app.js" goto run
echo.
echo  ビルドがまだです。update.cmd を開くと、ビルドしてから起動します。
echo.
pause
exit /b 1
:run
node --disable-warning=ExperimentalWarning "%~dp0dist\app.js" %*
pause
