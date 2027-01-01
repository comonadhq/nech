#!/bin/bash
set -eu

socket=/run/clamav/clamd.ctl
rm -f "$socket"

clamd -c /etc/clamav/clamd.conf &
clamd=$!

i=0
while [ ! -S "$socket" ]; do
  i=$((i + 1))
  if [ "$i" -ge 90 ] || ! kill -0 "$clamd" 2>/dev/null; then
    echo "clamd socket did not become ready" >&2
    exit 1
  fi
  sleep 1
done

freshclam -d --checks=6 --stdout &

bun /app/server.ts &
server=$!

trap 'kill "$server" "$clamd" 2>/dev/null; exit 0' TERM INT

while kill -0 "$clamd" 2>/dev/null && kill -0 "$server" 2>/dev/null; do
  sleep 2 &
  wait "$!" || true
done
echo "clamd or the HTTP server ended, so the scanner stops and Fly starts it again" >&2
exit 1
