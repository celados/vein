#!/usr/bin/env sh
set -eu

repo="celados/vein"
version="${VEIN_VERSION:-latest}"
install_dir="${VEIN_INSTALL_DIR:-$HOME/.vein}"
bin_dir="${VEIN_BIN_DIR:-$HOME/.local/bin}"

usage() {
  cat <<'USAGE'
Usage: install.sh [--version <ver>] [--dir <path>] [--bin-dir <path>]

Installs or upgrades the vein compiler and its prebuilt runtime archives.
Compiling TypeScript with it needs clang, and no Blood toolchain.

Options:
  --version <ver>   Release to install, for example 0.1.0. Defaults to latest.
  --dir <path>      Where bin/vein and lib/libvein_*.a go. Defaults to ~/.vein.
  --bin-dir <path>  Where the vein symlink goes. Defaults to ~/.local/bin.
  -h, --help        Print this help.

Environment:
  VEIN_VERSION, VEIN_INSTALL_DIR, VEIN_BIN_DIR   Defaults for the options above.
  VEIN_USE_GH=1                                  Download with gh instead of curl.
USAGE
}

die() {
  echo "install.sh: $*" >&2
  exit 1
}

have() {
  command -v "$1" >/dev/null 2>&1
}

while [ $# -gt 0 ]; do
  case "$1" in
    --version|--dir|--bin-dir)
      if [ $# -lt 2 ] || [ -z "$2" ]; then
        echo "install.sh: $1 requires a value" >&2
        exit 2
      fi
      case "$1" in
        --version) version="$2" ;;
        --dir) install_dir="$2" ;;
        --bin-dir) bin_dir="$2" ;;
      esac
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "install.sh: unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

case "$(uname -s)/$(uname -m)" in
  Darwin/arm64) platform="macos-arm64" ;;
  Linux/x86_64) platform="linux-x86_64" ;;
  Linux/aarch64|Linux/arm64) platform="linux-arm64" ;;
  *) die "no prebuilt vein for $(uname -s) $(uname -m); build it from source: https://github.com/$repo" ;;
esac

if [ "${VEIN_USE_GH:-0}" = 1 ]; then
  have gh || die "VEIN_USE_GH=1 needs gh (https://cli.github.com)"
  downloader="gh"
elif have curl; then
  downloader="curl"
elif have gh; then
  downloader="gh"
else
  die "curl or gh is required to download vein"
fi
have tar || die "missing required command: tar"

if [ "$version" = "latest" ]; then
  if [ "$downloader" = gh ]; then
    version="$(gh release view --repo "$repo" --json tagName --jq .tagName)" || version=""
  else
    # The latest-release page redirects to .../releases/tag/v<ver>; unlike the API it has no rate limit.
    url="$(curl -fsSL -o /dev/null -w '%{url_effective}' "https://github.com/$repo/releases/latest")" || url=""
    case "$url" in
      */releases/tag/*) version="${url##*/}" ;;
      *) version="" ;;
    esac
  fi
  [ -n "$version" ] || die "could not find the latest release of $repo"
fi
version="${version#v}"

tmp_dir="$(mktemp -d)"
trap 'rm -rf "$tmp_dir"' EXIT
trap 'exit 1' INT TERM

asset="vein-$version-$platform.tar.gz"
echo "Downloading $asset from $repo" >&2
if [ "$downloader" = gh ]; then
  gh release download "v$version" --repo "$repo" --pattern "$asset" --pattern "$asset.sha256" --dir "$tmp_dir" >/dev/null ||
    die "could not download $asset (does release v$version exist for this platform?)"
else
  for file in "$asset" "$asset.sha256"; do
    curl -fsSL --retry 3 -o "$tmp_dir/$file" "https://github.com/$repo/releases/download/v$version/$file" ||
      die "could not download $file (does release v$version exist for this platform?)"
  done
fi

expected="$(awk '{ print $1; exit }' "$tmp_dir/$asset.sha256")"
if have sha256sum; then
  actual="$(sha256sum "$tmp_dir/$asset" | awk '{ print $1 }')"
elif have shasum; then
  actual="$(shasum -a 256 "$tmp_dir/$asset" | awk '{ print $1 }')"
else
  die "sha256sum or shasum is required for checksum verification"
fi
if [ -z "$expected" ] || [ "$actual" != "$expected" ]; then
  echo "install.sh: checksum mismatch for $asset" >&2
  echo "  expected ${expected:-<missing>}" >&2
  echo "  actual   $actual" >&2
  exit 1
fi

mkdir "$tmp_dir/bundle"
tar -xzf "$tmp_dir/$asset" -C "$tmp_dir/bundle"
for file in bin/vein lib/libvein_rt.a lib/libvein_regex.a lib/libvein_io.a; do
  [ -f "$tmp_dir/bundle/$file" ] || die "$asset does not contain $file"
done
# Check the download before touching an existing installation.
reported="$("$tmp_dir/bundle/bin/vein" --version)" || die "the downloaded vein does not run on this system"
[ "$reported" = "vein $version" ] || die "the downloaded vein reports '$reported', want 'vein $version'"

mkdir -p "$install_dir/bin" "$install_dir/lib" "$bin_dir"
install_dir="$(cd "$install_dir" && pwd -P)"
bin_dir="$(cd "$bin_dir" && pwd -P)"
link="$bin_dir/vein"
if [ -d "$link" ] && [ ! -L "$link" ]; then
  die "$link is a directory; move it or pass --bin-dir"
fi

# Rename into place, so a vein that is running keeps its old file.
for file in lib/libvein_rt.a lib/libvein_regex.a lib/libvein_io.a bin/vein; do
  cp "$tmp_dir/bundle/$file" "$install_dir/$file.new"
  mv -f "$install_dir/$file.new" "$install_dir/$file"
done
# With --dir ~/.local the binary already is where the link would go.
if [ "$bin_dir" != "$install_dir/bin" ]; then
  rm -f "$link"
  ln -s "$install_dir/bin/vein" "$link"
fi

echo "$("$link" --version) installed to $install_dir ($link)"
have clang || echo "warning: clang is not on PATH; vein build needs it to link executables" >&2
case ":$PATH:" in
  *":$bin_dir:"*) ;;
  *) echo "warning: $bin_dir is not on PATH; add it to run vein by name" >&2 ;;
esac
