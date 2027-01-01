@echo off
rem Buduje binarke melody-shift.exe do vendor\bin (PyInstaller, jeden plik).
setlocal
cd /d "%~dp0.."
if not exist "vendor\bin" mkdir "vendor\bin"
python -m PyInstaller --noconfirm --onefile --name melody-shift --distpath "vendor\bin" --workpath "%TEMP%\ms-build" --specpath "%TEMP%\ms-build" "melody-shift\melody_shift.py"
if errorlevel 1 exit /b 1
echo Gotowe: vendor\bin\melody-shift.exe
