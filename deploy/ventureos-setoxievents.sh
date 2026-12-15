#!/usr/bin/env bash
# Sets up the OxiEvents link: makes a secret token (kept if one exists) and prints what OxiEvents needs.
# Run on the server as root by deploy/windows/Set-VentureOS-OxiEvents.bat.
ENVF="${ENVF:-/etc/ventureos/ventureos.env}"
[ -f "$ENVF" ] || { echo "   MISSING: $ENVF - install VentureOS first."; exit 1; }
setenv() { { grep -v "^$1=" "$ENVF" 2>/dev/null; printf '%s=%s\n' "$1" "$2"; } > "$ENVF.new" && mv "$ENVF.new" "$ENVF" && chmod 600 "$ENVF"; }
getenv() { local v; v="$(grep -m1 "^$1=" "$ENVF" | cut -d= -f2-)"; v="${v#\'}"; v="${v%\'}"; printf '%s' "$v"; }
echo; echo "== OxiEvents link"
TOKEN=$(getenv VENTUREOS_OXIEVENTS_TOKEN)
if [ -z "$TOKEN" ] || [ "$NEW" = "1" ]; then
  TOKEN=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
  setenv VENTUREOS_OXIEVENTS_TOKEN "$TOKEN"
  echo "   Made a new secret token."
  systemctl restart ventureos && echo "   VentureOS restarted."; sleep 3
else echo "   A token already exists (kept)."; fi
BASE=$(getenv VENTUREOS_BASE_URL); BASE=${BASE:-https://ventureos.africa}
CODE=$(curl -s -m 10 -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $TOKEN" "$BASE/api/oxievents/events/none/registrations")
[ "$CODE" = "404" ] && echo "   Checked: the link accepts the token (answer $CODE = unknown event, as expected)." || echo "   WARNING: the link answered $CODE. Run Install-or-update-VentureOS.bat first, then this again."
echo
echo "   Give OxiEvents these two things:"
echo "     Address:  $BASE/api/oxievents/events"
echo "     Token:    $TOKEN"
echo "   Send each event as JSON with the header  Authorization: Bearer <token>"
echo "   Fields: id, title, starts_at, kind (investment|meetup|demo_day|other), venue, online_link, summary, capacity, status, public"
echo "   Sign-ups are read from:  $BASE/api/oxievents/events/<id>/registrations"
