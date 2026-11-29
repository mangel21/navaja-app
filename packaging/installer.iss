#ifndef AppVersion
  #error AppVersion debe venir de navaja.brand.VERSION a través de build.ps1
#endif
#ifndef AppDist
  #error AppDist debe apuntar a la carpeta compilada
#endif
#ifndef ArtifactDir
  #error ArtifactDir debe apuntar a la carpeta de salida
#endif

[Setup]
; Identificador fijo de Navaja. No cambiar este GUID tras publicar.
AppId={{9240FC5C-8612-4654-AB21-B6617DD7203B}
AppName=Navaja
AppVersion={#AppVersion}
AppPublisher=Navaja
AppPublisherURL=https://mangel21.github.io/navaja-app/
AppSupportURL=https://github.com/mangel21/navaja-app/issues
DefaultDirName={localappdata}\Programs\Navaja
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
SetupIconFile=..\ui\navaja.ico
UninstallDisplayIcon={app}\Navaja.exe
LicenseFile=..\LICENSE
OutputDir={#ArtifactDir}
OutputBaseFilename=Navaja-{#AppVersion}-setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[Languages]
Name: "es"; MessagesFile: "compiler:Languages\Spanish.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"

[CustomMessages]
es.WebView2Prompt=Navaja necesita Microsoft Edge WebView2. ¿Quieres descargarlo e instalarlo ahora?
en.WebView2Prompt=Navaja requires Microsoft Edge WebView2. Download and install it now?
es.WebView2Required=Instala Microsoft Edge WebView2 para continuar.
en.WebView2Required=Install Microsoft Edge WebView2 to continue.
es.WebView2Failed=No se pudo instalar Microsoft Edge WebView2. Comprueba la conexión e inténtalo de nuevo.
en.WebView2Failed=Could not install Microsoft Edge WebView2. Check your connection and try again.

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "{#AppDist}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\Navaja\Navaja"; Filename: "{app}\Navaja.exe"; AppUserModelID: "Navaja.App"
Name: "{userdesktop}\Navaja App"; Filename: "{app}\Navaja.exe"; AppUserModelID: "Navaja.App"; Tasks: desktopicon

[Run]
Filename: "{app}\Navaja.exe"; Parameters: "--integrar"; Flags: runhidden waituntilterminated

[UninstallRun]
Filename: "{app}\Navaja.exe"; Parameters: "--desintegrar"; Flags: runhidden waituntilterminated; RunOnceId: "DesintegrarNavaja"

[Code]
const
  WebView2Client = 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  BootstrapperURL = 'https://go.microsoft.com/fwlink/p/?LinkId=2124703';
  BootstrapperName = 'MicrosoftEdgeWebview2Setup.exe';

function HasWebView2Version(RootKey: Integer): Boolean;
var
  Version: String;
begin
  Result := RegQueryStringValue(RootKey, WebView2Client, 'pv', Version) and
    (Trim(Version) <> '') and (Version <> '0.0.0.0');
end;

function HasWebView2(): Boolean;
begin
  Result := HasWebView2Version(HKLM32) or HasWebView2Version(HKCU);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ExitCode: Integer;
begin
  Result := '';
  if HasWebView2() then
    Exit;

  if not WizardSilent() then begin
    if MsgBox(CustomMessage('WebView2Prompt'), mbConfirmation, MB_YESNO) <> IDYES then begin
      Result := CustomMessage('WebView2Required');
      Exit;
    end;
  end;

  try
    DownloadTemporaryFile(BootstrapperURL, BootstrapperName, '', nil);
    if Exec(ExpandConstant('{tmp}\' + BootstrapperName), '/silent /install', '',
            SW_HIDE, ewWaitUntilTerminated, ExitCode) then
      Log(Format('WebView2 bootstrapper exit code: %d', [ExitCode]))
    else
      Log(Format('Could not start WebView2 bootstrapper: %d', [ExitCode]));
  except
    Log(GetExceptionMessage());
  end;

  if not HasWebView2() then
    Result := CustomMessage('WebView2Failed');
end;
