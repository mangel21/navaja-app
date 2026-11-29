[CmdletBinding()]
param(
    # Carpeta que deja build.ps1 (PyInstaller). Por defecto, %LOCALAPPDATA%\NavajaBuild\dist\Navaja.
    [string]$AppDir,
    # Datos de Partner Center. Por defecto, packaging/msix/identity.json; sin él, el paquete es de prueba.
    [string]$IdentityFile,
    [string]$OutDir,
    # Firma el paquete con un certificado autofirmado del almacén DEL USUARIO (solo para pruebas locales).
    [switch]$Sign,
    # Pasa el Windows App Certification Kit (appcert.exe) al paquete generado.
    [switch]$Wack,
    [int]$WackTimeoutMinutes = 30,
    # Quita el alias «navaja-cli» del manifiesto.
    [switch]$NoCliAlias,
    [string]$PythonExe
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

function Find-SdkTool {
    param([string]$Name)
    # Windows Kits\10\bin\<version>\x64\<herramienta>: gana la version del SDK mas reciente.
    $kits = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10/bin'
    $found = Get-ChildItem -Path $kits -Filter $Name -Recurse -ErrorAction SilentlyContinue |
        Where-Object { $_.DirectoryName -match '[\\/]x64$' -and $_.DirectoryName -match '[\\/]10\.\d+\.\d+\.\d+[\\/]' } |
        Sort-Object { [version]($_.DirectoryName -replace '^.*[\\/](10\.\d+\.\d+\.\d+)[\\/]x64$', '$1') } -Descending |
        Select-Object -First 1
    if (-not $found) {
        throw "No se encuentra $Name. Instala el Windows SDK (componente 'Windows SDK Signing Tools for Desktop Apps')."
    }
    return $found.FullName
}

$root = Split-Path -Parent $PSScriptRoot
$msixDir = Join-Path $PSScriptRoot 'msix'
$buildRoot = Join-Path $env:LOCALAPPDATA 'NavajaBuild'
$python = if ($PythonExe) { $PythonExe } else { Join-Path $buildRoot 'venv/Scripts/python.exe' }
if (-not $AppDir) { $AppDir = Join-Path $buildRoot 'dist/Navaja' }
if (-not $OutDir) { $OutDir = Join-Path $buildRoot 'artifacts' }
$work = Join-Path $buildRoot 'msix'
$layout = Join-Path $work 'layout'

if (-not (Test-Path -LiteralPath $python)) {
    throw 'No existe el entorno de compilacion. Ejecuta primero packaging\build.ps1 -Stage Application.'
}
foreach ($rel in 'Navaja.exe', 'navaja-cli.exe', 'tools/ffmpeg.exe') {
    if (-not (Test-Path -LiteralPath (Join-Path $AppDir $rel) -PathType Leaf)) {
        throw "Falta $rel en $AppDir. Ejecuta primero packaging\build.ps1 -Stage Application."
    }
}

Push-Location $root
try {
    $version = & $python -c 'from navaja.brand import VERSION; print(VERSION)'
    if ($LASTEXITCODE -ne 0 -or $version -notmatch '^\d+\.\d+\.\d+$') {
        throw "Version de Navaja invalida: $version"
    }
    # La Store se reserva el cuarto numero de la version: siempre 0.
    $msixVersion = "$version.0"

    # Identidad: la da Partner Center. Sin ella (o con -Sign) el paquete solo sirve para pruebas locales.
    if (-not $IdentityFile) { $IdentityFile = Join-Path $msixDir 'identity.json' }
    $identity = $null
    if (Test-Path -LiteralPath $IdentityFile -PathType Leaf) {
        $identity = Get-Content -LiteralPath $IdentityFile -Raw -Encoding utf8 | ConvertFrom-Json
        foreach ($field in 'name', 'publisher', 'publisherDisplayName') {
            if (-not ($identity.PSObject.Properties.Name -contains $field) -or -not $identity.$field) {
                throw "Falta '$field' en $IdentityFile."
            }
        }
        if ($identity.publisher -notmatch '^CN=') { throw "El publisher debe empezar por CN= (copialo tal cual de Partner Center)." }
    }
    $testPackage = $Sign -or (-not $identity)
    if (-not $identity) {
        Write-Warning "No hay ${IdentityFile}: se usa una identidad de PRUEBA. El paquete no se puede subir a la Store."
        $identity = [pscustomobject]@{
            name = 'Navaja.LocalTest'; publisher = 'CN=Navaja Local Test'
            publisherDisplayName = 'Navaja (prueba local)'; displayName = 'Navaja'
        }
    }
    $displayName = if ($identity.PSObject.Properties.Name -contains 'displayName' -and $identity.displayName) { $identity.displayName } else { 'Navaja' }

    $makeappx = Find-SdkTool 'makeappx.exe'
    $makepri = Find-SdkTool 'makepri.exe'
    Write-Host "makeappx: $makeappx"

    # 1. Diseno del paquete: manifiesto, iconos y resources.pri (los iconos con escala o targetsize lo necesitan).
    if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
    $null = New-Item -ItemType Directory -Force -Path $layout, $OutDir
    Invoke-Checked $python @((Join-Path $msixDir 'make_assets.py'), (Join-Path $layout 'Assets'), '--listing', (Join-Path $work 'store-listing'))

    $esc = { param($s) [Security.SecurityElement]::Escape([string]$s) }
    $manifest = Get-Content -LiteralPath (Join-Path $msixDir 'AppxManifest.xml') -Raw -Encoding utf8
    if ($NoCliAlias) {
        $manifest = [regex]::Replace($manifest, '(?s)\s*<!--CLI_ALIAS_BEGIN-->.*?<!--CLI_ALIAS_END-->', '')
    } else {
        $manifest = $manifest.Replace('<!--CLI_ALIAS_BEGIN-->', '').Replace('<!--CLI_ALIAS_END-->', '')
    }
    $values = @{
        IDENTITY_NAME = $identity.name; PUBLISHER = $identity.publisher
        PUBLISHER_DISPLAY_NAME = $identity.publisherDisplayName; DISPLAY_NAME = $displayName; VERSION = $msixVersion
    }
    foreach ($key in $values.Keys) { $manifest = $manifest.Replace("{{$key}}", (& $esc $values[$key])) }
    if ($manifest -match '\{\{[A-Z_]+\}\}') { throw "Quedan marcadores sin sustituir en el manifiesto: $($Matches[0])" }
    [xml]$null = $manifest  # que sea XML bien formado antes de llamar a makeappx
    [IO.File]::WriteAllText((Join-Path $layout 'AppxManifest.xml'), $manifest, (New-Object Text.UTF8Encoding($false)))

    $priConfig = Join-Path $work 'priconfig.xml'
    Invoke-Checked $makepri @('createconfig', '/cf', $priConfig, '/dq', 'en-US', '/pv', '10.0.0', '/o')
    # Un solo resources.pri: sin esto, makepri reparte los iconos en resources.scale-*.pri.
    $priXml = [IO.File]::ReadAllText($priConfig)
    [IO.File]::WriteAllText($priConfig, [regex]::Replace($priXml, '(?s)\s*<packaging>.*?</packaging>', ''))
    Invoke-Checked $makepri @('new', '/pr', $layout, '/cf', $priConfig, '/mn', (Join-Path $layout 'AppxManifest.xml'),
        '/of', (Join-Path $layout 'resources.pri'), '/o')

    # 2. Lista de archivos (sin copiar los ~700 MB de la aplicacion): origen -> destino dentro del paquete.
    $appFull = (Resolve-Path -LiteralPath $AppDir).Path.TrimEnd('\')
    $layoutFull = (Resolve-Path -LiteralPath $layout).Path.TrimEnd('\')
    $reserved = @('AppxManifest.xml', 'resources.pri', '[Content_Types].xml', 'AppxBlockMap.xml', 'AppxSignature.p7x')
    $lines = New-Object 'System.Collections.Generic.List[string]'
    $lines.Add('[Files]')
    $count = 0
    $skipped = @()
    foreach ($file in Get-ChildItem -LiteralPath $appFull -Recurse -File -Force) {
        $rel = $file.FullName.Substring($appFull.Length + 1)
        # Nombres reservados de los paquetes OPC ([Content_Types].xml, carpetas _rels, archivos .rels): makeappx falla con
        # 0x8007007b. Solo aparecen en la plantilla sin comprimir de python-docx (docx\templates\default-docx-template),
        # que Navaja no usa: usa templates\default.docx.
        if ($file.Name -eq '[Content_Types].xml' -or $file.Extension -eq '.rels' -or $rel -match '(^|\\)_rels\\') {
            $skipped += $rel
            continue
        }
        if ($reserved -contains $rel -or $rel -like 'Assets\*') {
            throw "La aplicacion trae un archivo que choca con el diseno del paquete: $rel"
        }
        $lines.Add(('"{0}" "{1}"' -f $file.FullName, $rel))
        $count++
    }
    foreach ($rel in $skipped) { Write-Warning "Se deja fuera del paquete (nombre reservado): $rel" }
    foreach ($file in Get-ChildItem -LiteralPath $layoutFull -Recurse -File -Force) {
        $rel = $file.FullName.Substring($layoutFull.Length + 1)
        $lines.Add(('"{0}" "{1}"' -f $file.FullName, $rel))
        $count++
    }
    $mapping = Join-Path $work 'mapping.txt'
    [IO.File]::WriteAllLines($mapping, $lines, (New-Object Text.UTF8Encoding($false)))

    # 3. Empaquetado. makeappx valida el manifiesto contra el esquema y que existan los archivos que cita.
    $suffix = if ($testPackage) { '-test' } else { '' }
    $package = Join-Path $OutDir "Navaja-$version$suffix.msix"
    if (Test-Path -LiteralPath $package) { Remove-Item -LiteralPath $package -Force }
    Invoke-Checked $makeappx @('pack', '/v', '/o', '/h', 'SHA256', '/f', $mapping, '/p', $package)
    Write-Host "Archivos empaquetados: $count"

    # 4. Firma opcional, solo para probar. Certificado autofirmado en el almacen del usuario (sin permisos de
    #    administrador). Para instalar un paquete asi hay que confiar en el certificado, y eso si lo decides tu.
    if ($Sign) {
        $signtool = Find-SdkTool 'signtool.exe'
        $subject = $identity.publisher
        $cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object {
            $_.Subject -eq $subject -and $_.NotAfter -gt (Get-Date).AddDays(7) -and $_.HasPrivateKey -and
            ($_.EnhancedKeyUsageList | Where-Object { $_.ObjectId -eq '1.3.6.1.5.5.7.3.3' })
        } | Select-Object -First 1
        if (-not $cert) {
            $cert = New-SelfSignedCertificate -Type Custom -Subject $subject -KeyUsage DigitalSignature `
                -FriendlyName 'Navaja MSIX (prueba local)' -CertStoreLocation 'Cert:\CurrentUser\My' `
                -NotAfter (Get-Date).AddYears(1) `
                -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
        }
        Invoke-Checked $signtool @('sign', '/fd', 'SHA256', '/sha1', $cert.Thumbprint, $package)
        $cer = Join-Path $OutDir 'Navaja-test.cer'
        $null = Export-Certificate -Cert $cert -FilePath $cer -Force
        Write-Host "Firmado con el certificado de prueba $($cert.Thumbprint) (clave publica: $cer)."
        Write-Warning 'Windows solo instalara este paquete si confias en ese certificado (Personas de confianza del equipo), que exige permisos de administrador. No lo hace este script.'
    }

    # 5. Windows App Certification Kit (opcional): instala la app para probarla, asi que necesita paquete confiable.
    if ($Wack) {
        $appcert = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10/App Certification Kit/appcert.exe'
        if (-not (Test-Path -LiteralPath $appcert)) {
            Write-Warning 'No esta instalado el Windows App Certification Kit (appcert.exe); se omite.'
        } else {
            $report = Join-Path $OutDir "Navaja-$version$suffix-wack.xml"
            try {
                $proc = Start-Process -FilePath $appcert -PassThru -WindowStyle Hidden `
                    -ArgumentList @('test', '-appxpackagepath', "`"$package`"", '-reportoutputpath', "`"$report`"")
            } catch {
                # appcert.exe pide elevacion: sin permisos de administrador no arranca.
                Write-Warning "No se pudo lanzar appcert.exe (necesita permisos de administrador): $($_.Exception.Message)"
                $proc = $null
            }
            if ($proc) {
                if (-not $proc.WaitForExit($WackTimeoutMinutes * 60000)) {
                    Stop-Process -Id $proc.Id -Force  # solo el proceso lanzado aqui, por su PID
                    Write-Warning "appcert.exe no termino en $WackTimeoutMinutes minutos y se ha cerrado."
                } else {
                    Write-Host "appcert.exe termino con codigo $($proc.ExitCode). Informe: $report"
                }
            }
        }
    }

    $hash = (Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  $(Split-Path -Leaf $package)" | Set-Content -LiteralPath "$package.sha256" -Encoding ascii
    $item = Get-Item -LiteralPath $package
    Write-Host ('{0} ({1:N2} MiB)' -f $item.FullName, ($item.Length / 1MB))
    Write-Host "Imagenes de la ficha de la Store: $(Join-Path $work 'store-listing')"
    if ($testPackage) { Write-Warning 'Paquete de prueba: no sirve para Partner Center.' }
} finally {
    Pop-Location
}
