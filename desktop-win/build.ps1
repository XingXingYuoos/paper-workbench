param(
    [switch]$NoShortcut,
    [switch]$Zip
)

$ErrorActionPreference = 'Stop'

$DesktopWinDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = Split-Path -Parent $DesktopWinDir
$AppSrcDir = if (Test-Path (Join-Path $RootDir 'app\server.py')) { Join-Path $RootDir 'app' } else { $RootDir }
$WebViewDir = Join-Path $RootDir '_build\webview2'
$DistDir = Join-Path $RootDir 'dist\PaperWorkbench'

function Resolve-Python {
    $cmd = Get-Command python -ErrorAction SilentlyContinue
    if ($cmd -and (Test-Path $cmd.Source)) { return $cmd.Source }
    $cmd3 = Get-Command python3 -ErrorAction SilentlyContinue
    if ($cmd3 -and (Test-Path $cmd3.Source)) { return $cmd3.Source }
    foreach ($ver in @('Python314', 'Python313', 'Python312', 'Python311', 'Python310')) {
        $cand = Join-Path $env:LOCALAPPDATA "Programs\Python\$ver\python.exe"
        if (Test-Path $cand) { return $cand }
    }
    throw 'Python 3.11+ not found. Please install Python 3 or add it to PATH.'
}

$PythonExe = Resolve-Python
$CscExe = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $CscExe)) {
    throw "csc.exe not found at $CscExe (.NET Framework 4.8 required)."
}

# Download Microsoft.Web.WebView2 NuGet if not cached locally
$WvCore = Join-Path $WebViewDir 'lib\net462\Microsoft.Web.WebView2.Core.dll'
if (-not (Test-Path $WvCore)) {
    Write-Host '[0/4] Downloading Microsoft.Web.WebView2 1.0.2903.40 NuGet...'
    New-Item -ItemType Directory -Force -Path $WebViewDir | Out-Null
    $pkgZip = Join-Path $env:TEMP 'Microsoft.Web.WebView2.1.0.2903.40.zip'
    Invoke-WebRequest -Uri 'https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/1.0.2903.40' -OutFile $pkgZip -UseBasicParsing
    Expand-Archive -Path $pkgZip -DestinationPath $WebViewDir -Force
    Remove-Item $pkgZip -Force -ErrorAction SilentlyContinue
}

Write-Host '[1/4] Generating application icon...'
& $PythonExe (Join-Path $DesktopWinDir 'make_icon.py')
$IconPath = Join-Path $DesktopWinDir 'app.ico'

Write-Host "[2/4] Preparing clean dist directory: $DistDir"
if (Test-Path $DistDir) {
    Remove-Item -Recurse -Force $DistDir
}
New-Item -ItemType Directory -Force -Path $DistDir | Out-Null

$DistAppDir = Join-Path $DistDir 'app'
New-Item -ItemType Directory -Force -Path $DistAppDir | Out-Null

if ($AppSrcDir -eq $RootDir) {
    # Root repo layout: copy only runtime Python & static assets
    foreach ($sub in @('backends', 'examples', 'fonts', 'skills', 'static')) {
        $srcSub = Join-Path $RootDir $sub
        if (Test-Path $srcSub) {
            Copy-Item -Path $srcSub -Destination (Join-Path $DistAppDir $sub) -Recurse -Force
        }
    }
    Get-ChildItem -Path $RootDir -Filter '*.py' -File | ForEach-Object {
        Copy-Item -Path $_.FullName -Destination (Join-Path $DistAppDir $_.Name) -Force
    }
    if (Test-Path (Join-Path $RootDir 'LICENSE')) {
        Copy-Item (Join-Path $RootDir 'LICENSE') (Join-Path $DistDir 'LICENSE') -Force
    }
} else {
    $ExcludeDirs = @('__pycache__', '.pytest_cache', 'data', '.git')
    $ExcludeFiles = @('.overleaf.env', '.texlite.env', '.env', 'cookies.txt')
    Get-ChildItem -Path $AppSrcDir -Recurse -Force | ForEach-Object {
        $rel = $_.FullName.Substring($AppSrcDir.Length).TrimStart('\')
        $parts = $rel -split '\\'
        foreach ($p in $parts) {
            if ($ExcludeDirs -contains $p) { return }
        }
        if ($ExcludeFiles -contains $_.Name -or $_.Extension -eq '.pyc') { return }
        $target = Join-Path $DistAppDir $rel
        if ($_.PSIsContainer) {
            New-Item -ItemType Directory -Force -Path $target | Out-Null
        } else {
            $parent = Split-Path -Parent $target
            if (-not (Test-Path $parent)) {
                New-Item -ItemType Directory -Force -Path $parent | Out-Null
            }
            Copy-Item -Path $_.FullName -Destination $target -Force
        }
    }
}

# Remove any stale __pycache__ copied from source tree
Get-ChildItem -Path $DistAppDir -Directory -Recurse -Filter '__pycache__' -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force

Write-Host '[3/4] Compiling PaperWorkbench.exe via .NET Framework 4.8 csc.exe...'
$WvForms = Join-Path $WebViewDir 'lib\net462\Microsoft.Web.WebView2.WinForms.dll'
$WvNative = Join-Path $WebViewDir 'runtimes\win-x64\native\WebView2Loader.dll'
$OutExe = Join-Path $DistDir 'PaperWorkbench.exe'

Copy-Item $WvCore $DistDir -Force
Copy-Item $WvForms $DistDir -Force
Copy-Item $WvNative $DistDir -Force

$CsSource = Join-Path $DesktopWinDir 'PaperWorkbench.cs'
& $CscExe `
    /nologo `
    /optimize+ `
    /target:winexe `
    /platform:x64 `
    "/win32icon:$IconPath" `
    "/out:$OutExe" `
    "/reference:$WvCore" `
    "/reference:$WvForms" `
    "/reference:System.Web.Extensions.dll" `
    "/reference:System.Windows.Forms.dll" `
    "/reference:System.Drawing.dll" `
    $CsSource

if ($LASTEXITCODE -ne 0) {
    throw "csc.exe failed with exit code $LASTEXITCODE"
}

if (-not $NoShortcut) {
    Write-Host '[4/4] Creating Desktop shortcut...'
    $DesktopPath = [Environment]::GetFolderPath('Desktop')
    $ShortcutPath = Join-Path $DesktopPath 'Paper Workbench.lnk'
    $WshShell = New-Object -ComObject WScript.Shell
    $Shortcut = $WshShell.CreateShortcut($ShortcutPath)
    $Shortcut.TargetPath = $OutExe
    $Shortcut.WorkingDirectory = $DistDir
    $Shortcut.Description = 'Paper Workbench - Academic Three-Pane Revision & Rebuttal Studio'
    $Shortcut.IconLocation = "$OutExe,0"
    $Shortcut.Save()
    Write-Host "  Shortcut   : $ShortcutPath"
} else {
    Write-Host '[4/4] Skipped Desktop shortcut (-NoShortcut).'
}

if ($Zip) {
    $ZipPath = Join-Path $RootDir 'dist\PaperWorkbench-win-x64.zip'
    if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }
    Compress-Archive -Path (Join-Path $DistDir '*') -DestinationPath $ZipPath -Force
    Write-Host "  Portable   : $ZipPath"
}

Write-Host "Build completed successfully: $OutExe"
