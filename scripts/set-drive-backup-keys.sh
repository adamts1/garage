#!/bin/zsh
# Store what the Google Drive backup needs on one environment, without a key
# ever appearing on screen, in shell history, or in a file that stays.
#
#   npm run drive-backup-keys          -> staging
#   npm run drive-backup-keys:prod     -> production
#
# It asks for the Google OAuth client (ID and secret) and for the address that
# gets an email when a backup fails. It makes the schedule secret by itself.
#
# It writes to two places, and both must hold the same schedule secret:
#   1. The secrets of the Edge Function drive-backup.
#   2. The database vault, which the nightly schedule reads
#      (set_drive_backup_schedule, migration 20261207090000_drive_backup.sql).
#
# The migration must be on the environment first. The script checks this
# before it saves anything.
#
# The project ref is written here rather than typed, because a ref copied out
# of right-to-left text picks up invisible direction marks and the CLI rejects
# it as "Invalid project ref format".
set -e
cd "$(dirname "$0")/.."

ref="$1"
case "$ref" in
  poksqsdklnhaumozriqd)
    env=staging
    env_file=.env.local
    # 4173 is the port of the local app (vite.config.ts).
    origins="https://garage-staging.netlify.app,http://localhost:4173,http://127.0.0.1:4173"
    ;;
  farpgkljbmlaeiocrore)
    env=PRODUCTION
    env_file=.env.production.local
    origins="https://garagiox.com"
    ;;
  *) echo "unknown project ref: $ref" >&2; exit 1 ;;
esac

url="https://$ref.supabase.co"
service_key=$(grep -E '^SUPABASE_SERVICE_ROLE_KEY=' "$env_file" 2>/dev/null | head -1 | cut -d= -f2- | tr -d '"\r ')
if [[ -z "$service_key" ]]; then
  echo "No SUPABASE_SERVICE_ROLE_KEY in $env_file. Nothing was saved." >&2
  exit 1
fi

# Calls one database function with the service key. The key and the values
# travel in the environment of the child process, not on its command line.
call_rpc() {
  RPC_URL="$url/rest/v1/rpc/$1" RPC_KEY="$service_key" RPC_BODY="$2" node --input-type=module -e '
    const response = await fetch(process.env.RPC_URL, {
      method: "POST",
      headers: {
        apikey: process.env.RPC_KEY,
        Authorization: `Bearer ${process.env.RPC_KEY}`,
        "Content-Type": "application/json",
      },
      body: process.env.RPC_BODY,
    });
    if (!response.ok) {
      console.error(`${response.status} ${(await response.text()).slice(0, 300)}`);
      process.exit(1);
    }
  '
}

echo "Setting the Google Drive backup keys on $env ($ref)."
if ! call_rpc garage_backup_tables '{}' 2>/dev/null; then
  echo "The Drive backup migration is not on $env yet (or the service key in $env_file is wrong). Nothing was saved." >&2
  exit 1
fi

# Strip anything that is not part of a value: spaces, line breaks, and the
# invisible direction marks a paste can carry.
clean() { printf '%s' "$1" | LC_ALL=C tr -cd 'A-Za-z0-9._@+_-'; }

read -s "client_id?Paste the Google Client ID and press Enter: "; echo
client_id=$(clean "$client_id")
if [[ "$client_id" != *.apps.googleusercontent.com ]]; then
  echo "That does not look like a Google Client ID (it should end with .apps.googleusercontent.com). Nothing was saved." >&2
  exit 1
fi

read -s "client_secret?Paste the Google Client secret and press Enter: "; echo
client_secret=$(clean "$client_secret")
if (( ${#client_secret} < 20 )); then
  echo "That does not look like a Google Client secret (it is too short). Nothing was saved." >&2
  exit 1
fi

read "alert_email?Email that gets a message when a backup fails (Enter for none): "
alert_email=$(clean "$alert_email")

schedule_secret=$(openssl rand -hex 32)

# The CLI reads the secrets from a file, so they are not on a command line.
# The file is readable by this user only and is removed on every way out.
secrets_file=$(mktemp)
trap 'rm -f "$secrets_file"' EXIT
chmod 600 "$secrets_file"
{
  echo "GOOGLE_OAUTH_CLIENT_ID=$client_id"
  echo "GOOGLE_OAUTH_CLIENT_SECRET=$client_secret"
  echo "DRIVE_BACKUP_SECRET=$schedule_secret"
  echo "DRIVE_BACKUP_RETURN_ORIGINS=$origins"
  if [[ -n "$alert_email" ]]; then
    echo "DRIVE_BACKUP_ALERT_EMAIL=$alert_email"
  fi
} > "$secrets_file"

npx supabase secrets set --project-ref "$ref" --env-file "$secrets_file" >/dev/null
call_rpc set_drive_backup_schedule "{\"p_url\":\"$url/functions/v1/drive-backup\",\"p_secret\":\"$schedule_secret\"}"
unset client_id client_secret schedule_secret service_key

echo "Saved. The Google client must list this redirect address:"
echo "  $url/functions/v1/drive-backup/callback"
echo "Secrets on $env now:"
npx supabase secrets list --project-ref "$ref" | grep -o '"name":"[^"]*"' | sed 's/"name"://; s/"//g'
