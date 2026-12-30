# Installs Rehedge on Windows. It opens in your browser.
#   irm https://raw.githubusercontent.com/puneet-chandna/rehedge/main/scripts/install.ps1 | iex
# Run it again to update. Set $env:REHEDGE_VERSION to pick a version.
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  $repo = 'puneet-chandna/rehedge'
  $releases = if ($env:REHEDGE_RELEASES) { $env:REHEDGE_RELEASES } else { "https://github.com/$repo/releases" }
  $version = $env:REHEDGE_VERSION
  if (-not $version) {
    try { $version = (Invoke-RestMethod "https://api.github.com/repos/$repo/releases/latest").tag_name.TrimStart('v') }
    catch { throw "No release was found at $releases." }
  }

  if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
    Write-Host 'Installing uv, which gives the app its own Python (https://docs.astral.sh/uv)'
    Invoke-RestMethod https://astral.sh/uv/install.ps1 | Invoke-Expression
    $env:Path = "$env:USERPROFILE\.local\bin;$env:Path"
  }

  $name = "rehedge-$version-py3-none-any.whl"
  $work = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid())
  New-Item -ItemType Directory $work | Out-Null
  try {
    Write-Host "Downloading $name"
    foreach ($file in 'SHA256SUMS', 'constraints.txt', $name) {
      Invoke-WebRequest -UseBasicParsing "$releases/download/v$version/$file" -OutFile (Join-Path $work $file)
    }
    foreach ($file in 'constraints.txt', $name) {
      $expected = Get-Content (Join-Path $work 'SHA256SUMS') | Where-Object { $_ -match "^(\S+)\s+$([regex]::Escape($file))$" } | ForEach-Object { $Matches[1] }
      if (-not $expected -or (Get-FileHash (Join-Path $work $file) -Algorithm SHA256).Hash -ne $expected) {
        throw "$file does not match its published checksum, so nothing was installed."
      }
    }
    # The constraints are the library versions this release was tested with.
    uv tool install --force --python 3.12 --constraints (Join-Path $work 'constraints.txt') (Join-Path $work $name)
    if ($LASTEXITCODE) { throw 'uv could not install the app.' }
    Write-Host "`nInstalled. Start it with: rehedge"
    if (-not (Get-Command rehedge -ErrorAction SilentlyContinue)) { Write-Host "If rehedge is not found, run 'uv tool update-shell' and open a new terminal." }
  } finally { Remove-Item -Recurse -Force $work }
}
