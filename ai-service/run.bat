@echo off
echo Starting TradeJack AI Service...
call .\.venv\Scripts\activate.bat
uvicorn main:app --reload --host 127.0.0.1 --port 8000
pause
