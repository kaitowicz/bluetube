$root = "C:\Users\Prezes\Desktop\zadko uzywane programy\ytmusicclient\latest"
$packs = Join-Path $root "..\bluetube-mods\packs"
$dst = Join-Path $env:TEMP "ref"
$names = @("wtheme-glass","qtheme-neon","ptheme-neon","theme-dracula","btheme-candy","anim-dino","viz-dino","otheme-synthwave","theme-dino","theme-rose","wtheme-dracula")
foreach ($n in $names) {
  $zip = Join-Path $packs "$n.zip"
  if (-not (Test-Path $zip)) { Write-Host "brak $n.zip"; continue }
  $out = Join-Path $dst $n
  Remove-Item -Recurse -Force $out -ErrorAction SilentlyContinue
  Expand-Archive -LiteralPath $zip -DestinationPath $out -Force
}
Get-ChildItem -Recurse -File $dst | ForEach-Object { $_.FullName }
