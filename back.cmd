@echo off
chcp 65001 >nul
where node >nul 2>nul
if errorlevel 1 goto nonode
rem This file may be replaced while running, so everything up to exit stays in one block.
(
  node "%~dp0src\update\start.js" --back
  if errorlevel 1 (pause) else (call "%~dp0start.cmd")
  exit /b
)
:nonode
echo.
echo  Node.jsが見つかりません。https://nodejs.org/ からインストールして、もう一度開いてください。
echo.
pause
exit /b 1
