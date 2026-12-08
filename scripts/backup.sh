#!/bin/sh
# Backup opcional do /data para o Google Drive com rclone.
# Usa "copy" (não "sync"): nada que já está no Drive é apagado.
# Antes: `rclone config` criando um remoto chamado "gdrive".
# Cron (todo dia às 3h):  0 3 * * * /caminho/backup.sh >> /var/log/cofre-backup.log 2>&1
set -eu
ORIGEM="${1:-/var/lib/docker/volumes/cofre-data/_data}"
DESTINO="${2:-gdrive:cofre-de-provas}"
# o banco (Postgres) tem backup próprio na Coolify; aqui vão fotos, áudios e PDFs
rclone copy "$ORIGEM" "$DESTINO" --log-level INFO
echo "backup ok $(date -Iseconds)"
