#!/bin/sh
# Nightly backup: PostgreSQL dump + uploaded photos, kept for KEEP_DAYS days.
# Runs in the "backup" container (docker-compose.yml); files land in ./backups on the host.
# Restore: see README -> "Backups".
set -eu
KEEP_DAYS="${KEEP_DAYS:-14}"
HOUR="${BACKUP_HOUR:-2}"            # make the daily backup after this hour (container time, UTC)
OUT=/backups
mkdir -p "$OUT"

backup() {
  ts=$(date +%Y-%m-%d_%H%M)
  # write to *.part first so a half-written file is never mistaken for a good backup
  pg_dump -h db -U inventory -d inventory -Fc -f "$OUT/db_$ts.dump.part"
  mv "$OUT/db_$ts.dump.part" "$OUT/db_$ts.dump"
  tar -czf "$OUT/uploads_$ts.tar.gz.part" -C /uploads .
  mv "$OUT/uploads_$ts.tar.gz.part" "$OUT/uploads_$ts.tar.gz"
  find "$OUT" -name 'db_*.dump' -mtime +"$KEEP_DAYS" -delete
  find "$OUT" -name 'uploads_*.tar.gz' -mtime +"$KEEP_DAYS" -delete
  date +%Y-%m-%d > "$OUT/.last"
  echo "$(date -Iseconds) backup $ts done ($(du -sh "$OUT/db_$ts.dump" | cut -f1) database, $(du -sh "$OUT/uploads_$ts.tar.gz" | cut -f1) photos)"
}

until pg_isready -h db -U inventory -q; do sleep 2; done
[ -e "$OUT/.last" ] || backup      # first start: back up right away

while true; do
  if [ "$(cat "$OUT/.last" 2>/dev/null)" != "$(date +%Y-%m-%d)" ] && [ "$(date +%H)" -ge "$HOUR" ]; then
    backup || echo "$(date -Iseconds) BACKUP FAILED" >&2
  fi
  sleep 600
done
