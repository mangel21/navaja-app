[CmdletBinding()]
param(
    [string]$CacheDir = (Join-Path $env:LOCALAPPDATA 'NavajaBuild')
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$archiveName = 'ffmpeg-8.0.1-essentials_build.zip'
$url = "https://github.com/GyanD/codexffmpeg/releases/download/8.0.1/$archiveName"
$expectedHash = 'e2aaeaa0fdbc397d4794828086424d4aaa2102cef1fb6874f6ffd29c0b88b673'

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
    $folder = 'ffmpeg-8.0.1-essentials_build'
    foreach ($file in @('ffmpeg.exe', 'ffprobe.exe', 'LICENSE')) {
        $member = if ($file -eq 'LICENSE') { "$folder/$file" } else { "$folder/bin/$file" }
        $entry = $zip.GetEntry($member)
        if ($null -eq $entry) { throw "No se encuentra $member en $archiveName." }
        $target = if ($file -eq 'LICENSE') { 'LICENSE-FFmpeg.txt' } else { $file }
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $destination $target), $true)
    }
} finally {
    $zip.Dispose()
}
Write-Host "FFmpeg 8.0.1 verificado en $destination"
