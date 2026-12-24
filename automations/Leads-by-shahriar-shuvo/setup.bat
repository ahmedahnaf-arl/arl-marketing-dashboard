@echo off
REM One-time setup. Run this first by double-clicking it.
echo ============================================
echo   Lead Collector - Setup
echo ============================================

python -m venv venv
if errorlevel 1 (
  echo.
  echo Python pawa jayni. https://python.org theke Python install koro
  echo install korar somoy "Add Python to PATH" tick dao.
  pause
  exit /b 1
)

call venv\Scripts\activate.bat
python -m pip install --upgrade pip
pip install -r requirements.txt
python -m playwright install chromium

echo.
echo ============================================
echo   Setup hoye geche! Ekhon run.bat double-click koro.
echo ============================================
pause
