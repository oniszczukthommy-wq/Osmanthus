@echo off
if not defined MUSIC_SCORE_PORT set "MUSIC_SCORE_PORT=8626"
cd /d "%~dp0"
powershell -NoProfile -Command "try { $r=Invoke-WebRequest -UseBasicParsing http://127.0.0.1:%MUSIC_SCORE_PORT%/ -TimeoutSec 2; if ($r.Content.Contains('Osmanthus')) {exit 0} } catch {}; exit 1"
if errorlevel 1 start "" /b pythonw.exe -B "%~dp0server.py"
ping 127.0.0.1 -n 2 >nul
start "" http://127.0.0.1:%MUSIC_SCORE_PORT%/
