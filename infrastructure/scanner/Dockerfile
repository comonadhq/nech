FROM oven/bun:1.4.5-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends clamav-daemon clamav-freshclam ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /run/clamav /var/lib/clamav /app \
  && chown -R clamav:clamav /run/clamav /var/lib/clamav

RUN printf '%s\n' \
  'LocalSocket /run/clamav/clamd.ctl' \
  'FixStaleSocket true' \
  'LocalSocketMode 666' \
  'User clamav' \
  'Foreground true' \
  'ConcurrentDatabaseReload no' \
  'IdleTimeout 5' \
  'StreamMaxLength 110M' \
  'MaxFileSize 110M' \
  'MaxScanSize 150M' \
  'MaxRecursion 16' \
  'MaxFiles 10000' \
  'AlertExceedsMax yes' \
  'ReadTimeout 180' \
  'CommandReadTimeout 30' \
  'LogTime true' \
  'LogFile /tmp/clamd.log' \
  > /etc/clamav/clamd.conf \
  && freshclam --user=clamav --stdout \
  && ls /var/lib/clamav/main.c[lv]d /var/lib/clamav/daily.c[lv]d

WORKDIR /app
COPY server.ts /app/server.ts
COPY entrypoint.sh /app/entrypoint.sh
RUN chmod +x /app/entrypoint.sh && chown -R clamav:clamav /app

USER clamav
EXPOSE 8080
CMD ["/app/entrypoint.sh"]
