#!/bin/sh
# Installs Rehedge on Linux or macOS.
#   curl -fsSL https://rehedge.in/install.sh | sh
#   ... | sh -s -- --desktop     the desktop app instead of the `rehedge` command
#   ... | sh -s -- --again       even if this version is installed already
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
  address=$(curl -fsSLI --retry 3 -o /dev/null -w '%{url_effective}' "$RELEASES/latest") || fail "Could not reach $RELEASES."
  case $address in
    */tag/v*) printf '%s' "${address##*/tag/v}" ;;
    *) fail "No release has been published yet. See $REPO." ;;
  esac
}

# --- What people see -------------------------------------------------------------------------

# Decides from the terminal, not from the language, whether it gets the picture and how it is drawn.
look() {
  margin='' bold='' soft='' blue='' plain='' columns=0
  [ -t 1 ] && [ -z "${NO_COLOR:-}" ] && [ -z "${CI:-}" ] || return 0
  case ${TERM:-dumb} in dumb | unknown | linux | vt[0-9]* | cons*) return 0 ;; esac
  sleep 0.01 2>/dev/null || return 0
  [ "$(awk 'BEGIN { print exp(0) + sqrt(4) }' 2>/dev/null)" = 3 ] || return 0 # Some small systems leave the maths out.
  { size=$(stty size <&3 2>/dev/null) || size=; } 3>&1
  case $size in '' | 0* | *' 0') size='24 80' ;; esac # A new container or a serial line may not know yet.
  [ "${size% *}" -ge 8 ] && [ "${size#* }" -ge 40 ] || return 0
  rows=${size% *} columns=${size#* }

  # Two pixels in each cell need the character for half a block, which is one only in UTF-8. Many
  # systems that show UTF-8 never say so, so only a clear no counts, and then a cell is one pixel.
  dots=2 colours=256 multiplexer=
  case ${LC_ALL:-${LC_CTYPE:-${LANG:-}}} in *.[Uu][Tt][Ff]*8*) ;; *.* | *8859* | *@euro) dots=1 ;; esac
  case ${COLORTERM:-} in *truecolor* | *24bit*) colours=16777216 ;; esac
  # These have every colour, but COLORTERM does not travel over ssh.
  case ${TERM_PROGRAM:-}/${LC_TERMINAL:-}/$TERM in
    *ghostty* | *kitty* | *alacritty* | *foot* | *-direct | *iTerm* | WezTerm* | WarpTerminal* | vscode*) colours=16777216 ;;
    Apple_Terminal*) # Since the one in macOS 26.
      case ${TERM_PROGRAM_VERSION:-0} in 4[6-9][0-9]* | [5-9][0-9][0-9]*) colours=16777216 ;; *) colours=256 ;; esac ;;
  esac
  [ -z "${WT_SESSION:-}" ] || colours=16777216
  # tmux and screen stand in between and know better. screen turns the other colours into nonsense.
  if [ -n "${TMUX:-}" ]; then
    multiplexer=$(tmux display-message -p '#{client_utf8} #{client_termfeatures}' 2>/dev/null) || multiplexer=
    case $multiplexer in 0*) dots=1 ;; 1*) dots=2 ;; esac
    case $multiplexer in *RGB*) colours=16777216 ;; *' '?*) colours=256 ;; esac
  elif [ -n "${STY:-}" ]; then
    colours=256
    case $(locale charmap 2>/dev/null) in [Uu][Tt][Ff]*8) ;; *) dots=1 ;; esac
  fi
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

# Draws one of two pictures until the work is done.
#   A first install paints a day of dealer gamma: time across, price up, blue where hedging absorbs
#   moves and orange where it adds to them. It is the example market and the formula on rehedge.in.
#   An update rolls the old version number over to the new one, like an odometer.
# Each character cell holds two pixels, and only the cells that changed are sent to the terminal.
draw() {
  LC_ALL=C awk -v work="$work" -v rows="$rows" -v columns="$columns" -v colours="$colours" -v dots="$dots" \
    -v old="$old" -v new="$version" -v title="$title" '
    function least(a, b) { return a < b ? a : b }
    function most(a, b) { return a > b ? a : b }
    function part(v) { return v < 0 ? 0 : v > 1 ? 1 : v }
    function ease(v) { v = part(v); return v * v * (3 - 2 * v) }
    function bell(d, wide) { d /= wide; return d * d < 30 ? exp(-d * d) : 0 } # Some awks complain when exp gets too small.

    # A colour is a place on a ramp, from the near-black behind the picture (0) to its brightest (1).
    function ramp(full, few,   stop, count, i, at, low) {
      ramps += 64
      if (colours == 256) {
        last[ramps] = split(few, stop, " ") - 1
        for (i in stop) code[ramps + i - 1] = stop[i]
        return ramps
      }
      count = split(full, stop, " ") / 3
      for (i = 0; i < 64; i++) {
        at = i / 63 * (count - 1); low = at < count - 1 ? int(at) : count - 2; at -= low; low *= 3
        reds[ramps + i] = stop[low + 1] + (stop[low + 4] - stop[low + 1]) * at
        greens[ramps + i] = stop[low + 2] + (stop[low + 5] - stop[low + 2]) * at
        blues[ramps + i] = stop[low + 3] + (stop[low + 6] - stop[low + 3]) * at
      }
      return ramps
    }
    # Puts a colour over the pixel being made. With 256 colours there is no mixing, so it covers
    # the pixel or it does not, and neighbouring pixels take turns where a colour falls between two.
    function over(name, level, cover, edge) {
      if (cover <= 0) return
      level = level < 0 ? 0 : level > 1 ? 1 : level
      if (colours == 256) {
        if (cover > edge) ink = code[name + int(level * last[name] + (edge == 0.5 ? 0.5 : grain))]
        return
      }
      name += int(level * 63 + 0.5)
      if (cover >= 1) { red = reds[name]; green = greens[name]; blue = blues[name]; return }
      red += (reds[name] - red) * cover; green += (greens[name] - green) * cover; blue += (blues[name] - blue) * cover
    }
    function put(at) { pixel[at] = colours == 256 ? ink : int(red) ";" int(green) ";" int(blue) }

    # The price through the example day: it falls fast where hedging pushes, then sticks near 7,400.
    function price(t,   i, count, at) {
      count = split("7356 7368 7349 7318 7291 7302 7338 7327 7362 7398 7421 7409 7394 7404 7399 7401", stop, " ")
      at = part(t) * (count - 1); i = int(at); if (i > count - 2) i = count - 2
      return stop[i + 1] + (stop[i + 2] - stop[i + 1]) * ease(at - i) + (1 - t) * (4 * sin(61 * t) + 3 * sin(97 * t + 1) + 3 * sin(173 * t))
    }
    function gamma(at, minutes,   i, d, spread, total) {
      spread = 0.21 * sqrt(minutes / 525960)
      for (i = 1; i <= strikes; i++) {
        d = (log(at / strike[i]) + 0.04335 * minutes / 525960) / spread
        if (d * d < 60) total += held[i] * exp(-0.5 * d * d)
      }
      return total
    }

    function make_map(   x, y, t, v, peak) {
      for (x = 1; x <= width; x++) {
        t = (x - 0.5) / width; peak = 0
        for (y = 1; y <= height; y++) {
          raw[y] = gamma(7472 - 232 * (y - 0.5) / height, 384 * (1 - t) ^ 2.3 + 5)
          peak = most(peak, raw[y] < 0 ? -raw[y] : raw[y])
        }
        for (y = 1; y <= height; y++) {
          v = raw[y] / peak
          side[x * 64 + y] = v < 0 ? adds : absorbs
          value[x * 64 + y] = (v < 0 ? -v : v) ^ 1.25 * (0.52 + 0.48 * t) # Soft hills at the open, bright spikes by the close.
        }
      }
      for (x = 0; x <= width; x++) line[x] = (7472 - price(x / width)) / 232 * height + 0.5
    }
    # The height of the price line at its leading edge.
    function tip(   x) { x = int(head); return line[x] + (line[x + 1] - line[x]) * (head - x) }
    function paint_map(x,   y, at, behind, lit, mist, trail, light, top, low, far, now, v) {
      behind = head - x
      lit = ease((shown * (width + 7) - x) / 6)
      mist = ease(born * 1.7 - 0.7 * x / width)
      trail = behind > 0 ? exp(-behind / 14) : 1
      light = beam * bell(x - sweep, spread) + (shown < 1 ? 0.28 * bell(behind, 3) : 0)
      top = least(line[x - 1], line[x]); low = most(line[x - 1], line[x])
      now = tip()
      for (y = 1; y <= height; y++) {
        at = x * 64 + y; v = value[at]
        grain = bayer[x % 4 * 4 + y % 4]; red = green = blue = 20
        if (lit < 1) over(side[at] + unlit, v * mist, 1, 0)
        over(side[at], v + 0.6 * light * v * (1.6 - v), lit, grain)
        if (light > 0.02 && colours > 256) over(white, 1, 0.45 * light * lit * v, 1)
        if (behind > -1 && y > top - 1.1 && y < low + 1.1)
          over(gold, 0.62 + 0.38 * trail + light * 0.4, (1.1 - (y < top ? top - y : y > low ? y - low : 0)) * part(behind + 1), 0.5)
        if (behind > -9 && behind < 9) {
          far = sqrt(behind * behind + (y - now) ^ 2 * 4 / dots / dots)
          if (colours > 256) over(gold, 0.7, 0.6 * bell(far, 3), 1)
          over(gold, 1, 2.2 - far, 0.5)
        }
        put(at)
      }
    }

    # Digits are strokes on a grid 6 wide and 10 tall, kept as the distance from each pixel to the stroke.
    function carve(c, wide,   n, pen, i, k, x, y, px, py, dx, dy, d, near, count, ax, ay, bx, by, t) {
      n = split(stroke[c], pen, " ")
      for (i = 1; i + 3 <= n; i += 2) {
        if (pen[i + 2] == "/") { i++; continue }
        count++; ax[count] = pen[i]; ay[count] = pen[i + 1]; bx[count] = pen[i + 2]; by[count] = pen[i + 3]
      }
      for (x = 1; x <= wide; x++) for (y = 0; y < pitch; y++) {
        px = (x - 0.5 - wide / 2) / unit + (c == "." ? 0 : 3); py = (y + 0.5 - pitch / 2) * 2 / dots / unit + 5
        near = 99
        for (k = 1; k <= count; k++) {
          dx = bx[k] - ax[k]; dy = by[k] - ay[k]
          t = dx || dy ? part(((px - ax[k]) * dx + (py - ay[k]) * dy) / (dx * dx + dy * dy)) : 0
          d = (px - ax[k] - t * dx) ^ 2 + (py - ay[k] - t * dy) ^ 2
          if (d < near) near = d
        }
        edge[c, x * 64 + y] = sqrt(near) * unit - most(0.95 * unit, 0.6)
      }
    }
    function make_number(   i, k, n, m, was, is, size, units) {
      n = old == "?" ? 0 : split(old, was, "."); m = split(new, is, ".")
      wheels = units = 0
      for (i = 1; i <= most(n, m); i++) {
        if (i > 1) { wheels++; from[wheels] = i <= n ? "." : " "; to[wheels] = i <= m ? "." : " " }
        size = most(length(was[i]), length(is[i]))
        for (k = 1; k <= size; k++) {
          wheels++
          from[wheels] = substr(sprintf("%" size "s", was[i]), k, 1); to[wheels] = substr(sprintf("%" size "s", is[i]), k, 1)
        }
      }
      growing = 0
      for (i = 1; i <= wheels; i++) if (old != "?" && (from[i] == " " || to[i] == " ")) growing = 1
      for (i = 1; i <= wheels; i++) units += from[i] to[i] ~ /\./ ? 3.6 : 9.4
      ribbon = height >= 12 * dots ? 2 * dots : height > 3 * dots ? dots : 1
      face = height - ribbon - (height >= 6 * dots ? dots / 2 : 0)
      unit = least(width * 0.94 / units, face * 2 / dots / (height >= 12 * dots ? 14.8 : 12.6))
      pitch = int(least(15.5 * unit * dots / 2, face) + 0.5)
      split("", edge)
      for (i = 1; i <= face; i++) curve[i] = sqrt(1 - 0.85 * ((i - (face + 1) / 2) / (face / 2)) ^ 2) # A wheel turns away at its edges.
      for (i = 1; i <= wheels; i++) {
        broad[i] = int((from[i] to[i] ~ /\./ ? 3.6 : 9.4) * unit + 0.5)
        if (!((from[i], 64) in edge)) carve(from[i], broad[i])
        if (!((to[i], 64) in edge)) carve(to[i], broad[i])
      }
      for (i = 0; i <= width; i++) line[i] = height - ribbon + 0.5 + (0.5 + (7356 - price(i / width)) / 130) * ribbon
    }
    # How far a wheel has turned from the old digit (0) to the new one (1). The right-hand wheels lead.
    function turned(i,   t) {
      if (from[i] == to[i]) return 0
      if (landed < 0) return 0.84 * ease(shown * 1.15 - 0.15 * (wheels - i) / wheels)
      return 1 - 0.16 * exp(-7 * landed) * cos(15 * landed)
    }
    # Where each wheel stands. One that was not there before makes room for itself as it arrives.
    function place(   i, x, k, total, wide) {
      for (i = 1; i <= wheels; i++) turn[i] = turned(i)
      if (drawn && !growing) return
      for (i = 1; i <= wheels; i++) {
        wide[i] = int(broad[i] * (!growing ? 1 : from[i] == " " ? least(1, turn[i]) : to[i] == " " ? most(0, 1 - turn[i]) : 1) + 0.5)
        total += wide[i]
      }
      split("", wheel)
      x = int((width - total) / 2)
      for (i = 1; i <= wheels; i++) for (k = 1; k <= wide[i]; k++) { x++; wheel[x] = i; inside[x] = k + int((broad[i] - wide[i]) / 2) }
    }
    function paint_number(x,   y, i, at, cell, c, d, deep, light, round, behind, lit, top, low, level, far, now, same, dot) {
      i = wheel[x]; same = from[i] == to[i]; dot = from[i] to[i] ~ /\./
      behind = head - x; now = tip(); lit = 0.45 + 0.35 * ease(shown)
      top = least(line[x - 1], line[x]); low = most(line[x - 1], line[x])
      for (y = 1; y <= height; y++) {
        red = green = blue = 20; ink = code[grey]
        light = beam ? beam * bell(x + (y - height / 2) * 1.2 / dots - sweep, spread) : 0
        if (y <= face && i) {
          round = curve[y]
          at = y - 1 - (face - pitch) / 2 + turn[i] * pitch
          cell = at < 0 ? -1 : int(at / pitch); at -= cell * pitch
          c = cell == 0 ? from[i] : cell == 1 ? to[i] : " "
          if (!dot && inside[x] > 1 && inside[x] < broad[i]) over(grey, (0.09 + 0.1 * flash) * round, 1, 0.5)
          if (c != " ") {
            deep = int(at); at -= deep
            d = edge[c, inside[x] * 64 + deep]
            d += (edge[c, inside[x] * 64 + least(deep + 1, pitch - 1)] - d) * at
            level = same ? lit : cell == 0 ? 0.45 : 0.62
            c = same || cell == 0 ? grey : gold
            if (colours > 256 && c == gold && d > -0.5) over(gold, 0.6, (0.22 + 0.5 * flash) * exp(-(d + 0.5) / (1.6 + 3 * flash)) * round, 1)
            level += (1 - level) * most(light, flash)
            if (colours > 256) over(c, level, least(1, 0.5 - d) * round)
            else if (d < 0.5) over(c, level * (round > 0.8 ? 1 : round) * part(1.1 - d), 1, 0.5)
          }
        } else if (y > height - ribbon) {
          over(behind > 0 ? gold : grey, behind > 0 ? 0.6 + 0.4 * most(most(light, flash), exp(-behind / 10)) : 0.22, 1.2 - (y < top ? top - y : y > low ? y - low : 0), 0.5)
          if (behind > -7 && behind < 7) {
            far = sqrt(behind * behind + (y - now) ^ 2 * 4 / dots / dots)
            if (colours > 256) over(gold, 0.7, 0.5 * bell(far, 2.6), 1)
            over(gold, 1, 1.9 - far, 0.5)
          }
        }
        put(x * 64 + y)
      }
    }

    # Fits the picture to the window. It is worked out again whenever the window changes size.
    function lay_out() {
      roomy = rows >= 20; footer = old == "" && rows >= 12
      tall = most(2, least(24, rows - 4 - footer - 4 * roomy)); height = tall * dots
      gutter = old == "" && roomy && columns >= 72 ? 7 : 0
      width = most(8, least(120, columns - 4 - gutter))
      drawn = 0; split("", seen); split("", mark); split("", state)
      if (old == "") make_map(); else make_number()
    }
    function middle(words, size, wide) { return sprintf("%" int(most(0, wide - size) / 2) "s%s", "", words) }
    function frame(   x, y, i, row, out, cell, top, low, fore, back, at, now, key, words, room, changed) {
      head = 1 + shown * (width - 2.5)
      if (old != "") place()
      # Only the columns where something moved are worked out again.
      for (x = 1; x <= width; x++) {
        at = head - x
        key = int(24 * beam * bell(x - sweep, spread * 1.6)) " " (at < 9 && at > -9 ? int(head * 4) : at < 0 ? 0 : at < 50 ? 1 + int(9 * exp(-at / 14)) : 1)
        if (old == "") key = key " " (born < 1 ? int(12 * ease(born * 1.7 - 0.7 * x / width)) : 12)
        else { i = wheel[x]; key = key " " i " " inside[x] " " int(turn[i] * pitch * 5) " " int(shown * 12) " " int(flash * 20) }
        if (key == state[x]) continue
        state[x] = key; changed++; moved[changed] = x
        if (old == "") paint_map(x); else paint_number(x)
      }
      # Kept in one piece where the terminal can, and with a way back if it is interrupted.
      print "\033[?2026h"
      if (!drawn) for (row = 1; row <= tall + footer + (roomy || footer) + 1; row++) print "\n"
      print "\0337\033[" tall + footer + (roomy || footer) + 1 "A"
      if (gutter) now = int((7472 - price(shown)) / 232 * tall) + 1
      for (row = 1; row <= tall; row++) {
        out = "\r"; at = 0; fore = back = ""
        for (i = 1; i <= changed; i++) {
          x = moved[i]
          top = pixel[x * 64 + row * dots - dots + 1]; low = pixel[x * 64 + row * dots]
          cell = top " " low
          if (seen[x * 64 + row] == cell) continue
          seen[x * 64 + row] = cell
          if (at != x) out = out "\033[" x + 2 "G"
          at = x + 1
          if (low != back) { out = out paper low "m"; back = low }
          if (top == low) { out = out " "; continue }
          if (top != fore) { out = out pen top "m"; fore = top }
          out = out "▀"
        }
        if (back != "") out = out "\033[0m"
        if (gutter) {
          cell = row == now ? "\033[1m" pen (colours == 256 ? 221 : "248;198;61") "m" sprintf("7,%03d", price(shown) - 7000) : "     "
          for (y = 7250; y < 7472 && row != now; y += 50) if (row == int((7472 - y) / 232 * tall) + 1) cell = "\033[2m7," y - 7000
          if (mark[row] != cell) { mark[row] = cell; out = out "\033[" width + 5 "G" cell "\033[0m" }
        }
        print out "\n"
      }
      if (footer) {
        if (!drawn) {
          words = "hedging absorbs moves   hedging adds to moves"
          room = width - 12
          out = width >= 64 ? middle("\033[0m" pen (colours == 256 ? 74 : "111;179;203") "mhedging absorbs moves   " pen (colours == 256 ? 173 : "220;121;62") "mhedging adds to moves\033[0m\033[2m", length(words), room) : ""
          x = width >= 64 ? length(words) + int((room - length(words)) / 2) : 0
          print "\r  \033[2m9:30" out sprintf("%" width - 11 - x "s", "") "4:00 PM\033[0m"
        }
        print "\n"
      }
      if (roomy || footer) print "\n"
      while (says != "" && length(says) > columns - 9) sub(/ *[^ ]*$/, "", says) # A line that wraps would push the picture up.
      words = says; room = columns - 10 - length(says)
      if (detail != "" && length(detail) + 3 <= room) words = says "\033[2m   " detail "\033[22m"
      print "\r  \033[1m" sprintf("%3d%%", int(shown * 100 + 0.0001)) "\033[22m  " words "\033[K\n\033[?2026l"
      fflush(); drawn = 1
    }

    # uv names each large library with its size, then names it again once it has arrived.
    function read_uv(line,   word) {
      if (line !~ /^ *(Download|Resolved|Prepared|Installed)/) return
      split(line, word, " ")
      if (word[2] ~ /^cpython/) return
      if (word[1] == "Downloading") { sub(/^.*\(/, "", line); weight[word[2]] = line + 0; all += line; files++ }
      else if (word[1] == "Downloaded") { here += weight[word[2]]; arrived++ }
      else step = word[1] == "Resolved" ? 1 : word[1] == "Prepared" ? 2 : 3
    }
    # Any system libraries the app needs arrive first, then everything is unpacked.
    function read_apt(line,   field) {
      if (line !~ /^[dp][lm]status:/ || split(line, field, ":") < 4) return
      unpacking = field[1] == "pmstatus"
      if (unpacking) { told = needed + (1 - needed) * field[3] / 100; detail = ""; return }
      needed = 0.6; told = needed * field[3] / 100
      if (split(field[4], field, " ") >= 5) detail = "system library " field[3] " of " field[5]
    }
    # One process keeps the time for the whole picture, because starting one for every frame can be slow on a Mac.
    # It waits in short steps, because a Mac can turn a wait of 50 ms into 100.
    function wait() { if ((ticks | getline tick) <= 0) system("sleep 1") }
    function time(s) { return s < 60 ? s " s left" : int(s / 60 + 0.5) " min left" }
    function megabytes(b) { return b < 10485760 ? sprintf("%.1f", b / 1048576) : int(b / 1048576) }

    BEGIN {
      ORS = ""; print "\033[?25l"
      pen = "\033[38;" (colours == 256 ? 5 : 2) ";"; paper = "\033[48;" (colours == 256 ? 5 : 2) ";"
      absorbs = ramp("20 20 20 26 48 58 52 104 124 88 156 180 118 188 210 160 220 236 226 246 252", "233 235 24 31 74 117 159 195")
      adds = ramp("20 20 20 62 35 23 134 68 34 204 106 50 234 136 80 244 172 122 255 226 202", "233 235 94 130 173 209 216 223")
      ramp("20 20 20 30 37 41 43 56 63 60 77 86", "233 234 235 236 237 238 239 240")
      unlit = ramp("20 20 20 40 33 29 61 48 40 84 66 55", "233 234 235 236 237 238 239 240") - adds # The same two before the light reaches them.
      gold = ramp("20 20 20 78 63 27 164 131 41 248 198 61 255 222 128 255 244 208", "233 58 94 136 178 221 222 229 230")
      grey = ramp("20 20 20 64 64 65 112 112 113 160 159 157 208 206 201 255 255 252", "233 235 236 238 240 242 244 246 248 250 252 254 255 231")
      white = ramp("255 255 255 255 255 255", "231 231")
      split("0 8 2 10 12 4 14 6 3 11 1 9 15 7 13 5", held, " ")
      for (i = 0; i < 16; i++) bayer[i] = 0.25 + (held[i + 1] + 0.5) / 32
      strikes = split("-700 -900 -4200 -900 -1500 -1100 -1900 -8200 -1700 -5200 1900 3600 5200 2600 4600 -3900 -5400 9400 1500 2700 1100 1200 5100 600 700 500 300", held, " ")
      for (i = 1; i <= strikes; i++) strike[i] = 7220 + 10 * i
      stroke["0"] = "2.4 0 3.6 0 4.9 .5 5.8 1.7 6 3.2 6 6.8 5.8 8.3 4.9 9.5 3.6 10 2.4 10 1.1 9.5 .2 8.3 0 6.8 0 3.2 .2 1.7 1.1 .5 2.4 0"
      stroke["1"] = "1 2 3.8 0 3.8 10"
      stroke["2"] = ".1 2.6 .4 1.3 1.3 .3 2.4 0 3.6 0 4.8 .4 5.6 1.4 5.8 2.7 5.2 4.2 .2 10 6 10"
      stroke["3"] = ".2 1.6 1.1 .4 2.4 0 3.6 0 4.8 .4 5.6 1.5 5.6 3.1 4.7 4.3 2.7 4.6 4.8 5 5.8 6.2 6 7.6 5.6 8.8 4.7 9.7 3.6 10 2.4 10 1.1 9.6 .1 8.3"
      stroke["4"] = "4.5 10 4.5 0 0 7 6.2 7"
      stroke["5"] = "5.5 0 .9 0 .5 4.5 1.6 3.9 2.8 3.7 4 3.9 5.2 4.6 5.9 5.9 5.9 7.7 5.2 9.1 3.8 10 2.3 10 1 9.6 0 8.5"
      stroke["6"] = "5.4 1.3 4.7 .4 3.6 0 2.4 0 1.1 .7 .3 2.2 0 4.4 0 7 .3 8.5 1.2 9.6 2.4 10 3.6 10 4.8 9.6 5.7 8.5 6 6.9 5.7 5.4 4.8 4.3 3.6 3.9 2.4 3.9 1.1 4.4 .1 5.8"
      stroke["7"] = "0 0 6 0 2.4 10"
      stroke["8"] = "2.4 0 3.6 0 4.8 .4 5.5 1.4 5.5 3 4.7 4.2 3 4.6 1.3 4.2 .5 3 .5 1.4 1.2 .4 2.4 0 / 3 4.6 4.8 5.1 5.8 6.1 6 7.5 5.7 8.7 4.8 9.7 3.6 10 2.4 10 1.2 9.7 .3 8.7 0 7.5 .2 6.1 1.2 5.1 3 4.6"
      stroke["9"] = ".6 8.7 1.3 9.6 2.4 10 3.6 10 4.9 9.3 5.7 7.8 6 5.6 6 3 5.7 1.5 4.8 .4 3.6 0 2.4 0 1.2 .4 .3 1.5 0 3.1 .3 4.6 1.2 5.7 2.4 6.1 3.6 6.1 4.9 5.6 5.9 4.2"
      stroke["."] = "0 9.8 0 9.8"

      says = "Starting"; sweep = -20; spread = 6; beam = 0.45; pace = 0.055; landed = -1
      # Both end when nobody reads them any more.
      ticks = "perl -MTime::HiRes=time -e \"\\$| = 1; while (1) { \\$next = time + 0.05; print 1, chr 10 or exit; select undef, undef, undef, 0.005 while time < \\$next }\" 2>/dev/null || while sleep 0.05 && echo; do :; done 2>/dev/null"
      lay_out()
      while (shown < 1 || !done) {
        if ((getline word < (work "/now")) > 0 && word != current && split(word, field, "\t") == 6) {
          current = word; says = field[1]; from_share = field[2]; to_share = field[3]; kind = field[4]; path = field[5]; whole = field[6] + 0
          measured = size = spent = step = told = 0; first = -1; began = clock; detail = left = ""
        }
        close(work "/now")
        if ((getline word < (work "/done")) >= 0) done = 1
        else if ((getline word < (work "/ended")) >= 0) exit 1
        close(work "/done"); close(work "/ended")

        if (frames++ % 6 == 0) {
          ask = "echo window $(stty size <&3 2>/dev/null); date \"+clock %s\" 2>/dev/null"
          if (kind == "file") ask = ask "; [ ! -e \"" path "\" ] || echo size $(wc -c < \"" path "\")"
          while ((ask | getline word) > 0) {
            split(word, field, " ")
            if (field[1] == "clock") clock = field[2] + 0
            else if (field[1] == "size") {
              size = field[2] + 0
              if (first < 0) first = size # What an earlier try had already brought.
            } else if (field[2] > 0 && field[3] > 0 && (field[2] != rows || field[3] != columns)) {
              rows = field[2]; columns = field[3]
              lay_out(); print "\033[H\033[J"; if (roomy) print "\n  " title "\n\n"
            }
          }
          close(ask)
          if (!began) began = clock
          if (kind == "uv" || kind == "apt") {
            all = here = files = arrived = step = 0
            while ((getline word < path) > 0) if (kind == "uv") read_uv(word); else read_apt(word)
            close(path)
          }
        }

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
        goal = done ? 1 : from_share + (to_share - from_share) * least(1, measured)
        if (goal > shown) shown += least(0.02, (goal - shown) * (done ? 0.2 : 0.14)) # Never so fast that nobody sees it.
        if (done && shown > 0.996) shown = 1
        else if (!done && shown > 0.99) shown = 0.99
        born = least(1, born + pace / 0.9)
        sweep += width * pace / 1.9; if (sweep > width * 1.6) sweep = -14
        frame(); wait()
      }
      says = old == "" ? "Installed" : "Updated"; detail = ""
      # The end: one last pass of light over the finished day, or the last wheel dropping into place.
      if (old == "") {
        beam = 0.75; spread = width / 9
        for (sweep = -width / 5; sweep < width * 1.3; sweep += width / 17) { frame(); wait() }
      } else {
        beam = 0
        for (landed = 0; landed < 1.7; landed += pace) {
          flash = landed < 0.11 ? landed / 0.11 : exp(-(landed - 0.11) * 3.2)
          frame(); wait()
        }
        flash = 0
      }
      beam = 0; frame()
    }' 3>&1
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
  [ "$columns" = 0 ] || printf '\0338\033[0m\033[?25h\033[?2026l\n' # Back to the line under the picture.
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
  tick='' done="Rehedge $version is installed."
  [ "$columns" = 0 ] || [ "$dots" = 1 ] || tick='✓ '
  case $old in '') ;; '?') done="Updated Rehedge to $version." ;; *) done="Updated Rehedge $old to $version." ;; esac
  say "$margin$bold$blue$tick$plain$bold$done$plain"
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
  # A dropped or stalled connection carries on from where it stopped, and a server in trouble is asked again.
  # Only a file that is not there and a disk that cannot be written (23) end it at once.
  tries=1
  while :; do
    outcome=0
    attempt curl -fL $quiet -C - --connect-timeout 20 --speed-limit 1000 --speed-time 20 -o "$work/$1" -w '%{http_code}' "$files/$1" >"$work/code" || outcome=$?
    [ "$outcome" != 0 ] || break
    [ "$(cat "$work/code")" != 404 ] && [ "$outcome" != 23 ] && [ "$tries" -lt 8 ] || fail "Could not download $files/$1."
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
  $root apt-get install -y --reinstall --allow-downgrades $progress -o DPkg::Lock::Timeout=120 "$work/$package"
}

install_appimage() {
  fetch "rehedge-$version-linux-$1.AppImage" 0.01 0.95
  now "Installing" 0.95 1 wait 2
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
  mkdir -p "$target"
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

# What is installed now: a version, nothing, or ? when it does not say.
installed_version() {
  case $kind in
    command) uv tool list 2>/dev/null | awk '$1 == "rehedge" { sub(/^v/, "", $2); print $2 }' ;;
    debian) dpkg-query -W -f '${db:Status-Status} ${Version}\n' rehedge 2>/dev/null | sed -n 's/^installed //p' ;;
    mac)
      [ -d "$target/Rehedge.app" ] || return 0
      /usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$target/Rehedge.app/Contents/Info.plist" 2>/dev/null || say '?' ;;
    appimage)
      # The app updates itself, so only the file knows.
      [ -e "$bin/rehedge.AppImage" ] || return 0
      (cd "$work" && APPIMAGELAUNCHER_DISABLE=1 "$bin/rehedge.AppImage" --appimage-extract rehedge.desktop >/dev/null 2>&1) || :
      found=$(sed -n 's/^X-AppImage-Version=//p' "$work/squashfs-root/rehedge.desktop" 2>/dev/null) || :
      say "${found:-?}" ;;
  esac
}

# Everything runs from here, so a download that is cut short does nothing.
main() {
  system=$(uname -s) machine=$(uname -m)
  mode=command again=${REHEDGE_AGAIN:-}
  for option in "$@"; do
    case $option in
      --desktop) mode=desktop ;;
      --again) again=1 ;;
      *) margin=''; fail "Unknown option $option. The options are --desktop and --again." ;;
    esac
  done
  case $system in
    # Git Bash and its relatives on Windows. The setting lets PowerShell draw in their window.
    MINGW* | MSYS* | CYGWIN*)
      export REHEDGE_AGAIN="$again" MSYS=enable_pcon
      exec sh -c 'exec powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "irm ${REHEDGE_SCRIPT:-https://rehedge.in/install.ps1} | iex" </dev/null' ;;
  esac
  look
  need curl
  need awk

  kind=command arch=
  if [ "$mode" = desktop ]; then
    case $system-$machine in
      Linux-x86_64) kind=appimage arch=x86_64 debian=amd64 ;;
      Linux-aarch64) kind=appimage arch=arm64 debian=arm64 ;;
      Darwin-arm64) kind=mac arch=arm64 ;;
      Darwin-x86_64) kind=mac arch=x64 ;;
      *) fail "There is no desktop app for $system on $machine. Run this without --desktop to use it in a browser." ;;
    esac
    if [ "$system" = Linux ] && command -v apt-get >/dev/null 2>&1; then kind=debian arch=$debian; fi
  fi
  bin="$HOME/.local/bin"
  if [ -w /Applications ]; then target=/Applications; else target="$HOME/Applications"; fi
  usual=$PATH PATH="$PATH:$bin" # uv puts itself there, often without this terminal knowing yet.

  version=${REHEDGE_VERSION:-$(latest_version)}
  files="$RELEASES/download/v$version"
  work=$(mktemp -d) job=''
  trap 'rm -rf "$work"' EXIT
  trap stopped INT TERM HUP
  old=$(installed_version)
  if [ "$old" = "$version" ]; then
    [ -n "$again" ] || { say "${margin}Rehedge $version is already installed. To install it again, add --again."; return; }
    old=
  fi
  tries=1
  until code=$(curl -sSL --connect-timeout 20 --max-time 60 -o "$work/SHA256SUMS" -w '%{http_code}' "$files/SHA256SUMS" 2>/dev/null) && [ "$code" = 200 ]; do
    [ "$code" != 404 ] || fail "Version $version has no installable files at $RELEASES."
    [ "$tries" -lt 4 ] || fail "Could not reach $RELEASES."
    tries=$((tries + 1)); sleep 2
  done
  title="${bold}Rehedge$plain $version"
  case $old in
    '' | '?') [ "$columns" -lt 54 ] || title="$title   ${soft}Dealer gamma for same-day options$plain" ;;
    *) title="$title   ${soft}Updating from $old$plain" ;;
  esac
  [ "$columns" = 0 ] || say "
$margin$title
"
  [ "$kind" != debian ] || ask_password
  run "install_$kind" "$arch"

  if [ "$kind" = command ]; then
    if (PATH=$usual; command -v rehedge) >/dev/null 2>&1; then installed "Start it with: ${bold}rehedge$plain"
    else installed "Start it with: ${bold}rehedge$plain" "If it is not found, run 'uv tool update-shell' and open a new terminal."; fi
  elif [ "$kind" = debian ] && [ -e /etc/apt/sources.list.d/rehedge.sources ]; then installed "Open it from your apps, or type: ${bold}rehedge$plain" "${soft}It updates with the rest of your system, through apt.$plain"
  else installed "Open it from your apps." "${soft}Run this again to update it.$plain"; fi
}

main "$@"
