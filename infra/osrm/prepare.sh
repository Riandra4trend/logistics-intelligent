#!/usr/bin/env bash
# Build OSRM (MLD) datasets for the pilot city: car + motorbike profiles.
#
#   OSM_PBF_URL=https://download.geofabrik.de/asia/indonesia/java-latest.osm.pbf \
#   BBOX=107.45,-7.10,107.85,-6.75 \            # optional clip (Bandung) — keeps preprocessing fast
#   ./infra/osrm/prepare.sh
#
# Output: infra/osrm/data/{car,motorbike}/region.osrm*  (mounted read-only by docker-compose --profile routing)
# Then set OSRM_CAR_URL=http://osrm-car:5000 and OSRM_MOTORBIKE_URL=http://osrm-motorbike:5000 in .env.
# Re-run osrm-customize with --segment-speed-file to apply fleet-learned speeds without re-extracting.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
DATA="$HERE/data"
OSRM_IMAGE="${OSRM_IMAGE:-ghcr.io/project-osrm/osrm-backend:v5.27.1}"
OSMIUM_IMAGE="${OSMIUM_IMAGE:-stefda/osmium-tool:latest}"
PBF_URL="${OSM_PBF_URL:-https://download.geofabrik.de/asia/indonesia/java-latest.osm.pbf}"
mkdir -p "$DATA/src" "$DATA/car" "$DATA/motorbike"

if [ ! -f "$DATA/src/source.osm.pbf" ]; then
  echo "Downloading $PBF_URL"
  curl -fL --retry 3 -o "$DATA/src/source.osm.pbf" "$PBF_URL"
fi

INPUT="source.osm.pbf"
if [ -n "${BBOX:-}" ]; then
  echo "Clipping to bbox $BBOX"
  docker run --rm -v "$DATA/src:/data" "$OSMIUM_IMAGE" \
    osmium extract --overwrite -b "$BBOX" /data/source.osm.pbf -o /data/region.osm.pbf
  INPUT="region.osm.pbf"
fi

for PROFILE in car motorbike; do
  echo "=== $PROFILE ==="
  cp "$DATA/src/$INPUT" "$DATA/$PROFILE/region.osm.pbf"
  if [ "$PROFILE" = "motorbike" ]; then
    # the derived profile requires car.lua and lib/ from the image's profile directory
    docker run --rm -v "$DATA/$PROFILE:/data" -v "$HERE/motorbike.lua:/opt/motorbike.lua:ro" "$OSRM_IMAGE" \
      osrm-extract -p /opt/motorbike.lua /data/region.osm.pbf
  else
    docker run --rm -v "$DATA/$PROFILE:/data" "$OSRM_IMAGE" osrm-extract -p /opt/car.lua /data/region.osm.pbf
  fi
  docker run --rm -v "$DATA/$PROFILE:/data" "$OSRM_IMAGE" osrm-partition /data/region.osrm
  docker run --rm -v "$DATA/$PROFILE:/data" "$OSRM_IMAGE" osrm-customize /data/region.osrm
  rm -f "$DATA/$PROFILE/region.osm.pbf"
done
echo "Done. Start with: docker compose --profile routing up -d"
