[CmdletBinding()]
param(
    [ValidateSet('Setup', 'Test', 'Build', 'GenerateMap', 'TestUnreal', 'Launch', 'Package', 'LaunchPackaged', 'Pipeline')]
    [string]$Stage = 'Pipeline',
    [string]$EngineRoot = $env:UE5_ROOT,
    [string]$PythonExecutable
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$ProjectDir = Join-Path $Root 'unreal/RealityEngine'
$Project = Join-Path $ProjectDir 'RealityEngine.uproject'
$VenvPython = Join-Path $Root '.venv/Scripts/python.exe'

if (!$EngineRoot) {
    $Association = (Get-Content -Raw -LiteralPath $Project | ConvertFrom-Json).EngineAssociation
    $Install = Get-ItemProperty -LiteralPath "HKLM:\SOFTWARE\EpicGames\Unreal Engine\$Association" -ErrorAction SilentlyContinue
    $EngineRoot = $Install.InstalledDirectory
    if (!$EngineRoot) { $EngineRoot = Join-Path $env:ProgramFiles "Epic Games/UE_$Association" }
}

$Bin = Join-Path $EngineRoot 'Engine/Binaries/Win64'
$Batch = Join-Path $EngineRoot 'Engine/Build/BatchFiles'
$MapFile = Join-Path $ProjectDir 'Content/Maps/RealityEngineMain.umap'
$env:PYTHONPATH = Join-Path $Root 'backend'
if (!$env:REALITY_ENGINE_WORLD_DIR) { $env:REALITY_ENGINE_WORLD_DIR = Join-Path $Root '.reality-engine-worlds' }

function Invoke-Checked([string]$Executable, [string[]]$Arguments) {
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Executable exited with code $LASTEXITCODE." }
}

function Install-Backend {
    if (!(Test-Path -LiteralPath $VenvPython)) {
        $Interpreter = $PythonExecutable
        if (!$Interpreter) {
            $BundledPython = Join-Path $EngineRoot 'Engine/Binaries/ThirdParty/Python3/Win64/python.exe'
            $Interpreter = if (Test-Path -LiteralPath $BundledPython) { $BundledPython } else { 'python' }
        }
        Invoke-Checked $Interpreter @('-m', 'venv', (Join-Path $Root '.venv'))
    }
    Invoke-Checked $VenvPython @('-m', 'ensurepip')
    Invoke-Checked $VenvPython @('-m', 'pip', '--disable-pip-version-check', 'install', '--only-binary=:all:', '-r', (Join-Path $Root 'requirements.txt'))
}

function Test-Backend {
    Invoke-Checked $VenvPython @('-m', 'unittest', 'discover', '-s', (Join-Path $Root 'tests'), '-v')
}

function Build-Editor {
    Invoke-Checked (Join-Path $Batch 'Build.bat') @('RealityEngineEditor', 'Win64', 'Development', "-Project=$Project", '-WaitMutex', '-NoHotReload', '-NoUBA', '-NoUBAExecutor')
}

function New-ProjectMap {
    if (Test-Path -LiteralPath $MapFile) { return }
    $Generator = Join-Path $ProjectDir 'Content/Python/generate_project_assets.py'
    Invoke-Checked (Join-Path $Bin 'UnrealEditor-Cmd.exe') @(
        $Project, '-run=pythonscript', "-script=$Generator", '-unattended', '-nop4', '-nosplash', '-stdout', '-FullStdOutLogOutput'
    )
    if (!(Test-Path -LiteralPath $MapFile)) { throw "Map generation did not create $MapFile." }
}

if ($Stage -in 'Setup', 'Pipeline') { Install-Backend }
if ($Stage -in 'Test', 'Pipeline') { Test-Backend }
if ($Stage -in 'Build', 'Pipeline', 'Package') { Build-Editor }
if ($Stage -in 'GenerateMap', 'Pipeline', 'Package') { New-ProjectMap }

if ($Stage -eq 'TestUnreal') {
    $TestLog = Join-Path $ProjectDir 'Saved/Logs/RealityEngineAutomation.log'
    Invoke-Checked (Join-Path $Bin 'UnrealEditor-Cmd.exe') @(
        $Project, '-unattended', '-nosplash', '-nullrhi', '-nop4', '-stdout',
        '-ExecCmds=Automation RunTests RealityEngine', '-TestExit=Automation Test Queue Empty', "-abslog=$TestLog"
    )
    if (!(Select-String -LiteralPath $TestLog -SimpleMatch 'Result={Success} Name={Coordinates}' -Quiet)) {
        throw "Unreal automation did not report the expected coordinate test success. Read $TestLog."
    }
}

if ($Stage -eq 'Package') {
    $Destination = Join-Path $Root 'artifacts/Windows'
    Invoke-Checked (Join-Path $Batch 'RunUAT.bat') @(
        'BuildCookRun', "-project=$Project", '-nop4', '-unattended', '-platform=Win64',
        '-clientconfig=Development', '-build', '-cook', '-stage', '-pak', '-archive', "-archivedirectory=$Destination"
    )
}

if ($Stage -in 'Launch', 'LaunchPackaged', 'Pipeline') {
    if ($Stage -eq 'LaunchPackaged') {
        $GameExe = Join-Path $Root 'artifacts/Windows/Windows/RealityEngine.exe'
        if (!(Test-Path -LiteralPath $GameExe)) { throw 'Run the Package stage before launching the packaged executable.' }
        $GameArguments = '-fullscreen -log'
    } else {
        if (!(Test-Path -LiteralPath $MapFile)) { throw 'Run the Build and GenerateMap stages before launching.' }
        $GameExe = Join-Path $Bin 'UnrealEditor.exe'
        $GameArguments = '"' + $Project + '" -game -fullscreen -log'
    }
    $HealthUrl = 'http://127.0.0.1:8765/api/health'
    $Backend = $null
    try {
        try { $Health = Invoke-RestMethod $HealthUrl -TimeoutSec 1 } catch { $Health = $null }
        if (!$Health) {
            $BackendEntry = Join-Path $PSScriptRoot 'run_backend.py'
            $Backend = Start-Process -FilePath $VenvPython -ArgumentList ('"' + $BackendEntry + '"') -WindowStyle Hidden -PassThru
            for ($Attempt = 0; $Attempt -lt 30 -and !$Health -and !$Backend.HasExited; $Attempt++) {
                try { $Health = Invoke-RestMethod $HealthUrl -TimeoutSec 1 } catch { Start-Sleep -Milliseconds 500 }
            }
        }
        if ($Health.status -ne 'ok' -or !$Health.templates) { throw "Reality Engine backend did not become ready at $HealthUrl." }
        $Game = Start-Process -FilePath $GameExe -ArgumentList $GameArguments -PassThru -Wait
        if ($Game.ExitCode -ne 0) { throw "Unreal exited with code $($Game.ExitCode)." }
    } finally {
        if ($Backend -and !$Backend.HasExited) { Stop-Process -InputObject $Backend }
    }
}
