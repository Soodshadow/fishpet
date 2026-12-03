@echo off
chcp 65001 >nul
setlocal

REM ============================================================
REM  把 PC 端共用的前端同步到 Android 工程
REM
REM  ★ 只同步 shared 里确实存在的子项，绝不整目录镜像。
REM    早先用了 robocopy /MIR 整个 assets 目录，
REM    结果把 Android 特有的 assets/panel/ 删掉了（不可恢复）。
REM
REM  用法：sync-shared.cmd            正常同步
REM        sync-shared.cmd /nopause   不暂停（给 build.bat 调）
REM ============================================================

set "SRC=D:\fishpet\shared"
set "DST=%~dp0app\src\main\assets"

if not exist "%SRC%\pet\pet.js" (
  echo [x] 找不到共用前端: %SRC%\pet\pet.js
  exit /b 1
)

echo 同步前端资源...
echo   从 %SRC%
echo   到 %DST%

REM /E 复制子目录（含空目录），不加 /MIR /PURGE —— 目标里多出来的东西不动
robocopy "%SRC%\pet"    "%DST%\pet"    /E /NFL /NDL /NJH /NJS /NC /NS >nul
robocopy "%SRC%\webm"   "%DST%\webm"   /E /NFL /NDL /NJH /NJS /NC /NS >nul
copy /y "%SRC%\anim-config.json" "%DST%\" >nul
copy /y "%SRC%\anim-map.json"    "%DST%\" >nul
copy /y "%SRC%\anim-bbox.json"   "%DST%\" >nul

if errorlevel 8 (
  echo [x] 同步失败
  if /i not "%~1"=="/nopause" pause
  exit /b 1
)

echo 完成（只覆盖共用文件，Android 专有资源不动）
if /i not "%~1"=="/nopause" pause
exit /b 0
