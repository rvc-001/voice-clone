$ErrorActionPreference = "Stop"

function Test-Endpoint {
  param(
    [string] $Name,
    [string] $Url
  )

  Write-Host "Checking $Name at $Url"

  try {
    $response = Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 5
    Write-Host "OK $Name responded with HTTP $($response.StatusCode)"
    Write-Host $response.Content
    Write-Host ""
    return $true
  }
  catch {
    Write-Host "FAIL $Name is not reachable"
    Write-Host $_.Exception.Message
    Write-Host ""
    return $false
  }
}

$backendOk = Test-Endpoint -Name "Flask backend" -Url "http://127.0.0.1:7860/health"
$frontendOk = Test-Endpoint -Name "Next API adapter" -Url "http://localhost:3000/api/analyze"

if (-not $backendOk) {
  Write-Host "Start the backend from the project root with: npm run dev:backend"
}

if (-not $frontendOk) {
  Write-Host "Start the frontend from the project root with: npm run dev"
}

if (-not ($backendOk -and $frontendOk)) {
  exit 1
}

Write-Host "Connection is ready. Browser requests should go to /api/analyze, and Next will forward them to Flask."
