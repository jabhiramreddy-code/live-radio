param([string]$Station = 'http://127.0.0.1:8080')

$Station = $Station.TrimEnd('/')
Get-Command ffplay -ErrorAction Stop | Out-Null
$waiting = $false
while ($true) {
    $live = $false
    try {
        $live = (Invoke-RestMethod -Uri "$Station/api/station" -TimeoutSec 2).live
    } catch {
        # The station process may be restarting.
    }
    if ($live) {
        $waiting = $false
        Write-Host 'Connecting to live audio...'
        & ffplay -hide_banner -loglevel warning -autoexit -nodisp -rw_timeout 5000000 "$Station/live.mp3"
    } elseif (!$waiting) {
        Write-Host 'Waiting for the station to go on air. Press Ctrl+C to quit.'
        $waiting = $true
    }
    Start-Sleep -Milliseconds 750
}
