@echo off
rem Inicia el servidor de Moviltec en este PC (crea el entorno la primera vez).
rem Si Moviltec se actualiza solo, sale con el codigo 75 y aqui se vuelve a abrir con la version nueva.
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Preparando Moviltec por primera vez...
  py -3.12 -m venv .venv || python -m venv .venv
  ".venv\Scripts\python.exe" -m pip install -q -r requirements.txt
)
:inicio
".venv\Scripts\python.exe" -u servidor\moviltec.py %*
if %errorlevel%==75 (
  ".venv\Scripts\python.exe" -m pip install -q -r requirements.txt
  goto inicio
)
pause
