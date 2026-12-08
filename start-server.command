#!/bin/zsh
# Starter Hemmelige Missioner på dette wifi-netværk.
# Dobbeltklik på filen. Luk vinduet for at stoppe.

cd "$(dirname "$0")" || exit 1
PORT=8000
IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null)

if [ -z "$IP" ]; then
  echo "Kunne ikke finde computerens wifi-adresse. Er du på wifi?"
  read -k1 "?Tryk en tast for at lukke…"
  exit 1
fi

URL="http://$IP:$PORT"
echo ""
echo "  ✦ Hemmelige Missioner kører nu"
echo ""
echo "  Adresse:  $URL"
echo ""
echo "  1. Opsæt missionerne på den side, der åbner nu."
echo "  2. Tryk 'Kopiér link' og send det til gæsterne."
echo "  3. Gæsterne skal være på samme wifi som denne computer."
echo ""
echo "  Hold dette vindue åbent hele aftenen. Luk det for at stoppe."
echo ""

(sleep 1 && open "$URL") &
python3 -m http.server "$PORT" --bind 0.0.0.0
