#!/usr/bin/env sh
# Builds the self-contained Vein release archive for this machine's platform:
#
#   dist/vein-<ver>-<os>-<arch>.tar.gz         bin/vein + lib/libvein_{rt,regex,io}.a
#   dist/vein-<ver>-<os>-<arch>.tar.gz.sha256  "<hash>  <filename>"
#
# The archive is written only after the staged files compiled and ran TypeScript from a directory
# outside this checkout with no `blood` on PATH.
set -eu

usage() {
  cat <<'USAGE'
Usage: scripts/package-release.sh [--version <ver>]

  --version <ver>  Version to release. Must equal the version in vein/package.blood,
                   which is also the default.
USAGE
}

die() {
  echo "package-release.sh: $*" >&2
  exit 1
}

want_version=""
while [ $# -gt 0 ]; do
  case "$1" in
    --version)
      [ $# -ge 2 ] || { echo "package-release.sh: --version requires a value" >&2; exit 2; }
      want_version="${2#v}"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "package-release.sh: unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

cd "$(dirname "$0")/.."
root="$(pwd -P)"

version="$(sed -n 's/^ *version: "\([^"]*\)".*/\1/p' vein/package.blood | head -n 1)"
[ -n "$version" ] || die "no version in vein/package.blood"
if [ -n "$want_version" ] && [ "$want_version" != "$version" ]; then
  die "--version $want_version does not match vein/package.blood version $version"
fi

case "$(uname -s)/$(uname -m)" in
  Darwin/arm64) platform="macos-arm64" ;;
  Linux/x86_64) platform="linux-x86_64" ;;
  Linux/aarch64|Linux/arm64) platform="linux-arm64" ;;
  *) die "unsupported platform: $(uname -s) $(uname -m)" ;;
esac

for tool in blood clang tar; do
  command -v "$tool" >/dev/null 2>&1 || die "missing required command: $tool"
done

work="$(mktemp -d)"
work="$(cd "$work" && pwd -P)"
trap 'rm -rf "$work"' EXIT
trap 'exit 1' INT TERM
stage="$work/stage"
mkdir -p "$stage/bin" "$stage/lib"

# A checkout that was never checked has no accepted head for --frozen, so retry without it. The
# retry may resolve dependencies again; a release must not ship with a lock that then differs.
cp package.lock "$work/package.lock"
blood_build() {
  if blood build --release --frozen "$@" >"$work/build.log" 2>&1; then
    return 0
  fi
  if ! blood build --release "$@" >"$work/build.log" 2>&1; then
    cat "$work/build.log" >&2
    die "blood build $1 failed"
  fi
  cmp -s package.lock "$work/package.lock" || die "building $1 changed package.lock; commit the new lock first"
}

echo "Building vein $version for $platform" >&2
# A fresh machine has none of the packages that package.lock pins.
blood pkg fetch >&2
blood_build vein -o "$stage/bin/vein"
for pkg in vein_rt vein_regex vein_io; do
  blood_build "$pkg" --emit staticlib -o "$stage/lib/lib$pkg.a"
done
chmod 755 "$stage/bin/vein"
chmod 644 "$stage"/lib/*.a

# PATH without any directory that provides blood, as on a machine that only ran install.sh.
clean_path=""
old_ifs="$IFS"
IFS=:
for dir in $PATH; do
  [ -n "$dir" ] || continue
  [ -x "$dir/blood" ] && continue
  clean_path="${clean_path:+$clean_path:}$dir"
done
IFS="$old_ifs"

echo "Smoke-testing the staged bundle without blood" >&2
smoke="$work/smoke"
mkdir -p "$smoke"
cat >"$smoke/core.ts" <<'TS'
const xs: number[] = [1, 2, 3];
console.log("core", xs.map((x) => x * 2).join(","));
TS
cat >"$smoke/regex.ts" <<'TS'
const m = /(\d+)-(\w+)/u.exec("id 42-vein");
console.log("regex", m ? m[1] + ":" + m[2] : "none");
TS
cat >"$smoke/io.ts" <<'TS'
setTimeout(() => console.log("io", "tick"), 1);
TS
cat >"$smoke/stack.ts" <<'TS'
class Store {
  read(key: string): string { throw new RangeError("no " + key); }
}
const load = (key: string) => [key].map((k) => new Store().read(k));
try { load("a"); } catch (e: any) { console.log(e.stack); }
load("b");
TS
(
  cd "$smoke"
  unset VEIN_WORKSPACE
  PATH="$clean_path"
  export PATH
  if command -v blood >/dev/null 2>&1; then die "blood is still on the smoke-test PATH"; fi
  vein="$stage/bin/vein"
  got="$("$vein" --version)"
  [ "$got" = "vein $version" ] || die "vein --version printed '$got', want 'vein $version'"
  "$vein" doctor >&2
  expect() {
    "$vein" build "$1.ts" -o "./$1" >&2
    got="$("./$1")"
    [ "$got" = "$2" ] || die "$1.ts printed '$got', want '$2'"
  }
  expect core "core 2,4,6"
  expect regex "regex 42:vein"
  expect io "io tick"
  frames() {
    printf '%s\n' "RangeError: no $1" "    at Store.read (stack.ts:2:37)" "    at stack.ts:4:60" \
      "    at Array.map (<anonymous>)" "    at load (stack.ts:4:37)" "    at stack.ts:$2"
  }
  "$vein" build stack.ts -o ./stack >&2
  status=0
  got="$(./stack 2>stack.err)" || status=$?
  [ "$status" = 1 ] || die "stack.ts exited with $status, want 1"
  [ "$got" = "$(frames a 5:7)" ] || die "stack.ts printed '$got', want '$(frames a 5:7)'"
  got="$(cat stack.err)"
  [ "$got" = "Uncaught $(frames b 6:1)" ] || die "stack.ts reported '$got', want 'Uncaught $(frames b 6:1)'"
)

name="vein-$version-$platform.tar.gz"
mkdir -p "$root/dist"
# COPYFILE_DISABLE keeps macOS tar from adding ._* metadata entries.
COPYFILE_DISABLE=1 tar -C "$stage" -czf "$work/$name" bin lib
(
  cd "$work"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$name" >"$name.sha256"
  else
    shasum -a 256 "$name" >"$name.sha256"
  fi
)
mv -f "$work/$name" "$work/$name.sha256" "$root/dist/"
echo "dist/$name"
