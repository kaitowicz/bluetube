$root = '.packsrc'
$packs = @('matrix','synthwave','dracula','dino','bmw')
$dirMap = @{
  'themes'  = @('theme','theme')
  'bthemes' = @('btheme','btheme')
  'anims'   = @('anim','anim')
  'vizs'    = @('viz','viz')
  'qthemes' = @('qtheme','qtheme')
  'pthemes' = @('ptheme','ptheme')
  'wthemes' = @('wtheme','wtheme')
}
$names = @{ matrix='Matrix'; synthwave='Synthwave'; dracula='Dracula'; dino='Pink Dino'; bmw='BMW' }
$tmp = Join-Path $env:TEMP 'megapacks'
if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
New-Item -ItemType Directory -Path $tmp | Out-Null
$count = 0
foreach ($p in $packs) {
  foreach ($d in $dirMap.Keys) {
    $srcDir = Join-Path $root (Join-Path $p $d)
    if (-not (Test-Path $srcDir)) { continue }
    foreach ($f in (Get-ChildItem $srcDir -File)) {
      $base = [IO.Path]::GetFileNameWithoutExtension($f.Name)
      $packId = $dirMap[$d][0] + '-' + $base
      $kind = $dirMap[$d][1]
      $name = $names[$p]
      if ($f.Extension -eq '.json') {
        try { $name = (Get-Content $f.FullName -Raw -Encoding UTF8 | ConvertFrom-Json).name } catch {}
      }
      $dd = Join-Path $tmp $packId
      New-Item -ItemType Directory -Path (Join-Path $dd $d) -Force | Out-Null
      Copy-Item $f.FullName (Join-Path $dd (Join-Path $d $f.Name))
      $manifest = "name = `"$name`"`nversion = `"1.0.0`"`nauthor = `"bluetube`"`nkind = `"$kind`""
      [System.IO.File]::WriteAllText((Join-Path $dd 'manifest.toml'), $manifest, (New-Object System.Text.UTF8Encoding($false)))
      Compress-Archive -Path (Join-Path $dd '*') -DestinationPath (Join-Path 'mod-packs' ($packId + '.zip')) -Force
      $count++
      Write-Output "packed $packId"
    }
  }
}
Write-Output "total: $count"
