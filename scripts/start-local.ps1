# تشغيل محلي: Backend على 8011 وFrontend على 2288
# شغّل هذا السكربت من جذر المشروع.

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent $root

function Ensure-Env($example, $target) {
  if (-not (Test-Path $target)) { Copy-Item $example $target }
}

Ensure-Env (Join-Path $root "backend\.env.example") (Join-Path $root "backend\.env")
Ensure-Env (Join-Path $root "frontend\.env.example") (Join-Path $root "frontend\.env")

Write-Host "Backend:  cd backend; uvicorn app.main:app --reload --port 8011"
Write-Host "Frontend: cd frontend; npm run dev   (http://localhost:2288)"
