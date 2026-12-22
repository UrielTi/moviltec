@echo off
rem Corre todas las pruebas automáticas de Moviltec.
cd /d "%~dp0"
".venv\Scripts\python.exe" -m unittest discover tests -v || goto :fin
node --test tests/js/
:fin
pause
