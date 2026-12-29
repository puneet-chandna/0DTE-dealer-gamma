#!/bin/sh
# Installs 0DTE Research on Linux or macOS.
#   curl -fsSL https://raw.githubusercontent.com/puneet-chandna/0DTE-dealer-gamma/main/scripts/install.sh | sh
#   ... | sh -s -- --desktop     the desktop app instead of the `odte` command
# Run it again to update. ODTE_VERSION=1.2.3 picks a version.
set -eu

REPO=https://github.com/puneet-chandna/0DTE-dealer-gamma
RELEASES=${ODTE_RELEASES:-$REPO/releases}

say() { printf '%s\n' "$*"; }
fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || fail "$1 is needed. Install it and run this again."; }

latest_version() {
  address=$(curl -fsSLI -o /dev/null -w '%{url_effective}' "$RELEASES/latest") || fail "Could not reach $RELEASES."
  case $address in
    */tag/v*) printf '%s' "${address##*/tag/v}" ;;
    *) fail "No release has been published yet. See $REPO." ;;
  esac
}

# Downloads a release file and stops unless it matches the published checksum.
fetch() {
  say "Downloading $1"
  curl -fL --progress-bar -o "$work/$1" "$files/$1" || fail "Could not download $files/$1."
  expected=$(awk -v name="$1" '$2 == name { print $1 }' "$work/SHA256SUMS")
  [ -n "$expected" ] || fail "$1 has no published checksum."
  if command -v sha256sum >/dev/null 2>&1; then actual=$(sha256sum "$work/$1"); else actual=$(shasum -a 256 "$work/$1"); fi
  [ "${actual%% *}" = "$expected" ] || fail "$1 does not match its published checksum, so it was not installed."
}

install_command() {
  if ! command -v uv >/dev/null 2>&1; then
    say "Installing uv, which gives the app its own Python (https://docs.astral.sh/uv)"
    curl -fsSL https://astral.sh/uv/install.sh | sh
    PATH="$HOME/.local/bin:$PATH"
  fi
  fetch "odte_research-$version-py3-none-any.whl"
  fetch constraints.txt # The library versions this release was tested with.
  uv tool install --force --python 3.12 --constraints "$work/constraints.txt" "$work/odte_research-$version-py3-none-any.whl"
  say ""
  say "Installed. Start it with: odte"
  command -v odte >/dev/null 2>&1 || say "If odte is not found, run 'uv tool update-shell' and open a new terminal."
}

install_debian() {
  if [ "$(id -u)" = 0 ]; then root=; else need sudo; root=sudo; fi
  package="0dte-research-$version-linux-$1.deb"
  fetch "$package"
  if curl -fsSL -o "$work/key.asc" "$files/0dte-research.asc" 2>/dev/null; then
    say "Adding the update source, so 'sudo apt upgrade' keeps the app current"
    $root install -D -m 644 "$work/key.asc" /etc/apt/keyrings/0dte-research.asc
    printf 'Types: deb\nURIs: %s/latest/download/\nSuites: /\nArchitectures: %s\nSigned-By: /etc/apt/keyrings/0dte-research.asc\n' "$RELEASES" "$1" > "$work/source"
    $root install -m 644 "$work/source" /etc/apt/sources.list.d/0dte-research.sources
  fi
  chmod 755 "$work"
  $root apt-get install -y "$work/$package"
}

install_appimage() {
  fetch "0dte-research-$version-linux-$1.AppImage"
  bin="$HOME/.local/bin"
  menu="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
  mkdir -p "$bin" "$menu"
  install -m 755 "$work/0dte-research-$version-linux-$1.AppImage" "$bin/0dte-research.AppImage"
  printf '[Desktop Entry]\nType=Application\nName=0DTE Research\nExec="%s/0dte-research.AppImage"\nCategories=Office;Finance;\n' "$bin" > "$menu/0dte-research.desktop"
}

install_mac() {
  fetch "0dte-research-$version-mac-$1.zip"
  ditto -x -k "$work/0dte-research-$version-mac-$1.zip" "$work/app"
  if [ -w /Applications ]; then target=/Applications; else target="$HOME/Applications"; mkdir -p "$target"; fi
  rm -rf "$target/0DTE Research.app"
  mv "$work/app/0DTE Research.app" "$target/"
}

install_desktop() {
  system=$(uname -s) machine=$(uname -m)
  case $system-$machine in
    Linux-x86_64) if command -v apt-get >/dev/null 2>&1; then install_debian amd64; else install_appimage x86_64; fi ;;
    Linux-aarch64) if command -v apt-get >/dev/null 2>&1; then install_debian arm64; else install_appimage arm64; fi ;;
    Darwin-arm64) install_mac arm64 ;;
    Darwin-x86_64) install_mac x64 ;;
    *) fail "There is no desktop app for $system on $machine. Run this without --desktop to use it in a browser." ;;
  esac
  say "Installed. Open 0DTE Research from your applications."
}

# Everything runs from here, so a download that is cut short does nothing.
main() {
  need curl
  need awk
  mode=command
  for option in "$@"; do
    case $option in
      --desktop) mode=desktop ;;
      *) fail "Unknown option $option. The only option is --desktop." ;;
    esac
  done
  version=${ODTE_VERSION:-$(latest_version)}
  files="$RELEASES/download/v$version"
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  curl -fsSL -o "$work/SHA256SUMS" "$files/SHA256SUMS" || fail "Version $version has no installable files at $RELEASES."
  "install_$mode"
}

main "$@"
