@echo off
setlocal
cd /d "%~dp0latest"
echo Wgrywam instalator 3.5.5 na GitHub...
gh release upload v3.6.0 "C:\Users\Prezes\Desktop\zadko uzywane programy\ytmusicclient\latest\dist\bluetube-music-Setup-3.6.0.exe" --clobber
echo.
echo Kod wyjscia: %ERRORLEVEL%
echo.
echo Assety wydania v3.5.5:
gh release view v3.5.5
echo.
pause
