param(
    [string]$AndroidSdk = "D:\Android",
    [string]$BuildToolsVersion = "35.0.1",
    [string]$Platform = "android-35",
    [string]$OutputApk = "",
    [string]$BuildDirName = "build",
    [string]$KeystorePath = "",
    [string]$KeystorePass = ""
)

$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $scriptDir
$buildDir = Join-Path $scriptDir $BuildDirName
$distDir = Join-Path $projectRoot "dist"
$keystore = if ($KeystorePath) { $KeystorePath } else { Join-Path $scriptDir "studyquiz-release.jks" }
$keystorePassFile = Join-Path $scriptDir "keystore.pass"
$keystorePassValue = if ($KeystorePass) {
    $KeystorePass
} elseif ($env:STUDYQUIZ_KS_PASS) {
    $env:STUDYQUIZ_KS_PASS
} elseif (Test-Path $keystorePassFile) {
    (Get-Content -Raw -Encoding UTF8 $keystorePassFile).Trim()
} else {
    ""
}
$manifestPath = Join-Path $scriptDir "AndroidManifest.xml"
[xml]$manifestDoc = Get-Content $manifestPath -Raw
$versionName = [string]$manifestDoc.manifest.versionName
$versionCode = [string]$manifestDoc.manifest.versionCode
$indexPath = Join-Path $projectRoot "index.html"
if (-not (Select-String -LiteralPath $indexPath -SimpleMatch "v$versionName" -Quiet)) {
    throw "index.html version label does not match AndroidManifest versionName v$versionName"
}
if (-not $OutputApk) {
    $OutputApk = Join-Path $distDir "sora-review-v$versionName.apk"
}

$aapt2 = Join-Path $AndroidSdk "build-tools\$BuildToolsVersion\aapt2.exe"
$d8 = Join-Path $AndroidSdk "build-tools\$BuildToolsVersion\d8.bat"
$zipalign = Join-Path $AndroidSdk "build-tools\$BuildToolsVersion\zipalign.exe"
$apksigner = Join-Path $AndroidSdk "build-tools\$BuildToolsVersion\apksigner.bat"
$androidJar = Join-Path $AndroidSdk "platforms\$Platform\android.jar"

foreach ($tool in @($aapt2, $d8, $zipalign, $apksigner, $androidJar)) {
    if (-not (Test-Path $tool)) {
        throw "Missing required tool: $tool"
    }
}

Write-Host "[1/7] Preparing build directories..."
if (Test-Path $buildDir) { Remove-Item -Recurse -Force $buildDir }
New-Item -ItemType Directory -Force -Path $buildDir, "$buildDir\compiled-res", "$buildDir\gen", "$buildDir\classes", "$buildDir\dex", "$buildDir\assets\www", $distDir | Out-Null

# Stage web assets into assets/www
foreach ($item in @("index.html", "manifest.json", "sw.js", "css", "js", "data", "assets")) {
    $src = Join-Path $projectRoot $item
    if (Test-Path $src) {
        Copy-Item -Recurse -Force $src "$buildDir\assets\www\"
    }
}

Write-Host "[2/7] Compiling resources with aapt2..."
& $aapt2 compile --dir "$scriptDir\res" -o "$buildDir\compiled-res\res.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

Write-Host "[3/7] Linking APK and generating R.java (without -A to avoid Windows backslash bug)..."
& $aapt2 link -I $androidJar `
    --manifest "$scriptDir\AndroidManifest.xml" `
    --java "$buildDir\gen" `
    -o "$buildDir\unsigned.apk" `
    "$buildDir\compiled-res\res.zip" `
    --auto-add-overlay
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

Write-Host "[4/7] Compiling Java sources..."
$javaFiles = @(
    "$scriptDir\src\com\studyquiz\app\MainActivity.java"
) + (Get-ChildItem -Recurse "$buildDir\gen" -Filter "*.java" | ForEach-Object { $_.FullName })

& javac -encoding UTF-8 -Xlint:-options -source 1.8 -target 1.8 -cp $androidJar -d "$buildDir\classes" $javaFiles
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

Write-Host "[5/7] Converting bytecode to DEX with d8..."
$classFiles = Get-ChildItem -Recurse "$buildDir\classes" -Filter "*.class" | ForEach-Object { $_.FullName }
& $d8 --release --min-api 24 --lib $androidJar --output "$buildDir\dex" $classFiles
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

Write-Host "[6/7] Injecting classes.dex and assets/www/* with forward-slash ZIP paths..."
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open("$buildDir\unsigned.apk", [System.IO.Compression.ZipArchiveMode]::Update)
try {
    Get-ChildItem "$buildDir\dex" -Filter "classes*.dex" | ForEach-Object {
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
            $zip, $_.FullName, $_.Name, [System.IO.Compression.CompressionLevel]::Optimal
        ) | Out-Null
    }

    $assetsRoot = (Resolve-Path "$buildDir\assets").Path
    Get-ChildItem -Recurse -File "$buildDir\assets" | ForEach-Object {
        $rel = $_.FullName.Substring($assetsRoot.Length + 1).Replace('\', '/')
        $entryName = "assets/$rel"
        $ext = $_.Extension.ToLowerInvariant()
        $level = if ($ext -in @(".png", ".jpg", ".jpeg", ".webp", ".gif")) {
            [System.IO.Compression.CompressionLevel]::NoCompression
        } else {
            [System.IO.Compression.CompressionLevel]::Optimal
        }
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $entryName, $level) | Out-Null
    }
} finally {
    $zip.Dispose()
}

# Verify zero backslashes in ZIP entries
$verifyZip = [System.IO.Compression.ZipFile]::OpenRead("$buildDir\unsigned.apk")
try {
    $badEntries = $verifyZip.Entries | Where-Object { $_.FullName.Contains('\') }
    if ($badEntries) {
        throw "Found backslash entries in APK: $(($badEntries | ForEach-Object { $_.FullName }) -join ', ')"
    }
    $hasIndex = $verifyZip.Entries | Where-Object { $_.FullName -eq 'assets/www/index.html' }
    if (-not $hasIndex) {
        throw "Missing exact entry assets/www/index.html"
    }
} finally {
    $verifyZip.Dispose()
}

Write-Host "[7/7] Aligning and signing APK..."
& $zipalign -f -p 4 "$buildDir\unsigned.apk" "$buildDir\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

if (-not (Test-Path $keystore)) {
    if (-not $keystorePassValue) {
        $passBytes = New-Object byte[] 24
        [System.Security.Cryptography.RandomNumberGenerator]::Fill($passBytes)
        $keystorePassValue = ([Convert]::ToBase64String($passBytes) -replace '[^A-Za-z0-9]', '')
    }
    Write-Host "Generating local signing keystore ($([System.IO.Path]::GetFileName($keystore)))..."
    & keytool -genkeypair -v `
        -keystore $keystore `
        -alias studyquiz `
        -keyalg RSA -keysize 2048 -validity 10000 `
        -storepass $keystorePassValue -keypass $keystorePassValue `
        -dname "CN=StudyQuiz,OU=Study,O=StudyQuiz,L=Local,ST=Local,C=CN"
    if ($LASTEXITCODE -ne 0) { throw "keytool failed" }
    Set-Content -Path $keystorePassFile -Value $keystorePassValue -Encoding UTF8 -NoNewline
    Write-Host "Saved local keystore passphrase to $keystorePassFile (gitignored)."
}
if (-not $keystorePassValue) {
    throw "Missing keystore passphrase: pass -KeystorePass, set STUDYQUIZ_KS_PASS, or create android/keystore.pass"
}

& $apksigner sign `
    --ks $keystore `
    --ks-key-alias studyquiz `
    --ks-pass "pass:$keystorePassValue" `
    --key-pass "pass:$keystorePassValue" `
    --out $OutputApk `
    "$buildDir\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "apksigner sign failed" }

& $apksigner verify --print-certs $OutputApk
if ($LASTEXITCODE -ne 0) { throw "apksigner verify failed" }

$sizeMB = [Math]::Round((Get-Item $OutputApk).Length / 1MB, 2)
Write-Host "SUCCESS: $OutputApk ($sizeMB MB)"
