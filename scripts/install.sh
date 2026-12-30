#!/bin/sh
# Installs Rehedge on Linux or macOS.
#   curl -fsSL https://rehedge.in/install.sh | sh
#   ... | sh -s -- --desktop     the desktop app instead of the `rehedge` command
# Run it again to update. REHEDGE_VERSION=1.2.3 picks a version. NO_COLOR=1 keeps the output plain.
set -eu

REPO=https://github.com/puneet-chandna/rehedge
RELEASES=${REHEDGE_RELEASES:-$REPO/releases}
drawing= # Set once the picture is on screen.

say() { printf '%s\n' "$*"; }
fail() {
  # The work runs behind the picture, so its last words wait until the picture is done.
  if [ -n "$drawing" ]; then printf '%s\n' "$*" > "$work/error"; else printf '%sError: %s\n' "$margin" "$*" >&2; fi
  exit 1
}
need() { command -v "$1" >/dev/null 2>&1 || fail "$1 is needed. Install it and run this again."; }

latest_version() {
  address=$(curl -fsSLI -o /dev/null -w '%{url_effective}' "$RELEASES/latest") || fail "Could not reach $RELEASES."
  case $address in
    */tag/v*) printf '%s' "${address##*/tag/v}" ;;
    *) fail "No release has been published yet. See $REPO." ;;
  esac
}

# --- What people see -------------------------------------------------------------------------

# Colour and movement need a real terminal that can show them. Everything else gets plain lines.
look() {
  margin='' bold='' soft='' blue='' plain='' columns=0
  [ -t 1 ] && [ -z "${NO_COLOR:-}" ] && [ -z "${CI:-}" ] && [ "${TERM:-dumb}" != dumb ] || return 0
  # Some languages are UTF-8 without saying so in their name, such as en_IN.
  case ${LC_ALL:-${LC_CTYPE:-${LANG:-}}}$(locale charmap 2>/dev/null) in *[Uu][Tt][Ff]8* | *[Uu][Tt][Ff]-8*) ;; *) return 0 ;; esac
  sleep 0.01 2>/dev/null || return 0
  [ "$(awk 'BEGIN { print exp(0) + sqrt(4) }' 2>/dev/null)" = 3 ] || return 0 # Some small systems leave the maths out.
  size=$( { stty size </dev/tty; } 2>/dev/null) || return 0
  [ "${size%% *}" -ge 18 ] && [ "${size##* }" -ge 60 ] || return 0
  columns=${size##* }
  case ${COLORTERM:-} in truecolor | 24bit) colours=16777216 ;; *) colours=256 ;; esac
  margin='  ' bold=$(printf '\033[1m') soft=$(printf '\033[2m') blue=$(printf '\033[38;5;67m') plain=$(printf '\033[0m')
}

# What the work is doing now: words, its share of the whole (from, to), and how to measure it.
#   file PATH BYTES   how much of a download has arrived
#   apt PATH          the percentage apt writes to its log
#   wait SECONDS      nothing to measure, so ease towards the end at about this pace
now() {
  if [ -z "$drawing" ]; then say "$1"; return; fi
  printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$1" "$2" "$3" "$4" "$5" "${6:-0}" > "$work/next"
  mv "$work/next" "$work/now"
}

# Draws dealer gamma by price with the app's own formula, for the example market on rehedge.in.
# The install is the trading day: hills at the open, spikes by the close. Colour follows the price line.
draw() {
  LC_ALL=C awk -v work="$work" -v columns="$columns" -v colours="$colours" '
    function abs(v) { return v < 0 ? -v : v }
    function ease(v) { v = v < 0 ? 0 : v > 1 ? 1 : v; return v * v * (3 - 2 * v) }
    # One colour from unlit grey (0) through to the tip of a bar (1), brighter where the light passes.
    function shade(hue, tip, lit, light,   i, n, part, value) {
      if (colours < 256000) {
        n = split(few[hue], value, " ")
        return "\033[38;5;" value[1 + int((n - 1) * lit * (0.4 + 0.6 * tip * (1 - light) + 0.6 * light) + 0.5)] "m"
      }
      split(many[hue], value, " ")
      for (i = 1; i <= 3; i++) {
        part[i] = value[i] + (value[i + 3] - value[i]) * tip
        part[i] = 84 + (part[i] - 84) * lit
        part[i] = int(part[i] + (255 - part[i]) * light)
      }
      return "\033[38;2;" part[1] ";" part[2] ";" part[3] "m"
    }
    function gamma(price, minutes,   i, d, spread, total) {
      spread = 0.21 * sqrt(minutes / 525960)
      for (i = 1; i <= strikes; i++) {
        d = (log(price / strike[i]) + 0.04335 * minutes / 525960) / spread
        if (d * d < 60) total += held[i] * exp(-0.5 * d * d)
      }
      return total
    }
    # uv names each large library with its size, then names it again once it has arrived.
    function read_uv(line,   word) {
      split(line, word, " ")
      if (word[2] ~ /^cpython/) return
      if (word[1] == "Downloading") { sub(/^.*\(/, "", line); weight[word[2]] = line + 0; all += line; files++ }
      else if (word[1] == "Downloaded") { here += weight[word[2]]; arrived++ }
      else step = word[1] == "Resolved" ? 1 : word[1] == "Prepared" ? 2 : 3
    }
    function time(s) { return s < 60 ? s " s left" : int(s / 60 + 0.5) " min left" }
    function megabytes(b) { return b < 10485760 ? sprintf("%.1f", b / 1048576) : int(b / 1048576) }

    function frame(   x, row, out, h, part, lit, light, tip, last, tone, words, room, top, low, grown) {
      head = shown * width
      for (x = 1; x <= width; x++) {
        tall[x] = h = gamma(7224 + 272 * (x - 0.5) / width, 385 * (1 - shown) ^ 1.6 + 7)
        if (h > top) top = h
        if (h < low) low = h
      }
      grown = 8 * (0.5 + 0.5 * ease(shown * 1.15)) # The ground rises as the close comes.
      for (x = 1; x <= width; x++)
        tall[x] *= (tall[x] > 0 ? grown * above / top : -grown * below / low) * ease(born * 1.7 - 0.7 * x / width)

      out = "\033[?2026h" (drawn ? "\033[" above + below + 3 "A" : "")
      for (row = above; row >= -below; row--) {
        out = out "\r  "; last = ""
        for (x = 1; x <= width; x++) {
          lit = ease((head - x + 5) / 9)
          light = 0.4 * exp(-((x - sweep) / 4) ^ 2) * lit
          if (row == 0) {
            if (x <= head) { tone = shade("price", exp(-(head - x) / 14), 1, light); cell = "━" }
            else { tone = shade("price", 0, 0, 0); cell = "─" }
            if (x == int(head) + 1 && shown < 1) { tone = shade("price", 1, 1, 0.25); cell = "●" }
          } else {
            h = row > 0 ? tall[x] - 8 * (row - 1) : -tall[x] - 8 * (-row - 1)
            part = int(h + 0.5); if (part > 8) part = 8
            if (part < 1) { out = out " "; continue }
            tip = (abs(row) - 1 + part / 8) / (row > 0 ? above : below) # Brighter towards the tip.
            tone = shade(row > 0 ? "holds" : "slides", tip, lit, light)
            # No terminal has blocks that hang from the top, so those are drawn inside out.
            cell = row > 0 || part == 8 ? block[part] : "\033[7m" block[8 - part] "\033[27m"
          }
          if (tone != last) { out = out tone; last = tone }
          out = out cell
        }
        out = out "\033[0m\033[K\n"
      }
      words = says; room = width - 6 - length(says)
      if (detail != "" && length(detail) + 3 <= room) words = says "\033[2m   " detail "\033[22m"
      out = out "\033[K\n\r  \033[1m" sprintf("%3d%%", int(shown * 100 + 0.0001)) "\033[22m  " words "\033[K\n\033[?2026l"
      print out; fflush(); drawn = 1
    }

    BEGIN {
      many["holds"] = "62 126 146 145 212 230"; few["holds"] = "240 66 67 74 110 153"
      many["slides"] = "168 82 38 240 148 92"; few["slides"] = "240 94 130 166 173 215"
      many["price"] = "150 124 58 250 205 80"; few["price"] = "240 136 178 221 229"
      split("▁ ▂ ▃ ▄ ▅ ▆ ▇ █", block, " ")
      strikes = split("-700 -900 -4200 -900 -1500 -1100 -1900 -8200 -1700 -5200 1900 3600 5200 2600 4600 -3900 -5400 9400 1500 2700 1100 1200 5100 600 700 500 300", held, " ")
      for (i = 1; i <= strikes; i++) strike[i] = 7220 + 10 * i
      width = columns - 4 > 72 ? 72 : columns - 4
      above = 4; below = 3; says = "Starting"; sweep = -20; pace = 0.055
      ORS = ""; print "\033[?25l"

      while (shown < 1 || !done) {
        ask = "sleep 0.04; cat \"" work "/now\" 2>/dev/null; [ -e \"" work "/done\" ] && echo done || { [ -e \"" work "/ended\" ] && echo ended; }"
        if (kind == "file") ask = ask "; wc -c < \"" path "\" 2>/dev/null | sed \"s/^/size /\""
        if (kind == "apt") ask = ask "; tail -n 5 \"" path "\" | grep \"^[dp][lm]status:\""
        if (frames % 6 == 0) {
          ask = ask "; date \"+clock %s\" 2>/dev/null"
          if (kind == "uv") { ask = ask "; grep -E \"^ *(Download|Resolved|Prepared|Installed)\" \"" path "\""; all = here = files = arrived = step = 0 }
        }
        while ((ask | getline line) > 0) {
          if (line == "done") done = 1
          else if (line == "ended") exit 1
          else if (split(line, field, "\t") == 6) {
            if (line == current) continue
            current = line; says = field[1]; from = field[2]; to = field[3]; kind = field[4]; path = field[5]; whole = field[6] + 0
            measured = size = spent = step = told = 0; first = -1; began = clock; detail = left = ""
          }
          else if (line ~ /^size /) {
            size = substr(line, 6) + 0
            if (first < 0) first = size # What an earlier try had already brought.
          }
          else if (line ~ /^clock /) clock = substr(line, 7) + 0
          else if (kind == "apt" && split(line, field, ":") > 3) {
            # Any system libraries the app needs arrive first, then everything is unpacked.
            unpacking = field[1] == "pmstatus"
            if (field[1] == "dlstatus") { needed = 0.6; told = needed * field[3] / 100 }
            else { told = needed + (1 - needed) * field[3] / 100; detail = "" }
            if (field[1] == "dlstatus" && split(field[4], field, " ") >= 5) detail = "system library " field[3] " of " field[5]
          }
          else if (kind == "uv") read_uv(line)
        }
        close(ask)
        if (++frames == 1) began = clock

        spent += pace
        if (kind == "file" && whole > 0) {
          measured = size / whole
          passed = clock - began
          if (clock != told) { told = clock; left = passed >= 3 && first >= 0 && size > first ? "   " time(int((whole - size) * passed / (size - first)) + 1) : "" }
          detail = megabytes(size) " of " megabytes(whole) " MB" (size < whole ? left : "")
        } else if (kind == "apt") {
          # apt goes quiet while it unpacks the app, for up to a minute on a slow disk.
          if (told != heard) { heard = told; quiet = 0 }
          quiet += pace
          measured = told + (unpacking ? (1 - told) * 0.8 * (1 - exp(-quiet / 25)) : 0)
        } else if (kind == "uv" && step) {
          if (step < 2) copying = spent # Once they are all here, uv copies thousands of files without a word.
          measured = step == 1 ? 0.15 + (all ? 0.45 * here / all : 0) : 0.6 + 0.38 * (1 - exp((copying - spent) / 8))
          detail = step == 1 && files ? arrived " of " files " libraries" : ""
        } else if (kind == "uv") measured = 0.15 * (1 - exp(-spent / 8))
        else if (kind == "wait") measured = 1 - exp(-spent / path)
        goal = done ? 1 : from + (to - from) * (measured > 1 ? 1 : measured)
        if (goal > shown) shown += (goal - shown) * (done ? 0.2 : 0.14)
        if (done && shown > 0.996) shown = 1
        else if (!done && shown > 0.99) shown = 0.99
        born += pace / 0.9; if (born > 1) born = 1
        sweep += width * pace / 1.7; if (sweep > width * 1.5) sweep = -12
        frame()
      }
      says = "Installed"; detail = ""
      # The close: one last pass of light over the finished day.
      for (sweep = -8; sweep < width + 14; sweep += width / 16) { frame(); system("sleep 0.03") }
    }'
}

# Runs the work behind the picture, or in the open where there is none.
run() {
  if [ "$columns" = 0 ]; then "$@"; return; fi
  drawing=1
  now "Starting" 0 0.01 wait 1
  (
    trap ': > "$work/ended"' EXIT
    trap '[ -z "$child" ] || kill "$child" 2>/dev/null; exit 1' TERM
    child=
    "$@"
    : > "$work/done"
  ) > "$work/log" 2>&1 </dev/null &
  job=$!
  draw || : # It ends early when the work fails or someone presses Ctrl+C.
  printf '\033[?25h'
  result=0; wait "$job" || result=$?
  job='' drawing=''
  [ "$result" != 0 ] || return 0
  say ""
  [ ! -s "$work/error" ] || fail "$(cat "$work/error")"
  grep -v '^[dp][lm]status:' "$work/log" | tail -n 15 >&2
  fail "The install stopped. The lines above say why."
}

# Behind the picture, keeps a slow command where Ctrl+C can reach it.
attempt() {
  if [ -z "$drawing" ]; then "$@"; return; fi
  "$@" & child=$!
  code=0; wait "$child" || code=$?
  child=
  return "$code"
}

stopped() {
  trap '' INT TERM HUP
  [ "$columns" = 0 ] || printf '\033[?25h\n'
  if [ -n "$job" ]; then
    kill "$job" 2>/dev/null || :
    [ ! -e "$work/installing" ] || say "${margin}Finishing the install first, so nothing is left half done."
    wait "$job" 2>/dev/null || :
  fi
  say "${margin}Stopped."
  exit 130
}

installed() {
  if [ "$columns" = 0 ]; then say ""; else printf '\033[A\r\033[K'; fi # Takes the place of the last words under the picture.
  say "$margin$bold$blue${margin:+✓ }$plain${bold}Rehedge $version is installed.$plain"
  for line in "$@"; do say "$margin${margin:+  }$line"; done
  [ "$columns" = 0 ] || say ""
}

# --- The install ----------------------------------------------------------------------------

# Downloads a release file and stops unless it matches the published checksum.
fetch() {
  length=0
  if [ -n "$drawing" ]; then
    # Only for the percentage, so it may fail and must not hold anyone up.
    if attempt curl -fsSLI --max-time 5 -o "$work/headers" "$files/$1" 2>/dev/null; then
      length=$(awk 'tolower($1) == "content-length:" { n = $2 + 0 } END { print n + 0 }' "$work/headers")
    fi
  fi
  if [ "$length" != 0 ]; then now "Downloading" "$2" "$3" file "$work/$1" "$length"; else now "Downloading $1" "$2" "$3" wait 20; fi
  if [ -n "$drawing" ]; then quiet=-sS; else quiet=--progress-bar; fi
  # A dropped or stalled connection carries on from where it stopped.
  # 22 means the server refused, 23 that the disk could not be written.
  tries=1
  while :; do
    outcome=0
    attempt curl -fL $quiet -C - --connect-timeout 20 --speed-limit 1000 --speed-time 20 -o "$work/$1" "$files/$1" || outcome=$?
    [ "$outcome" != 0 ] || break
    [ "$outcome" != 22 ] && [ "$outcome" != 23 ] && [ "$tries" -lt 8 ] || fail "Could not download $files/$1."
    tries=$((tries + 1))
    if [ "$length" != 0 ]; then now "Reconnecting" "$2" "$3" file "$work/$1" "$length"; else now "Reconnecting" "$2" "$3" wait 20; fi
    attempt sleep 2
    if [ "$length" != 0 ]; then now "Downloading" "$2" "$3" file "$work/$1" "$length"; fi
  done
  now "Checking the download" "$3" "$3" wait 1
  expected=$(awk -v name="$1" '$2 == name { print $1 }' "$work/SHA256SUMS")
  [ -n "$expected" ] || fail "$1 has no published checksum."
  if command -v sha256sum >/dev/null 2>&1; then actual=$(sha256sum "$work/$1"); else actual=$(shasum -a 256 "$work/$1"); fi
  [ "${actual%% *}" = "$expected" ] || fail "$1 does not match its published checksum, so it was not installed."
}

install_command() {
  if ! command -v uv >/dev/null 2>&1; then
    now "Installing uv, which gives the app its own Python" 0.01 0.12 wait 6
    curl -fsSL https://astral.sh/uv/install.sh | sh
    PATH="$HOME/.local/bin:$PATH"
  fi
  fetch "rehedge-$version-py3-none-any.whl" 0.12 0.2
  fetch constraints.txt 0.2 0.22 # The library versions this release was tested with.
  now "Setting up its own Python and libraries" 0.22 1 uv "$work/log"
  attempt uv tool install --force --python 3.12 --constraints "$work/constraints.txt" "$work/rehedge-$version-py3-none-any.whl"
}

install_debian() {
  package="rehedge-$version-linux-$1.deb"
  fetch "$package" 0.01 0.7
  now "Installing" 0.7 1 apt "$work/log"
  # From here Ctrl+C waits, because stopping apt halfway leaves a broken package.
  : > "$work/installing"
  trap '' TERM
  # Lets apt upgrade keep the app current. Releases without a key have no update source.
  if curl -fsSL -o "$work/key.asc" "$files/rehedge.asc" 2>/dev/null; then
    $root install -D -m 644 "$work/key.asc" /etc/apt/keyrings/rehedge.asc
    printf 'Types: deb\nURIs: %s/latest/download/\nSuites: /\nArchitectures: %s\nSigned-By: /etc/apt/keyrings/rehedge.asc\n' "$RELEASES" "$1" > "$work/source"
    $root install -m 644 "$work/source" /etc/apt/sources.list.d/rehedge.sources
  fi
  chmod 755 "$work"
  if [ -n "$drawing" ]; then progress='-o APT::Status-Fd=1'; else progress=; fi
  $root apt-get install -y $progress -o DPkg::Lock::Timeout=120 "$work/$package"
}

install_appimage() {
  fetch "rehedge-$version-linux-$1.AppImage" 0.01 0.95
  now "Installing" 0.95 1 wait 2
  bin="$HOME/.local/bin"
  data="${XDG_DATA_HOME:-$HOME/.local/share}"
  mkdir -p "$bin" "$data/applications" "$data/icons"
  install -m 755 "$work/rehedge-$version-linux-$1.AppImage" "$bin/rehedge.AppImage"
  icon=
  for size in 512x512 1024x1024; do # Up to 0.9.2 there was only the large one.
    picture=usr/share/icons/hicolor/$size/apps/rehedge.png
    if (cd "$work" && APPIMAGELAUNCHER_DISABLE=1 "$bin/rehedge.AppImage" --appimage-extract "$picture" >/dev/null 2>&1) &&
      install -m 644 "$work/squashfs-root/$picture" "$data/icons/rehedge.png" 2>/dev/null; then icon="Icon=$data/icons/rehedge.png"; break; fi
  done
  cat > "$data/applications/rehedge.desktop" <<END
[Desktop Entry]
Type=Application
Name=Rehedge
Comment=Dealer gamma for same-day options
Exec="$bin/rehedge.AppImage"
StartupWMClass=rehedge
Categories=Office;Finance;
$icon
END
}

install_mac() {
  fetch "rehedge-$version-mac-$1.zip" 0.01 0.92
  now "Installing" 0.92 1 wait 3
  ditto -x -k "$work/rehedge-$version-mac-$1.zip" "$work/app"
  if [ -w /Applications ]; then target=/Applications; else target="$HOME/Applications"; mkdir -p "$target"; fi
  rm -rf "$target/Rehedge.app"
  mv "$work/app/Rehedge.app" "$target/"
}

# Asks for the password before the picture starts, so nothing interrupts it and nobody has to wait for it.
ask_password() {
  if [ "$(id -u)" = 0 ]; then root=; return; fi
  need sudo; root=sudo
  [ "$columns" != 0 ] || return 0
  sudo -n true 2>/dev/null && return
  say "${margin}Installing an app needs your password."
  sudo -v -p "${margin}Password: " || fail "Nothing was installed."
  say ""
  # Some systems ask every single time. Those get plain lines, where sudo can ask again.
  sudo -n true 2>/dev/null || columns=0
}

install_desktop() {
  system=$(uname -s) machine=$(uname -m)
  case $system-$machine in
    Linux-x86_64) kind=appimage arch=x86_64 debian=amd64 ;;
    Linux-aarch64) kind=appimage arch=arm64 debian=arm64 ;;
    Darwin-arm64) kind=mac arch=arm64 ;;
    Darwin-x86_64) kind=mac arch=x64 ;;
    *) fail "There is no desktop app for $system on $machine. Run this without --desktop to use it in a browser." ;;
  esac
  if [ "$system" = Linux ] && command -v apt-get >/dev/null 2>&1; then kind=debian arch=$debian; ask_password; fi
  run "install_$kind" "$arch"
  if [ "$kind" = debian ] && [ -e /etc/apt/sources.list.d/rehedge.sources ]; then installed "Open it from your apps, or type: ${bold}rehedge$plain" "${soft}It updates with the rest of your system, through apt.$plain"
  else installed "Open it from your apps." "${soft}Run this again to update it.$plain"; fi
}

# Everything runs from here, so a download that is cut short does nothing.
main() {
  look
  need curl
  need awk
  mode=command
  for option in "$@"; do
    case $option in
      --desktop) mode=desktop ;;
      *) fail "Unknown option $option. The only option is --desktop." ;;
    esac
  done
  version=${REHEDGE_VERSION:-$(latest_version)}
  files="$RELEASES/download/v$version"
  work=$(mktemp -d) job=''
  trap 'rm -rf "$work"' EXIT
  trap stopped INT TERM HUP
  curl -fsSL -o "$work/SHA256SUMS" "$files/SHA256SUMS" || fail "Version $version has no installable files at $RELEASES."
  [ "$columns" = 0 ] || say "
$margin${bold}Rehedge$plain $version   ${soft}Dealer gamma for same-day options$plain
"
  if [ "$mode" = desktop ]; then install_desktop; return; fi
  run install_command
  if command -v rehedge >/dev/null 2>&1; then installed "Start it with: ${bold}rehedge$plain"
  else installed "Start it with: ${bold}rehedge$plain" "If it is not found, run 'uv tool update-shell' and open a new terminal."; fi
}

main "$@"
