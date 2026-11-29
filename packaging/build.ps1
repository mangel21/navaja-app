[CmdletBinding()]
param(
    [string]$ISCC,
    [string]$PythonExe,
    [switch]$RequireInstaller,
    [ValidateSet('All', 'Application', 'Packages', 'Checksums')]
    [string]$Stage = 'All'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Invoke-Checked {
    param([string]$Executable, [string[]]$Arguments)
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Executable salio con codigo $LASTEXITCODE."
    }
}

function Find-InnoSetup {
    $command = Get-Command ISCC.exe -ErrorAction SilentlyContinue
    if ($command) { return $command.Source }

    $paths = @(
        (Join-Path $env:LOCALAPPDATA 'Programs/Inno Setup 6/ISCC.exe'),
        (Join-Path $env:ProgramFiles 'Inno Setup 6/ISCC.exe')
    )
    if ($env:ProgramFiles -and ${env:ProgramFiles(x86)}) {
        $paths += Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6/ISCC.exe'
    }
    foreach ($path in $paths) {
        if (Test-Path -LiteralPath $path -PathType Leaf) { return $path }
    }
}

$root = Split-Path -Parent $PSScriptRoot
$buildRoot = Join-Path $env:LOCALAPPDATA 'NavajaBuild'
$venvDir = Join-Path $buildRoot 'venv'
$python = Join-Path $venvDir 'Scripts/python.exe'
$work = Join-Path $buildRoot 'work'
$dist = Join-Path $buildRoot 'dist'
$artifacts = Join-Path $buildRoot 'artifacts'
$null = New-Item -ItemType Directory -Force -Path $buildRoot, $artifacts

Push-Location $root
try {
    if (-not (Test-Path -LiteralPath $python)) {
        if ($Stage -notin 'All', 'Application') {
            throw 'Ejecuta primero la etapa Application.'
        }
        if ($PythonExe) {
            Invoke-Checked $PythonExe @('-m', 'venv', $venvDir)
        } else {
            Invoke-Checked py @('-3.13', '-m', 'venv', $venvDir)
        }
    }
    if ($Stage -in 'All', 'Application') {
        # Comillas simples dentro: Windows PowerShell 5.1 se come las dobles al pasar argumentos a un programa.
        Invoke-Checked $python @('-c', 'import sys, sysconfig; assert sys.version_info[:2] == (3, 13) and sysconfig.get_platform() == ''win-amd64'', ''Navaja requiere Python 3.13 x64''')
        Invoke-Checked $python @('-m', 'pip', 'install', '--disable-pip-version-check', '-r', 'requirements.txt', '-r', 'requirements-build.txt')
        Invoke-Checked $python @('-m', 'pip', 'check')
    }
    $version = & $python -c 'from navaja.brand import VERSION; print(VERSION)'
    if ($LASTEXITCODE -ne 0 -or $version -notmatch '^\d+\.\d+\.\d+$') {
        throw "Version de Navaja invalida: $version"
    }

    $app = Join-Path $dist 'Navaja'
    if ($Stage -in 'All', 'Application') {
        & (Join-Path $PSScriptRoot 'fetch_tools.ps1') -CacheDir $buildRoot
        Invoke-Checked $python @('-m', 'PyInstaller', '--noconfirm', '--workpath', $work, '--distpath', $dist, 'packaging/navaja.spec')

        Copy-Item -LiteralPath 'LICENSE' -Destination $app
        $pythonVersion = & $python -c 'from platform import python_version; print(python_version())'
        if ($LASTEXITCODE -ne 0) { throw 'No se pudo leer la version de Python.' }
        $notices = (Get-Content -LiteralPath 'THIRD_PARTY_NOTICES.md' -Raw -Encoding utf8).Replace(
            '| CPython | 3.13.5 |', "| CPython | $pythonVersion |"
        )
        [IO.File]::WriteAllText((Join-Path $app 'THIRD_PARTY_NOTICES.md'), $notices)
    }
    if ($Stage -eq 'Application') { return }

    $releaseFiles = @()
    $portable = Join-Path $artifacts "Navaja-$version-portable.zip"
    $setup = Join-Path $artifacts "Navaja-$version-setup.exe"
    if ($Stage -eq 'Checksums') {
        $releaseFiles += Get-Item -LiteralPath $portable
        if ($RequireInstaller -or (Test-Path -LiteralPath $setup -PathType Leaf)) {
            $releaseFiles += Get-Item -LiteralPath $setup
        }
    } else {
        # zipfile conserva todos los archivos (incluidos los ocultos) y abre una carpeta Navaja al extraer.
        Push-Location $dist
        try {
            Invoke-Checked $python @('-m', 'zipfile', '-c', $portable, 'Navaja')
        } finally {
            Pop-Location
        }
        $releaseFiles += Get-Item -LiteralPath $portable

        if (-not $ISCC) { $ISCC = Find-InnoSetup }
        if ($ISCC) {
            Invoke-Checked $ISCC @("/DAppVersion=$version", "/DAppDist=$app", "/DArtifactDir=$artifacts", 'packaging/installer.iss')
            $releaseFiles += Get-Item -LiteralPath $setup
        } elseif ($RequireInstaller) {
            throw 'No se encuentra ISCC.exe. Instala Inno Setup 6 o indica -ISCC.'
        } else {
            Write-Warning 'No se encuentra ISCC.exe. Instala Inno Setup 6 para generar el instalador.'
        }
    }
    if ($Stage -eq 'Packages') { return }

    foreach ($file in $releaseFiles) {
        $hash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        "$hash  $($file.Name)" | Set-Content -LiteralPath "$($file.FullName).sha256" -Encoding ascii
    }
    $folderSize = (Get-ChildItem -LiteralPath $app -Recurse -File -Force | Measure-Object Length -Sum).Sum
    Write-Host ('{0} ({1:N2} MiB)' -f $app, ($folderSize / 1MB))
    foreach ($file in $releaseFiles) {
        Write-Host ('{0} ({1:N2} MiB)' -f $file.FullName, ($file.Length / 1MB))
        Write-Host "$($file.FullName).sha256"
    }
} finally {
    Pop-Location
}
