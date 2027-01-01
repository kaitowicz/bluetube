$packs = "C:\Users\Prezes\Desktop\zadko uzywane programy\ytmusicclient\latest\..\bluetube-mods\packs"
$dst = Join-Path $env:TEMP "allpacks"
Remove-Item -Recurse -Force $dst -ErrorAction SilentlyContinue
Get-ChildItem -File $packs -Filter *.zip | ForEach-Object {
  $out = Join-Path $dst $_.BaseName
  Expand-Archive -LiteralPath $_.FullName -DestinationPath $out -Force
}
Write-Host "ok"
