#!/bin/sh
set -eu

clamd -c /etc/clamav/clamd.conf

i=0
while [ ! -S /run/clamav/clamd.ctl ]; do
  i=$((i + 1))
  if [ "$i" -ge 90 ]; then
    echo "clamd socket did not become ready" >&2
    exit 1
  fi
  sleep 1
done

freshclam -d --checks=6 --stdout &

exec bun /app/server.ts
