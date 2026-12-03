@echo off
chcp 65001 >nul
setlocal

REM ============================================================
REM  启动小鱼桌宠（Windows）
REM
REM  必须清掉 ELECTRON_RUN_AS_NODE：某些开发环境会设置它，
REM  那会让 electron.exe 退化成纯 Node，所有 Electron API 全部 undefined。
REM ============================================================

set ELECTRON_RUN_AS_NODE=
set "ROOT=%~dp0"
set "EXE=%ROOT%desktop\node_modules\electron\dist\electron.exe"

if not exist "%EXE%" (
  echo [x] 找不到 Electron 运行时:
  echo     %EXE%
  echo     在 desktop\ 目录跑一次: npm install
  pause
  exit /b 1
)

start "" "%EXE%" "%ROOT%desktop"
exit /b 0
