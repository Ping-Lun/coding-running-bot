# 啟動持股助理（http://localhost:8000）。log 寫到 data\server.log
Set-Location $PSScriptRoot
New-Item -ItemType Directory -Force data | Out-Null
$env:PYTHONIOENCODING = 'utf-8'
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 *>> data\server.log
