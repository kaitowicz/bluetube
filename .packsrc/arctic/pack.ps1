$src = '.packsrc/arctic'
$packs = @(
  @{id='anim-borealis';     dir='anims';   file='borealis.js';  kind='anim';   name='Borealis'},
  @{id='viz-prism';         dir='vizs';    file='prism.js';     kind='viz';    name='Prism'},
  @{id='wtheme-borealis';   dir='wthemes'; file='borealis.css'; kind='wtheme'; name='Borealis'},
  @{id='qtheme-glacier';    dir='qthemes'; file='glacier.css';  kind='qtheme'; name='Glacier'},
  @{id='ptheme-glacier';    dir='pthemes'; file='glacier.css';  kind='ptheme'; name='Glacier'}
)
$tmp = Join-Path $env:TEMP 'arcticpacks'
if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
New-Item -ItemType Directory -Path $tmp | Out-Null
foreach ($p in $packs) {
  $d = Join-Path $tmp $p.id
  New-Item -ItemType Directory -Path $d | Out-Null
  New-Item -ItemType Directory -Path (Join-Path $d $p.dir) | Out-Null
  Copy-Item (Join-Path $src (Join-Path $p.dir $p.file)) (Join-Path $d (Join-Path $p.dir $p.file))
  $manifest = "name = `"$($p.name)`"`nversion = `"1.0.0`"`nauthor = `"bluetube`"`nkind = `"$($p.kind)`""
  Set-Content -Path (Join-Path $d 'manifest.toml') -Value $manifest -NoNewline
  Compress-Archive -Path (Join-Path $d '*') -DestinationPath (Join-Path 'mod-packs' ($p.id + '.zip')) -Force
}
Get-ChildItem 'mod-packs' -Filter '*.zip' | Where-Object { $_.Name -match 'borealis|prism|glacier' } | Select-Object Name, Length
