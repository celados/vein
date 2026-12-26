#!/usr/bin/env bash
# Runs a CI test command, streams its output, and on failure prints failing test names plus the
# log tail to both stderr and $GITHUB_STEP_SUMMARY so failures are diagnosable from the job page.
set -uo pipefail

if [ "$#" -lt 2 ]; then
  echo "Usage: scripts/ci-run-suite.sh <label> <command...>" >&2
  exit 2
fi

label="$1"
shift

log_dir="${RUNNER_TEMP:-/tmp}/vein-ci-logs"
mkdir -p "$log_dir"
slug="$(printf '%s' "$label" | tr -cs 'A-Za-z0-9._-' '_')"
log="$log_dir/${slug}.log"

"$@" 2>&1 | tee "$log"
rc="${PIPESTATUS[0]}"

if [ "$rc" -ne 0 ]; then
  platform="${PLATFORM:-$(uname -s)-$(uname -m)}"
  {
    echo "### Failed: ${label} (${platform}, exit ${rc})"
    echo ""
    echo "**Failing tests & diagnostics:**"
    echo '```'
    grep -E '(rerun: blood test|  (fail|timeout) cases=|FAIL:|blood trap:|blood failure:|RATCHET FAIL|listed=[0-9]+ picked=)' "$log" | tail -n 80 || true
    echo '```'
    echo ""
    echo "**Log tail (last 60 lines):**"
    echo '```'
    tail -n 60 "$log" || true
    echo '```'
  } | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}" >&2
  exit "$rc"
fi
