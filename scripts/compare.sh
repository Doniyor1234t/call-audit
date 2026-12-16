#!/bin/bash
# Run the Python audit (../audit.py) and the Next.js port on the same report and compare the results.
#   npm run compare -- report.xlsx [same options as audit.py, e.g. --date 2026-09-21]
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
py="$here/../.venv/bin/python"
[ -x "$py" ] || py=python3
report="$1"; shift
out="$(mktemp -d)"
"$py" "$here/../audit.py" "$report" --config "$here/servers.json" --out "$out/python.xlsx" "$@" > "$out/python.log"
(cd "$here" && npx tsx scripts/audit-cli.ts "$report" --config "$here/servers.json" --out "$out/next.xlsx" "$@") > "$out/next.log"
echo "Python: $out/python.xlsx"
echo "Next:   $out/next.xlsx"
diff <(grep -v "^Сохранено" "$out/python.log") <(grep -v "^Сохранено" "$out/next.log") && echo "logs identical"
"$py" "$here/scripts/compare.py" "$out/python.xlsx" "$out/next.xlsx"
