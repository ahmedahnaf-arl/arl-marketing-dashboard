@echo off
REM Start the dashboard. Double-click this after setup.bat is done.
call venv\Scripts\activate.bat
echo  Leads by Shahriar Shuvo
echo  Dashboard cholche... browser e kholo:  http://127.0.0.1:5000
start "" http://127.0.0.1:5000
python app.py
pause
