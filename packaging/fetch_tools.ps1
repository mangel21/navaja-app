[CmdletBinding()]
param(
    [string]$CacheDir = (Join-Path $env:LOCALAPPDATA 'NavajaBuild')
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$pin = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'ffmpeg-lock.json') -Raw | ConvertFrom-Json).binary
$archiveName = $pin.name
$url = if ($env:NAVAJA_FFMPEG_BINARY_MIRROR) { $env:NAVAJA_FFMPEG_BINARY_MIRROR } else { $pin.url }
$expectedHash = $pin.sha256

$null = New-Item -ItemType Directory -Force -Path $CacheDir
$archive = Join-Path $CacheDir $archiveName
if (-not (Test-Path -LiteralPath $archive) -or (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expectedHash) {
    $partial = "$archive.$PID.download"
    try {
        curl.exe --fail --location --silent --show-error --retry 3 --output $partial $url
        if ($LASTEXITCODE -ne 0) { throw "Error al descargar FFmpeg (curl: $LASTEXITCODE)." }
        $hash = (Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash
        if ($hash -ne $expectedHash) { throw "SHA-256 de FFmpeg incorrecto: $hash." }
        Move-Item -LiteralPath $partial -Destination $archive -Force
    } finally {
        Remove-Item -LiteralPath $partial -ErrorAction SilentlyContinue
    }
}

$destination = Join-Path (Split-Path -Parent $PSScriptRoot) 'vendor/tools'
$null = New-Item -ItemType Directory -Force -Path $destination
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($archive)
try {
    $folder = [IO.Path]::GetFileNameWithoutExtension($archiveName)
    foreach ($file in @('ffmpeg.exe', 'ffprobe.exe', 'LICENSE.txt')) {
        $member = if ($file -eq 'LICENSE.txt') { "$folder/$file" } else { "$folder/bin/$file" }
        $entry = $zip.GetEntry($member)
        if ($null -eq $entry) { throw "No se encuentra $member en $archiveName." }
        $target = if ($file -eq 'LICENSE.txt') { 'LICENSE-FFmpeg.txt' } else { $file }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $destination $target), $true)
    }
} finally {
    $zip.Dispose()
}
Write-Host "FFmpeg $folder verificado en $destination"
