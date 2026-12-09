$src = '.packsrc/themes'
$ids = @('emerald','mono','rose','sunset','violet')
$tmp = Join-Path $env:TEMP 'themepacks'
if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
New-Item -ItemType Directory -Path $tmp | Out-Null
foreach ($id in $ids) {
  $j = Get-Content (Join-Path $src ($id + '.json')) -Raw -Encoding UTF8 | ConvertFrom-Json
  $d = Join-Path $tmp ('theme-' + $id)
  New-Item -ItemType Directory -Path (Join-Path $d 'themes') -Force | Out-Null
  Copy-Item (Join-Path $src ($id + '.json')) (Join-Path (Join-Path $d 'themes') ($id + '.json'))
  $manifest = "name = `"$($j.name)`"`nversion = `"2.1.0`"`nauthor = `"bluetube`"`nkind = `"theme`""
  [System.IO.File]::WriteAllText((Join-Path $d 'manifest.toml'), $manifest, (New-Object System.Text.UTF8Encoding($false)))
  Compress-Archive -Path (Join-Path $d '*') -DestinationPath (Join-Path 'mod-packs' ('theme-' + $id + '.zip')) -Force
}
Get-ChildItem 'mod-packs' -Filter 'theme-*.zip' | Select-Object Name, Length
