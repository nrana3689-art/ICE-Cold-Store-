$ErrorActionPreference = "Stop"
if (!(Test-Path ".venv")) { py -m venv .venv }
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
if (!(Test-Path ".env")) { Copy-Item .env.example .env }
Write-Host "Starting ICE & COLD STORE PRO ERP at http://127.0.0.1:8000"
uvicorn app.main:app --reload
