# Builds everything a release needs into dist/<version>: the setup program, the portable zip, latest.json
# (what running copies look at to find a newer version) and the checksums. Run from anywhere; needs blood and LLVM.
param([string]$Out = '')
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$llvm = 'C:\Program Files\LLVM\bin'
if (-not (Get-Command clang -ErrorAction SilentlyContinue)) { $env:PATH += ";$llvm" }
function Invoke-Tool([string]$Name, [string[]]$With) { & $Name @With; if ($LASTEXITCODE -ne 0) { throw "$Name failed ($LASTEXITCODE)." } }

$version = [regex]::Match((Get-Content app/package.blood -Raw), 'version: "(\d+\.\d+\.\d+)"').Groups[1].Value
$shown = [regex]::Match((Get-Content app/ui/perform.blood -Raw), 'VERSION: str = "([\d.]+)"').Groups[1].Value
if (-not $version -or $version -ne $shown) { throw "package.blood says '$version' and perform.blood '$shown'." }
if (-not $Out) { $Out = "dist/$version" }
$work = 'build/setup'
foreach ($d in $work, $Out) { if (Test-Path $d) { Remove-Item $d -Recurse -Force }; New-Item -ItemType Directory -Force $d | Out-Null }

Invoke-Tool blood 'build', 'azkar.main', '--release', '-o', 'build/release.exe'

# The program's folder, the same for the installed and the portable copy.
$app = "$work/Azkaria"
New-Item -ItemType Directory -Force "$app/assets", "$app/licenses" | Out-Null
Copy-Item build/release.exe "$app/Azkaria.exe"
Copy-Item assets/fonts, assets/sounds, assets/quran "$app/assets" -Recurse
Copy-Item LICENSE "$app/licenses/Azkaria-MIT.txt"
Copy-Item pkg/ui/LICENSE "$app/licenses/Blood-ui-MIT.txt"
Copy-Item pkg/ui/win/DirectX-Headers.LICENSE "$app/licenses/DirectX-Headers.txt"
Copy-Item assets/fonts/Amiri-OFL.txt, assets/fonts/IBMPlex-OFL.txt, docs/Tanzil-notice.txt, docs/Tafsir-notice.txt, docs/Unicode-license.txt "$app/licenses"
Copy-Item assets/sounds/CREDITS.txt "$app/licenses/Sounds.txt"
# The user's part of the README as plain text.
$text = ((Get-Content README.md -Raw -Encoding utf8) -split "\n---\r?\n")[0] -replace '(?m)^!\[.*\)\s*$', '' -replace '\[([^\]]+)\]\(([^)]+)\)', '$1 ($2)' -replace '</?(div|img|p|a|b|br)\b[^>]*>', '' -replace '[`*]', '' -replace '(?m)^#+ ', ''
Set-Content "$app/README.txt" $text.Trim() -Encoding utf8BOM

# The portable copy.
Copy-Item $app "$work/portable/Azkaria" -Recurse
Set-Content "$work/portable/Azkaria/portable.txt" "مع وجود هذا الملف تُحفظ بياناتك في مجلد data هنا بجوار البرنامج.`nWhile this file is here, your data is kept in the data folder beside the program." -Encoding utf8BOM
Compress-Archive -Path "$work/portable/Azkaria" -DestinationPath "$Out/Azkaria-Portable-$version.zip"

# The uninstaller, then the setup program that carries it all.
Copy-Item app/assets/azkar.ico, tools/setup/setup.manifest, tools/setup/setup.rc $work
$defs = "/DVER_COMMAS=$($version -replace '\.', ','),0", "/DVER_TEXT=`"$version`""
$flags = '-O2', '-Wall', '-Wextra', '-D_CRT_SECURE_NO_WARNINGS', "-DVERSION=L`"$version`"", 'tools/setup/setup.c'
$libs = 'user32', 'shell32', 'ole32', 'uuid', 'advapi32', 'comctl32', 'cabinet' | ForEach-Object { "-l$_" }
$libs += '-Wl,/SUBSYSTEM:WINDOWS', '-Wl,/MANIFEST:NO'
Invoke-Tool llvm-rc (@('/DUNINSTALL', '/DWHAT="Azkaria Uninstall"') + $defs + "/FO$work/uninstall.res", "$work/setup.rc")
Invoke-Tool clang (@('-DUNINSTALL') + $flags + '-Wno-unused-function', '-Wno-unneeded-internal-declaration' + "$work/uninstall.res" + $libs + '-o', "$app/Uninstall.exe")
Invoke-Tool clang '-O2', '-D_CRT_SECURE_NO_WARNINGS', 'tools/setup/pack.c', '-lcabinet', '-o', "$work/pack.exe"
Invoke-Tool "$work/pack.exe" $app, "$work/payload.bin"
Invoke-Tool llvm-rc (@('/DWHAT="Azkaria Setup"') + $defs + "/FO$work/setup.res", "$work/setup.rc")
$setup = "$Out/Azkaria-Setup-$version.exe"
Invoke-Tool clang ($flags + "$work/setup.res" + $libs + '-o', $setup)

$sum = (Get-FileHash $setup -Algorithm SHA256).Hash.ToLower()
Set-Content "$Out/latest.json" "{`"version`":`"$version`",`"sha256`":`"$sum`"}" -NoNewline
$lines = Get-ChildItem $Out -File | ForEach-Object { "$((Get-FileHash $_ -Algorithm SHA256).Hash.ToLower())  $($_.Name)" }
Set-Content "$Out/SHA256SUMS.txt" (($lines -join "`n") + "`n") -NoNewline
Get-ChildItem $Out | Select-Object Name, Length | Format-Table -AutoSize
