#!/usr/bin/env sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
LAB_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
OUT_DIR="$LAB_DIR/.lab-data/opa"
SIGN_DIR="$OUT_DIR/signing"
OPA_IMAGE="${TOPIC09_OPA_IMAGE:-openpolicyagent/opa:1.21.3}"

mkdir -p "$OUT_DIR" "$SIGN_DIR"
umask 077

PRIV_KEY="$SIGN_DIR/bundle-sign-key.pem"
PUB_KEY="$SIGN_DIR/bundle-verify-pub.pem"

if [ ! -f "$PRIV_KEY" ] || [ ! -f "$PUB_KEY" ]; then
  openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt -out "$PRIV_KEY"
  openssl pkey -in "$PRIV_KEY" -pubout -out "$PUB_KEY"
  chmod 600 "$PRIV_KEY"
  chmod 644 "$PUB_KEY"
  printf 'Generated ES256 OPA bundle signing keypair in %s\n' "$SIGN_DIR"
fi

# Build signed v1 production policy bundle (excludes *_test.rego)
docker run --rm \
  -u "$(id -u):$(id -g)" \
  -v "$SCRIPT_DIR/policy:/work/policy:ro" \
  -v "$SIGN_DIR:/work/signing:ro" \
  -v "$OUT_DIR:/work/out" \
  "$OPA_IMAGE" build \
  --signing-key /work/signing/bundle-sign-key.pem \
  --signing-alg ES256 \
  --revision v1 \
  --ignore '*_test.rego' \
  -b /work/policy \
  -o /work/out/bundle-v1.tar.gz

# Build signed v2 misconfigured policy bundle (for S6 privilege-escalation + rollback drill)
docker run --rm \
  -u "$(id -u):$(id -g)" \
  -v "$SCRIPT_DIR/v2-misconfig:/work/v2:ro" \
  -v "$SIGN_DIR:/work/signing:ro" \
  -v "$OUT_DIR:/work/out" \
  "$OPA_IMAGE" build \
  --signing-key /work/signing/bundle-sign-key.pem \
  --signing-alg ES256 \
  --revision v2-misconfig \
  -b /work/v2 \
  -o /work/out/bundle-v2-misconfig.tar.gz

MODE="${1:-v1}"
if [ "$MODE" = "--activate" ]; then
  MODE="${2:-v1}"
fi

if [ "$MODE" = "v2" ]; then
  cp "$OUT_DIR/bundle-v2-misconfig.tar.gz" "$OUT_DIR/bundle.tar.gz"
  printf 'Active signed OPA bundle switched to v2-misconfig (S6 drill).\n'
else
  cp "$OUT_DIR/bundle-v1.tar.gz" "$OUT_DIR/bundle.tar.gz"
  printf 'Active signed OPA bundle set to v1.\n'
fi
