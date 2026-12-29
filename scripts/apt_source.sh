#!/bin/sh
# Turns a folder of .deb files into an apt source, signed with the given gpg key.
# The files are published with each release, and apt reads them from the latest one.
#   scripts/apt_source.sh FOLDER KEY_ID
set -eu

cd "$1"
apt-ftparchive packages . | sed 's#^Filename: \./#Filename: #' > Packages
gzip -9 -k -f -n Packages
rm -f Release InRelease
apt-ftparchive -o APT::FTPArchive::Release::Origin="0DTE Research" -o APT::FTPArchive::Release::Label="0DTE Research" release . > "$1.release"
mv "$1.release" Release
gpg --batch --yes --local-user "$2" --clearsign -o InRelease Release
gpg --batch --yes --armor --export "$2" > 0dte-research.asc
rm Release
