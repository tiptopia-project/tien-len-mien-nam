@echo off
title Tien Len Mien Nam - Dem Trang Mien Tay
cd /d "%~dp0"
echo Dang khoi dong server Tien Len Mien Nam...
start "" "http://localhost:3000"
node server.js
pause
