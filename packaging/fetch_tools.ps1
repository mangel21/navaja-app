[CmdletBinding()]
param(
    [string]$CacheDir = (Join-Path $env:LOCALAPPDATA 'NavajaBuild'),
    [string]$MirrorUrl = $env:NAVAJA_FFMPEG_BINARY_MIRROR
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$pin = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'ffmpeg-lock.json') -Raw | ConvertFrom-Json).binary
$archiveName = $pin.name
$url = if ($MirrorUrl) { $MirrorUrl } else { $pin.url }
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
    foreach ($file in $pin.files.PSObject.Properties) {
        $member = "$folder/bin/$($file.Name)"
        $entry = $zip.GetEntry($member)
        if ($null -eq $entry) { throw "No se encuentra $member en $archiveName." }
        $target = Join-Path $destination $file.Name
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target, $true)
        if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne $file.Value) {
            throw "SHA-256 incorrecto: $member."
        }
    }
    $prefix = "$folder/licenses/"
    foreach ($entry in $zip.Entries) {
        if ($entry.FullName.StartsWith($prefix) -and $entry.Name) {
            $target = Join-Path $destination $entry.FullName
            $null = New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target)
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target, $true)
        }
    }
} finally {
    $zip.Dispose()
}
Write-Host "FFmpeg $folder verificado en $destination"
