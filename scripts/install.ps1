# Installs Rehedge on Windows. It opens in your browser.
#   powershell -c "irm https://rehedge.in/install.ps1 | iex"
# Run it again to update. $env:REHEDGE_VERSION picks a version, $env:REHEDGE_AGAIN = 1 installs the
# same one again and $env:NO_COLOR = 1 keeps the output plain.
# This file is plain ASCII, because Windows PowerShell 5.1 can misread anything else.
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'

  # --- The install --------------------------------------------------------------------------

  # Runs behind the picture on its own thread, or in the open where there is none.
  $install = {
    param($s)
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'

    # What the work is doing now: words, its share of the whole (from, to), and how to measure it.
    function Set-Now($says, $from, $to, $kind) {
      if ($s.draw) { $s.now = @{ says = $says; from = $from; to = $to; kind = $kind }; return }
      Write-Host '  > ' -ForegroundColor DarkCyan -NoNewline; Write-Host $says
    }

    # Downloads a release file and stops unless it matches the published checksum.
    function Get-ReleaseFile($name, $from, $to) {
      $path = Join-Path $s.work $name
      $url = "$($s.files)/$name"
      Set-Now $(if ($s.draw) { 'Downloading' } else { "Downloading $name" }) $from $to 'file'
      for ($try = 1; ; $try++) {
        try {
          if (-not $s.full) { Invoke-WebRequest -UseBasicParsing $url -OutFile $path; break }
          # A dropped or stalled connection carries on from where it stopped.
          $have = if (Test-Path $path) { (Get-Item $path).Length } else { 0 }
          $ask = [Net.WebRequest]::Create($url)
          $ask.Timeout = 20000; $ask.ReadWriteTimeout = 20000
          if ($have) { $ask.AddRange([long]$have) }
          $reply = $ask.GetResponse()
          $file = $null
          try {
            if ([int]$reply.StatusCode -ne 206) { $have = 0 }
            $s.whole = $have + $reply.ContentLength; $s.size = $have
            $file = [IO.File]::Open($path, $(if ($have) { 'Append' } else { 'Create' }))
            $from_web = $reply.GetResponseStream()
            $buffer = New-Object byte[] 65536
            while (($count = $from_web.Read($buffer, 0, $buffer.Length)) -gt 0) { $file.Write($buffer, 0, $count); $s.size += $count }
          } finally { if ($file) { $file.Close() }; $reply.Close() }
          if ($s.size -ge $s.whole) { break }
          throw 'The connection closed early.'
        } catch {
          $reason = $_.Exception
          while ($reason -and -not $reason.Response) { $reason = $reason.InnerException }
          if ($try -ge 8 -or ($reason -and [int]$reason.Response.StatusCode -ge 400 -and [int]$reason.Response.StatusCode -lt 500)) {
            throw $(if ($name -eq 'SHA256SUMS' -and $reason -and [int]$reason.Response.StatusCode -eq 404) { "Version $($s.version) has no installable files at $($s.files)." } else { "Could not download $url." })
          }
          Set-Now 'Reconnecting' $from $to 'file'
          Start-Sleep 2
          if ($s.draw) { Set-Now 'Downloading' $from $to 'file' }
        }
      }
      if ($name -eq 'SHA256SUMS') { return }
      $expected = Get-Content (Join-Path $s.work 'SHA256SUMS') | Where-Object { $_ -match "^(\S+)\s+$([regex]::Escape($name))$" } | ForEach-Object { $Matches[1] }
      # Get-FileHash can fail in Windows PowerShell where it is locked down.
      $actual = try { (Get-FileHash $path -Algorithm SHA256).Hash } catch { (certutil -hashfile $path SHA256)[1] -replace ' ' }
      if (-not $expected -or $actual -ne $expected) {
        throw "$name does not match its published checksum, so nothing was installed."
      }
    }

    # Runs a program, and reads what it says when there is a picture to keep clean.
    function Invoke-Program($program, $arguments, $failed) {
      if (-not $s.draw) {
        $ErrorActionPreference = 'Continue' # PowerShell ISE takes anything a program says on the side for an error.
        & $program @arguments
        if ($LASTEXITCODE) { throw $failed }
        return
      }
      $start = New-Object Diagnostics.ProcessStartInfo $program
      $start.Arguments = ($arguments | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }) -join ' '
      $start.UseShellExecute = $false; $start.CreateNoWindow = $true
      $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
      $s.process = [Diagnostics.Process]::Start($start)
      $printed = $s.process.StandardOutput.ReadToEndAsync()
      # uv names each large library with its size, then names it again once it has arrived.
      while ($null -ne ($line = $s.process.StandardError.ReadLine())) {
        $s.log += "$line`n"
        if ($line -match '^\s*Downloading (?!cpython)(\S+) \(([\d.]+)') { $s.sizes[$Matches[1]] = [double]$Matches[2]; $s.all += [double]$Matches[2] }
        elseif ($line -match '^\s*Downloaded (?!cpython)(\S+)') { $s.here += $s.sizes[$Matches[1]]; $s.arrived++ }
        elseif ($line -match '^\s*(Resolved|Prepared|Installed) ') { $s.step = @{ Resolved = 1; Prepared = 2; Installed = 3 }[$Matches[1]] }
      }
      $s.process.WaitForExit()
      $s.log += $printed.Result
      if ($s.process.ExitCode) { throw "$failed It said:`n$((($s.log.Trim() -split "`n") | Select-Object -Last 15) -join "`n")" }
      $s.process = $null
    }

    if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
      Set-Now 'Installing uv, which gives the app its own Python' 0.01 0.12 6
      # In a PowerShell of its own, because uv refuses to install where Windows blocks scripts, and it does by default.
      $shell = (Get-Process -Id $PID).Path -replace '_ise\.exe$', '.exe' # PowerShell ISE cannot run a command, but the one beside it can.
      Invoke-Program $shell @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://astral.sh/uv/install.ps1 | iex') 'uv could not be installed. See https://docs.astral.sh/uv.'
      $env:Path = "$env:Path;$HOME\.local\bin"
    }
    Get-ReleaseFile 'SHA256SUMS' 0.12 0.13
    Get-ReleaseFile "rehedge-$($s.version)-py3-none-any.whl" 0.13 0.2
    Get-ReleaseFile 'constraints.txt' 0.2 0.22 # The library versions this release was tested with.
    Set-Now 'Setting up its own Python and libraries' 0.22 1 'uv'
    Invoke-Program (Get-Command uv).Source @('tool', 'install', '--force', '--python', '3.12', '--constraints', (Join-Path $s.work 'constraints.txt'), (Join-Path $s.work "rehedge-$($s.version)-py3-none-any.whl")) 'uv could not install the app.'
  }

  # --- What people see ----------------------------------------------------------------------

  # Draws one of two pictures until the work is done, the same two as install.sh.
  #   A first install paints a day of dealer gamma: time across, price up, blue where hedging absorbs
  #   moves and orange where it adds to them. It is the example market and the formula on rehedge.in.
  #   An update rolls the old version number over to the new one, like an odometer.
  # Windows PowerShell is slow, so colours are looked up rather than mixed wherever they can be, every
  # column is worked out when it is first needed, and a frame that takes too long carries on in the next.
  function Show-Picture($s, $working, $old, $new) {
    $esc = [string][char]27; $half = [string][char]0x2580
    $screen = New-Object IO.StreamWriter ([Console]::OpenStandardOutput()), (New-Object Text.UTF8Encoding $false), 65536
    $out = New-Object Text.StringBuilder
    $update = [bool]$old
    $title = "  $esc[1mRehedge$esc[0m $new   $esc[2m$(if ($update) { "Updating from $old" } else { 'Dealer gamma for same-day options' })$esc[0m"

    # Every colour is a place on a ramp of 64, from the near-black behind the picture to its brightest.
    # The map has 18 ramps: two sides, in nine steps from unlit to lit.
    $red = New-Object double[] 1280; $green = New-Object double[] 1280; $blue = New-Object double[] 1280; $text = New-Object string[] 1280
    function Add-Ramp($at, $stops) {
      $count = $stops.Length / 3 - 1
      for ($i = 0; $i -lt 64; $i++) {
        $place = $i / 63 * $count; $low = [Math]::Min([Math]::Floor($place), $count - 1); $place -= $low; $low *= 3
        $red[$at + $i] = $stops[$low] + ($stops[$low + 3] - $stops[$low]) * $place
        $green[$at + $i] = $stops[$low + 1] + ($stops[$low + 4] - $stops[$low + 1]) * $place
        $blue[$at + $i] = $stops[$low + 2] + ($stops[$low + 5] - $stops[$low + 2]) * $place
      }
    }
    Add-Ramp 0 (20, 20, 20, 30, 37, 41, 43, 56, 63, 60, 77, 86)
    Add-Ramp 64 (20, 20, 20, 40, 33, 29, 61, 48, 40, 84, 66, 55)
    Add-Ramp 1024 (20, 20, 20, 26, 48, 58, 52, 104, 124, 88, 156, 180, 118, 188, 210, 160, 220, 236, 226, 246, 252)
    Add-Ramp 1088 (20, 20, 20, 62, 35, 23, 134, 68, 34, 204, 106, 50, 234, 136, 80, 244, 172, 122, 255, 226, 202)
    $gold = 1152; Add-Ramp $gold (20, 20, 20, 78, 63, 27, 164, 131, 41, 248, 198, 61, 255, 222, 128, 255, 244, 208)
    $grey = 1216; Add-Ramp $grey (20, 20, 20, 64, 64, 65, 112, 112, 113, 160, 159, 157, 208, 206, 201, 255, 255, 252)
    for ($i = 128; $i -lt 1024; $i++) {
      $from = $i % 128; $to = 1024 + $from; $lit = ($i - $from) / 1024
      $red[$i] = $red[$from] + ($red[$to] - $red[$from]) * $lit
      $green[$i] = $green[$from] + ($green[$to] - $green[$from]) * $lit
      $blue[$i] = $blue[$from] + ($blue[$to] - $blue[$from]) * $lit
    }
    for ($i = 0; $i -lt 1280; $i++) { $text[$i] = "$([int]$red[$i]);$([int]$green[$i]);$([int]$blue[$i])" }

    # The price through the example day: it falls fast where hedging pushes, then sticks near 7,400.
    $stops = 7356, 7368, 7349, 7318, 7291, 7302, 7338, 7327, 7362, 7398, 7421, 7409, 7394, 7404, 7399, 7401
    function Get-Price($t) {
      $at = $t * 15; $i = [int][Math]::Min([Math]::Floor($at), 14); $at -= $i
      $stops[$i] + ($stops[$i + 1] - $stops[$i]) * $at * $at * (3 - 2 * $at) + (1 - $t) * (4 * [Math]::Sin(61 * $t) + 3 * [Math]::Sin(97 * $t + 1) + 3 * [Math]::Sin(173 * $t))
    }
    # How strong gamma is in one column of the map, and on which side.
    $held = -700, -900, -4200, -900, -1500, -1100, -1900, -8200, -1700, -5200, 1900, 3600, 5200, 2600, 4600, -3900, -5400, 9400, 1500, 2700, 1100, 1200, 5100, 600, 700, 500, 300
    function Set-MapColumn($x, $width, $height, $value, $side, $held) {
      $raw = New-Object double[] $height
      $t = ($x - 0.5) / $width; $years = (384 * [Math]::Pow(1 - $t, 2.3) + 5) / 525960
      $scale = 0.21 * [Math]::Sqrt($years); $drift = 0.04335 * $years; $reach = [int][Math]::Ceiling(7360 * $scale * 0.55)
      $peak = 0.0
      for ($y = 0; $y -lt $height; $y++) {
        $price = 7472 - 232 * ($y + 0.5) / $height; $sum = 0.0
        $middle = [int](($price - 7230) / 10); $last = [Math]::Min(26, $middle + $reach)
        for ($i = [Math]::Max(0, $middle - $reach); $i -le $last; $i++) {
          $d = ($price / (7230 + 10 * $i) - 1 + $drift) / $scale
          $sum += $held[$i] * [Math]::Exp(-0.5 * $d * $d)
        }
        $raw[$y] = $sum; if ($sum -lt 0) { $sum = -$sum }; if ($sum -gt $peak) { $peak = $sum }
      }
      for ($y = 0; $y -lt $height; $y++) {
        $v = $raw[$y] / $peak; $i = $x * $height + $y
        if ($v -lt 0) { $v = -$v; $side[$i] = 64 }
        $value[$i] = [Math]::Pow($v, 1.25) * (0.52 + 0.48 * $t) # Soft hills at the open, bright spikes by the close.
      }
    }

    # Digits are strokes on a grid 6 wide and 10 tall. A slash lifts the pen.
    $strokes = @{
      '0' = '2.4 0 3.6 0 4.9 .5 5.8 1.7 6 3.2 6 6.8 5.8 8.3 4.9 9.5 3.6 10 2.4 10 1.1 9.5 .2 8.3 0 6.8 0 3.2 .2 1.7 1.1 .5 2.4 0'
      '1' = '1 2 3.8 0 3.8 10'
      '2' = '.1 2.6 .4 1.3 1.3 .3 2.4 0 3.6 0 4.8 .4 5.6 1.4 5.8 2.7 5.2 4.2 .2 10 6 10'
      '3' = '.2 1.6 1.1 .4 2.4 0 3.6 0 4.8 .4 5.6 1.5 5.6 3.1 4.7 4.3 2.7 4.6 4.8 5 5.8 6.2 6 7.6 5.6 8.8 4.7 9.7 3.6 10 2.4 10 1.1 9.6 .1 8.3'
      '4' = '4.5 10 4.5 0 0 7 6.2 7'
      '5' = '5.5 0 .9 0 .5 4.5 1.6 3.9 2.8 3.7 4 3.9 5.2 4.6 5.9 5.9 5.9 7.7 5.2 9.1 3.8 10 2.3 10 1 9.6 0 8.5'
      '6' = '5.4 1.3 4.7 .4 3.6 0 2.4 0 1.1 .7 .3 2.2 0 4.4 0 7 .3 8.5 1.2 9.6 2.4 10 3.6 10 4.8 9.6 5.7 8.5 6 6.9 5.7 5.4 4.8 4.3 3.6 3.9 2.4 3.9 1.1 4.4 .1 5.8'
      '7' = '0 0 6 0 2.4 10'
      '8' = '2.4 0 3.6 0 4.8 .4 5.5 1.4 5.5 3 4.7 4.2 3 4.6 1.3 4.2 .5 3 .5 1.4 1.2 .4 2.4 0 / 3 4.6 4.8 5.1 5.8 6.1 6 7.5 5.7 8.7 4.8 9.7 3.6 10 2.4 10 1.2 9.7 .3 8.7 0 7.5 .2 6.1 1.2 5.1 3 4.6'
      '9' = '.6 8.7 1.3 9.6 2.4 10 3.6 10 4.9 9.3 5.7 7.8 6 5.6 6 3 5.7 1.5 4.8 .4 3.6 0 2.4 0 1.2 .4 .3 1.5 0 3.1 .3 4.6 1.2 5.7 2.4 6.1 3.6 6.1 4.9 5.6 5.9 4.2'
      '.' = '0 9.8 0 9.8'
    }
    foreach ($digit in @($strokes.Keys)) {
      $lines = New-Object Collections.Generic.List[double[]]
      foreach ($piece in $strokes[$digit] -split ' / ') {
        $pen = [double[]]($piece -split ' ')
        for ($i = 0; $i + 3 -lt $pen.Length; $i += 2) { $lines.Add([double[]]($pen[$i], $pen[$i + 1], ($pen[$i + 2] - $pen[$i]), ($pen[$i + 3] - $pen[$i + 1]))) }
      }
      $strokes[$digit] = $lines
    }
    # The distance from each pixel to the nearest stroke, in one column of a digit.
    function Get-DigitColumn($lines, $px, $pitch, $unit) {
      $edge = New-Object double[] $pitch; $thick = [Math]::Max(0.95 * $unit, 0.6)
      for ($y = 0; $y -lt $pitch; $y++) {
        $py = ($y + 0.5 - $pitch / 2) / $unit + 5; $near = 9999.0
        foreach ($l in $lines) {
          $dx = $l[2]; $dy = $l[3]; $ax = $px - $l[0]; $ay = $py - $l[1]; $length = $dx * $dx + $dy * $dy
          if ($length) { $t = ($ax * $dx + $ay * $dy) / $length; if ($t -gt 1) { $t = 1 }; if ($t -gt 0) { $ax -= $t * $dx; $ay -= $t * $dy } }
          $d = $ax * $ax + $ay * $ay
          if ($d -lt $near) { $near = $d }
        }
        $edge[$y] = [Math]::Sqrt($near) * $unit - $thick
      }
      , $edge
    }

    # Which old digit turns into which new one.
    $from = @(); $to = @()
    if ($update) {
      $was = @($old -split '\.'); $is = @($new -split '\.')
      for ($i = 0; $i -lt [Math]::Max($was.Length, $is.Length); $i++) {
        if ($i) { $from += if ($i -lt $was.Length) { '.' } else { ' ' }; $to += if ($i -lt $is.Length) { '.' } else { ' ' } }
        $size = [Math]::Max("$($was[$i])".Length, "$($is[$i])".Length)
        $from += "$($was[$i])".PadLeft($size).ToCharArray() | ForEach-Object { "$_" }
        $to += "$($is[$i])".PadLeft($size).ToCharArray() | ForEach-Object { "$_" }
      }
    }

    $rows = $columns = 0; $drawn = $false; $resume = 1; $current = $null; $says = 'Starting'; $detail = ''
    $kind = 1; $share = 0.0, 0.01; $spent = $began = $shown = $born = $flash = 0.0; $landed = -1.0; $copying = 0.0; $first = 0
    $sweep = -20.0; $beam = 0.45; $spread = 6.0; $phase = 'work'
    $clock = [Diagnostics.Stopwatch]::StartNew(); $before = 0.0
    try {
      $screen.Write("$esc[?25l")
      while ($true) {
        # --- Fits the picture to the window, again whenever the window changes size.
        if ([Console]::WindowHeight -ne $rows -or [Console]::WindowWidth -ne $columns) {
          $rows = [Console]::WindowHeight; $columns = [Console]::WindowWidth
          $roomy = $rows -ge 20; $footer = -not $update -and $rows -ge 12
          $tall = [Math]::Max(2, [Math]::Min(24, $rows - 4 - [int]$footer - 4 * [int]$roomy)); $height = 2 * $tall
          $gutter = if (-not $update -and $roomy -and $columns -ge 72) { 7 } else { 0 }
          $width = [Math]::Max(8, [Math]::Min(120, $columns - 4 - $gutter))
          $under = $tall + [int]$footer + [int]($roomy -or $footer) + 1
          $pixel = New-Object string[] (($width + 1) * $height); $seen = New-Object string[] (($width + 1) * $tall)
          $state = New-Object long[] ($width + 1); for ($x = 0; $x -le $width; $x++) { $state[$x] = -1 }
          $moved = New-Object int[] ($width + 1); $mark = New-Object string[] $tall
          $line = New-Object double[] ($width + 2)
          if ($update) {
            $ribbon = if ($height -ge 24) { 4 } elseif ($height -gt 6) { 2 } else { 1 }
            $face = $height - $ribbon - [int]($height -ge 12)
            $units = 0.0; for ($i = 0; $i -lt $to.Length; $i++) { $units += if ("$($from[$i])$($to[$i])" -match '\.') { 3.6 } else { 9.4 } }
            $unit = [Math]::Min($width * 0.94 / $units, $face / $(if ($height -ge 24) { 14.8 } else { 12.6 }))
            $pitch = [int][Math]::Min(15.5 * $unit, $face)
            $broad = New-Object int[] $to.Length; $turn = New-Object double[] $to.Length; $digits = @{}; $growing = $false
            for ($i = 0; $i -lt $to.Length; $i++) {
              $broad[$i] = [int]($(if ("$($from[$i])$($to[$i])" -match '\.') { 3.6 } else { 9.4 }) * $unit)
              if ($from[$i] -eq ' ' -or $to[$i] -eq ' ') { $growing = $true }
            }
            $curve = New-Object double[] $face
            for ($y = 0; $y -lt $face; $y++) { $d = ($y - ($face - 1) / 2) / ($face / 2); $curve[$y] = [Math]::Sqrt(1 - 0.85 * $d * $d) }
            for ($x = 0; $x -le $width; $x++) { $line[$x] = $height - $ribbon - 0.5 + (0.5 + (7356 - (Get-Price ($x / $width))) / 130) * $ribbon }
          } else {
            $value = New-Object double[] (($width + 1) * $height); $side = New-Object int[] (($width + 1) * $height); $made = New-Object bool[] ($width + 1)
            for ($x = 0; $x -le $width; $x++) { $line[$x] = (7472 - (Get-Price ($x / $width))) / 232 * $height - 0.5 }
          }
          if ($drawn) { [void]$out.Append("$esc[H$esc[J"); if ($roomy) { [void]$out.Append("`n$title`n`n") } }
          $drawn = $false; $resume = 1
          $before = $clock.Elapsed.TotalSeconds
        }

        # --- How far the work is.
        $time = $clock.Elapsed.TotalSeconds; $passed = [Math]::Min(0.12, $time - $before); $before = $time
        if ($phase -eq 'work') {
          $done = $working.IsCompleted
          if ($done -and $s.failed) { return }
          $now = $s.now
          if ($now -and -not [object]::ReferenceEquals($now, $current)) {
            $current = $now; $says = $now.says; $share = $now.from, $now.to; $kind = $now.kind; $spent = 0.0; $began = $time; $first = $s.size; $detail = ''
          }
          $spent += $passed
          if ($kind -eq 'file') {
            $measured = if ($s.whole -gt 0) { $s.size / $s.whole } else { 0 }
            $detail = if ($s.whole -gt 100000) { '{0:0.0} of {1:0.0} MB' -f ($s.size / 1MB), ($s.whole / 1MB) } else { '' }
            if ($spent -ge 3 -and $s.size -gt $first -and $s.size -lt $s.whole) {
              $left = [int](($s.whole - $s.size) * $spent / ($s.size - $first)) + 1
              $detail += if ($left -lt 60) { "   $left s left" } else { "   $([int]($left / 60)) min left" }
            }
          } elseif ($kind -eq 'uv') {
            if ($s.step -lt 2) { $copying = $spent } # Once they are all here, uv copies thousands of files without a word.
            $measured = if (-not $s.step) { 0.15 * (1 - [Math]::Exp(-$spent / 8)) }
              elseif ($s.step -eq 1) { 0.15 + $(if ($s.all) { 0.45 * $s.here / $s.all } else { 0 }) }
              else { 0.6 + 0.38 * (1 - [Math]::Exp(($copying - $spent) / 8)) }
            $detail = if ($s.step -eq 1 -and $s.sizes.Count) { "$($s.arrived) of $($s.sizes.Count) libraries" } else { '' }
          } else { $measured = 1 - [Math]::Exp(-$spent / $kind) }
          $goal = if ($done) { 1 } else { $share[0] + ($share[1] - $share[0]) * [Math]::Min(1.0, $measured) }
          if ($goal -gt $shown) { $shown += [Math]::Min(0.36 * $passed, ($goal - $shown) * (1 - [Math]::Exp($(if ($done) { -4 } else { -2.7 }) * $passed))) } # Never so fast that nobody sees it.
          if ($done -and $shown -gt 0.996) {
            # The end: one last pass of light over the finished day, or the last wheel dropping into place.
            $shown = 1.0; $phase = 'end'; $detail = ''
            if ($update) { $says = 'Updated'; $beam = 0.0; $landed = 0.0 } else { $says = 'Installed'; $beam = 0.75; $spread = $width / 9; $sweep = -$width / 5 }
          } elseif (-not $done -and $shown -gt 0.99) { $shown = 0.99 }
          $born = [Math]::Min(1.0, $born + $passed / 0.9)
          if ($phase -eq 'work') { $sweep += $width * $passed / 1.9; if ($sweep -gt $width * 1.6) { $sweep = -14.0 } }
        } elseif ($phase -eq 'end') {
          if ($update) {
            $landed += $passed
            $flash = if ($landed -lt 0.11) { $landed / 0.11 } else { [Math]::Exp(-($landed - 0.11) * 3.2) }
            if ($landed -gt 1.7) { $phase = 'last' }
          } else { $sweep += $width * $passed * 1.15; if ($sweep -gt $width * 1.3) { $phase = 'last' } }
          if ($phase -eq 'last') { $flash = $beam = 0.0 }
        }

        # --- Draws the columns where something moved.
        $head = 1 + $shown * ($width - 2.5); $x = [int][Math]::Floor($head)
        $tip = $line[$x] + ($line[$x + 1] - $line[$x]) * ($head - $x)
        if ($update) {
          # The right-hand wheels lead.
          for ($i = 0; $i -lt $to.Length; $i++) {
            if ($from[$i] -eq $to[$i]) { $turn[$i] = 0; continue }
            $t = [Math]::Max(0.0, [Math]::Min(1.0, $shown * 1.15 - 0.15 * ($to.Length - 1 - $i) / $to.Length))
            $turn[$i] = if ($landed -lt 0) { 0.84 * $t * $t * (3 - 2 * $t) } else { 1 - 0.16 * [Math]::Exp(-7 * $landed) * [Math]::Cos(15 * $landed) }
          }
          if (-not $drawn -or $growing) {
            # A wheel that was not there before makes room for itself as it arrives.
            $wheel = New-Object int[] ($width + 1); $inside = New-Object int[] ($width + 1); $total = 0
            $wide = for ($i = 0; $i -lt $to.Length; $i++) {
              $w = if (-not $growing) { $broad[$i] } elseif ($from[$i] -eq ' ') { [int]($broad[$i] * [Math]::Min(1.0, $turn[$i])) } elseif ($to[$i] -eq ' ') { [int]($broad[$i] * [Math]::Max(0.0, 1 - $turn[$i])) } else { $broad[$i] }
              $total += $w; $w
            }
            for ($x = 0; $x -le $width; $x++) { $wheel[$x] = -1 }
            $x = [int][Math]::Floor(($width - $total) / 2)
            for ($i = 0; $i -lt $to.Length; $i++) { for ($k = 0; $k -lt $wide[$i]; $k++) { $x++; $wheel[$x] = $i; $inside[$x] = $k + [int][Math]::Floor(($broad[$i] - $wide[$i]) / 2) } }
          }
        }
        $changed = 0
        for ($n = 0; $n -lt $width; $n++) {
          $x = $resume; $resume = $x % $width + 1
          $behind = $head - $x; $d = ($x - $sweep) / $spread
          $light = if ($beam -and $d * $d -lt 6) { $beam * [Math]::Exp(-$d * $d) } else { 0.0 }
          $near = $behind -gt -9 -and $behind -lt 9
          $trail = if ($behind -le 0) { 1 } else { [Math]::Exp(-$behind / 14) }
          $key = [long][int]($light * 40) + 100 * $(if ($near) { 40 + [int]($head * 4) } elseif ($behind -lt 0) { 1 } else { 2 + [int](9 * $trail) })
          if ($update) {
            $i = $wheel[$x]
            if ($i -ge 0) { $key += 100000 * [int](5 * $turn[$i] * $pitch) + 100000000 * ($i + 1) + 10000000000 * $inside[$x] }
            $key += 1000000000000 * [int]($shown * 12) + 100000000000000 * [int]($flash * 20)
          } else {
            $mist = [Math]::Max(0.0, [Math]::Min(1.0, $born * 1.7 - 0.7 * $x / $width)); $key += 100000 * [int]($mist * 12)
          }
          if ($key -eq $state[$x]) { continue }
          if ($clock.Elapsed.TotalSeconds - $time -gt 0.07 -and $phase -ne 'last') { $resume = $x; break }
          $state[$x] = $key; $moved[$changed++] = $x
          $top = [Math]::Min($line[$x - 1], $line[$x]); $low = [Math]::Max($line[$x - 1], $line[$x])

          if (-not $update) {
            $t = [Math]::Max(0.0, [Math]::Min(1.0, ($shown * ($width + 7) - $x) / 6)); $step = 128 * [int](8 * $t * $t * (3 - 2 * $t))
            if ($shown -lt 1 -and $near) { $light += 0.28 * [Math]::Exp(-$behind * $behind / 9) }
            $boost = if ($step) { 0.9 * $light } else { 0.0 }
            $faint = if ($step -lt 1024) { $mist } else { 1 }
            $at = $x * $height
            if (-not $made[$x]) { $made[$x] = $true; Set-MapColumn $x $width $height $value $side $held }
            for ($y = 0; $y -lt $height; $y++) {
              $v = $value[$at + $y] * $faint
              if ($boost) { $v += $boost * $v * (1.6 - $v); if ($v -gt 1) { $v = 1 } }
              $i = $step + $side[$at + $y] + [int](63 * $v)
              $gap = if ($y -lt $top) { $top - $y } elseif ($y -gt $low) { $y - $low } else { 0 }
              $far = 99
              if ($near) { $far = [Math]::Sqrt($behind * $behind + ($y - $tip) * ($y - $tip)) }
              if ($far -gt 9 -and ($gap -ge 1.1 -or $behind -le -1)) { $pixel[$at + $y] = $text[$i]; continue }
              $r = $red[$i]; $g = $green[$i]; $b = $blue[$i]
              if ($gap -lt 1.1 -and $behind -gt -1) {
                $cover = [Math]::Min(1.0, 1.1 - $gap) * [Math]::Min(1.0, $behind + 1)
                $i = $gold + [int](63 * [Math]::Min(1.0, 0.62 + 0.38 * $trail + 0.4 * $light))
                $r += ($red[$i] - $r) * $cover; $g += ($green[$i] - $g) * $cover; $b += ($blue[$i] - $b) * $cover
              }
              if ($far -le 9) {
                $cover = 0.6 * [Math]::Exp(-$far * $far / 9); $i = $gold + 44
                $r += ($red[$i] - $r) * $cover; $g += ($green[$i] - $g) * $cover; $b += ($blue[$i] - $b) * $cover
                if ($far -lt 2.2) { $cover = [Math]::Min(1.0, 2.2 - $far); $i = $gold + 63; $r += ($red[$i] - $r) * $cover; $g += ($green[$i] - $g) * $cover; $b += ($blue[$i] - $b) * $cover }
              }
              $pixel[$at + $y] = "$([int]$r);$([int]$g);$([int]$b)"
            }
            continue
          }

          $at = $x * $height; $i = $wheel[$x]
          for ($y = 0; $y -lt $height; $y++) { $pixel[$at + $y] = $text[$grey] }
          if ($i -ge 0) {
            $same = $from[$i] -eq $to[$i]; $column = $inside[$x]
            $drum = if ($broad[$i] -ge 8 -and $column -gt 0 -and $column -lt $broad[$i] - 1) { 0.09 + 0.1 * $flash } else { 0 }
            if ("$($from[$i])$($to[$i])" -match '\.') { $drum = 0 }
            $one = $two = $null
            foreach ($digit in $from[$i], $to[$i]) {
              $one = $two; $two = $null
              if ($digit -eq ' ') { continue }
              $two = $digits["$digit $column"]
              if (-not $two) { $two = $digits["$digit $column"] = Get-DigitColumn $strokes[$digit] (($column + 0.5 - $broad[$i] / 2) / $unit + $(if ($digit -eq '.') { 0 } else { 3 })) $pitch $unit }
            }
            for ($y = 0; $y -lt $face; $y++) {
              $round = $curve[$y]; $k = $grey + [int](63 * $drum * $round)
              $strip = $y - ($face - $pitch) / 2 + $turn[$i] * $pitch
              $edge = $one; $new_one = $false
              if ($strip -ge $pitch) { $strip -= $pitch; $edge = $two; $new_one = $true }
              if ($strip -lt 0 -or $strip -ge $pitch -or -not $edge) { $pixel[$at + $y] = $text[$k]; continue }
              $deep = [int][Math]::Floor($strip); $d = $edge[$deep]
              if ($deep + 1 -lt $pitch) { $d += ($edge[$deep + 1] - $d) * ($strip - $deep) }
              if ($d -ge 0.5 -and (-not $new_one -or $d -gt 14)) { $pixel[$at + $y] = $text[$k]; continue }
              $r = $red[$k]; $g = $green[$k]; $b = $blue[$k]
              if ($new_one -and $d -gt -0.5) {
                $cover = (0.22 + 0.5 * $flash) * [Math]::Exp(-($d + 0.5) / (1.6 + 3 * $flash)) * $round; $k = $gold + 38
                $r += ($red[$k] - $r) * $cover; $g += ($green[$k] - $g) * $cover; $b += ($blue[$k] - $b) * $cover
              }
              if ($d -lt 0.5) {
                $level = if ($same) { 0.45 + 0.35 * $shown * $shown * (3 - 2 * $shown) } elseif ($new_one) { 0.62 } else { 0.45 }
                $bright = 0.0
                if ($light) { $bright = ($x + ($y - $height / 2) * 0.6 - $sweep) / $spread; $bright = $beam * [Math]::Exp(-$bright * $bright) }
                if ($flash -gt $bright) { $bright = $flash }
                $cover = [Math]::Min(1.0, 0.5 - $d) * $round
                $k = $(if ($new_one) { $gold } else { $grey }) + [int](63 * ($level + (1 - $level) * $bright))
                $r += ($red[$k] - $r) * $cover; $g += ($green[$k] - $g) * $cover; $b += ($blue[$k] - $b) * $cover
              }
              $pixel[$at + $y] = "$([int]$r);$([int]$g);$([int]$b)"
            }
          }
          # The price line under the number fills with the percentage.
          $k = if ($behind -gt 0) { $gold + [int](63 * (0.6 + 0.4 * [Math]::Max([Math]::Max($light, $flash), [Math]::Exp(-$behind / 10)))) } else { $grey + 14 }
          for ($y = $height - $ribbon; $y -lt $height; $y++) {
            $r = $g = $b = 20.0
            $gap = if ($y -lt $top) { $top - $y } elseif ($y -gt $low) { $y - $low } else { 0 }
            if ($gap -lt 1.2) { $cover = [Math]::Min(1.0, 1.2 - $gap); $r += ($red[$k] - $r) * $cover; $g += ($green[$k] - $g) * $cover; $b += ($blue[$k] - $b) * $cover }
            if ($near) {
              $far = [Math]::Sqrt($behind * $behind + ($y - $tip) * ($y - $tip)); $cover = 0.5 * [Math]::Exp(-$far * $far / 6.8); $i = $gold + 44
              $r += ($red[$i] - $r) * $cover; $g += ($green[$i] - $g) * $cover; $b += ($blue[$i] - $b) * $cover
              if ($far -lt 1.9) { $cover = [Math]::Min(1.0, 1.9 - $far); $i = $gold + 63; $r += ($red[$i] - $r) * $cover; $g += ($green[$i] - $g) * $cover; $b += ($blue[$i] - $b) * $cover }
            }
            $pixel[$at + $y] = "$([int]$r);$([int]$g);$([int]$b)"
          }
        }

        # --- Sends the cells that changed. Each one holds two pixels.
        [void]$out.Append("$esc[?2026h")
        if (-not $drawn) { [void]$out.Append("`n" * $under) }
        [void]$out.Append("$esc[${under}A")
        if ($gutter) { $price = Get-Price $shown; $row_now = [Math]::Floor((7472 - $price) / 232 * $tall) }
        for ($row = 0; $row -lt $tall; $row++) {
          $next = 0; $fore = $back = ''; [void]$out.Append("`r")
          for ($i = 0; $i -lt $changed; $i++) {
            $x = $moved[$i]; $at = $x * $height + 2 * $row
            $upper = $pixel[$at]; $lower = $pixel[$at + 1]; $cell = "$upper $lower"
            if ($seen[$x * $tall + $row] -eq $cell) { continue }
            $seen[$x * $tall + $row] = $cell
            if ($x -ne $next) { [void]$out.Append("$esc[$($x + 2)G") }
            $next = $x + 1
            if ($lower -ne $back) { [void]$out.Append("$esc[48;2;${lower}m"); $back = $lower }
            if ($upper -eq $lower) { [void]$out.Append(' '); continue }
            if ($upper -ne $fore) { [void]$out.Append("$esc[38;2;${upper}m"); $fore = $upper }
            [void]$out.Append($half)
          }
          if ($back) { [void]$out.Append("$esc[0m") }
          if ($gutter) {
            $cell = '     '
            if ($row -eq $row_now) { $cell = "$esc[1;38;2;248;198;61m7,$('{0:000}' -f ($price - 7000))" }
            else { foreach ($y in 250, 300, 350, 400, 450) { if ([Math]::Floor((472 - $y) / 232 * $tall) -eq $row) { $cell = "$esc[2m7,$y" } } }
            if ($mark[$row] -ne $cell) { $mark[$row] = $cell; [void]$out.Append("$esc[$($width + 5)G$cell$esc[0m") }
          }
          [void]$out.Append("`n")
        }
        if ($footer) {
          if (-not $drawn) {
            $words = 'hedging absorbs moves   hedging adds to moves'; $room = $width - 11
            if ($width -ge 64) { $x = [int][Math]::Floor(($room - $words.Length) / 2); $words = (' ' * $x) + "$esc[0m$esc[38;2;111;179;203mhedging absorbs moves   $esc[38;2;220;121;62mhedging adds to moves$esc[0m$esc[2m" + (' ' * ($room - $x - $words.Length)) }
            else { $words = ' ' * $room }
            [void]$out.Append("`r  $esc[2m9:30${words}4:00 PM$esc[0m")
          }
          [void]$out.Append("`n")
        }
        if ($roomy -or $footer) { [void]$out.Append("`n") }
        while ($says -and $says.Length -gt $columns - 9) { $says = $says -replace ' *[^ ]*$', '' } # A line that wraps would push the picture up.
        $words = $says; if ($detail -and $says.Length + $detail.Length + 12 -le $columns) { $words += "$esc[2m   $detail$esc[22m" }
        [void]$out.Append("`r  $esc[1m$('{0,3}' -f [int][Math]::Floor($shown * 100 + 0.0001))%$esc[22m  $words$esc[K`n$esc[?2026l")
        $screen.Write($out.ToString()); $screen.Flush(); [void]$out.Clear(); $drawn = $true
        if ($phase -eq 'last') { return }
        [Threading.Thread]::Sleep([int][Math]::Max(4, 52 - 1000 * ($clock.Elapsed.TotalSeconds - $time)))
      }
    } finally { $screen.Write("$esc[0m$esc[?25h$esc[?2026l"); $screen.Flush() }
  }

  # What is installed now: a version, or nothing.
  function Get-InstalledVersion {
    if (-not (Get-Command uv -ErrorAction SilentlyContinue)) { return }
    $ErrorActionPreference = 'Continue' # Windows PowerShell takes anything uv says on the side for an error.
    & uv tool list 2>$null | Where-Object { $_ -match '^rehedge v(\S+)' } | ForEach-Object { $Matches[1] }
  }

  function Install-Rehedge {
    $releases = if ($env:REHEDGE_RELEASES) { $env:REHEDGE_RELEASES } else { 'https://github.com/puneet-chandna/rehedge/releases' }
    $full = "$($ExecutionContext.SessionState.LanguageMode)" -eq 'FullLanguage'
    # The picture needs a real console that understands colours and movement. The rest get plain lines.
    $draw = $false
    if ($full -and -not $env:NO_COLOR -and -not $env:CI -and $Host.UI.SupportsVirtualTerminal -and -not [Console]::IsOutputRedirected) {
      try { $draw = [Console]::WindowHeight -ge 8 -and [Console]::WindowWidth -ge 40 } catch { $draw = $false }
    }

    # uv puts itself and the app there, often without this window knowing yet.
    $usual = $env:Path
    if (-not (Get-Command uv -ErrorAction SilentlyContinue) -and (Test-Path "$HOME\.local\bin\uv.exe")) { $env:Path = "$env:Path;$HOME\.local\bin" }
    $version = $env:REHEDGE_VERSION
    if (-not $version) {
      try { $page = (Invoke-WebRequest -UseBasicParsing -Method Head "$releases/latest").BaseResponse } catch { throw "Could not reach $releases." }
      $address = if ($page.ResponseUri) { $page.ResponseUri } else { $page.RequestMessage.RequestUri } # The second is PowerShell 7.
      if ("$address" -notmatch '/tag/v(.+)$') { throw "No release has been published yet. See $releases." }
      $version = $Matches[1]
    }
    $old = "$(Get-InstalledVersion)"
    if ($old -eq $version) {
      if (-not $env:REHEDGE_AGAIN) { Write-Host "  Rehedge $version is already installed. To install it again, set `$env:REHEDGE_AGAIN = 1 first."; return }
      $old = ''
    }

    $work = Join-Path $env:TEMP ([guid]::NewGuid())
    New-Item -ItemType Directory $work | Out-Null
    $s = @{ draw = $draw; full = $full; version = $version; files = "$releases/download/v$version"; work = $work; sizes = @{}; all = 0; here = 0; arrived = 0; step = 0; size = 0; whole = 0; log = '' }
    try {
      if (-not $draw) {
        Write-Host "`n  Rehedge" -ForegroundColor Yellow -NoNewline; Write-Host " $version`n"
        & $install $s
        Write-Host ''
      } else {
        $esc = [char]27
        Write-Host "`n  $esc[1mRehedge$esc[0m $version   $esc[2m$(if ($old) { "Updating from $old" } else { 'Dealer gamma for same-day options' })$esc[0m`n"
        $s = [hashtable]::Synchronized($s)
        $encoding = [Console]::OutputEncoding
        $worker = [PowerShell]::Create()
        [void]$worker.AddScript("param(`$s) try { & { $install } `$s } catch { `$s.failed = `$_.Exception.Message }").AddArgument($s)
        try {
          [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
          $working = $worker.BeginInvoke()
          Show-Picture $s $working $old $version
          if ($s.failed) { throw $s.failed }
        } finally {
          # Also when someone presses Ctrl+C.
          if (-not $working.IsCompleted) { if ($s.process) { try { $s.process.Kill() } catch { } }; $worker.Stop(); [Console]::Write("`n  Stopped.`n") }
          $worker.Dispose()
          [Console]::OutputEncoding = $encoding
        }
        Write-Host "$esc[A`r$esc[K" -NoNewline # Takes the place of the last words under the picture.
      }
      $words = if ($old) { "Updated Rehedge $old to $version." } else { "Rehedge $version is installed." }
      $lines = @('Start it with: rehedge')
      $here = $env:Path; $env:Path = $usual
      if (-not (Get-Command rehedge -ErrorAction SilentlyContinue)) { $lines += "If it is not found, run 'uv tool update-shell' and open a new terminal." }
      $env:Path = $here
      if ($draw) { Write-Host "  $esc[38;5;67m$([char]0x221A) $esc[0;1m$words$esc[0m" } else { Write-Host "  $words" -ForegroundColor DarkCyan }
      foreach ($text in $lines) { Write-Host "  $(if ($draw) { '  ' })$($text -replace '^(Start it with: )(.+)', $(if ($draw) { "`$1$esc[1m`$2$esc[0m" } else { '$1$2' }))" }
      Write-Host ''
    } finally { Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue }
  }

  try { Install-Rehedge }
  catch {
    # A locked-down PowerShell can't say how it was started, and an error of its own tells whoever did.
    if ("$($ExecutionContext.SessionState.LanguageMode)" -ne 'FullLanguage') { throw }
    Write-Host "`n  Error: $($_.Exception.Message)`n" -ForegroundColor Red
    # Leaves an open PowerShell alone, but tells whatever started one just for this.
    if ([Environment]::CommandLine -match '\s[-/](c(ommand)?|f(ile)?)\s' -and [Environment]::CommandLine -notmatch '\s[-/]noe') { exit 1 }
  }
}
