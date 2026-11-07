#!/usr/bin/env sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
LAB_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
CERT_DIR="$LAB_DIR/.lab-data/certs"
mkdir -p "$CERT_DIR"
umask 077
if [ -e "$CERT_DIR/lab-ca.pem" ] || [ -e "$CERT_DIR/lab-ca-key.pem" ]; then
  printf 'A lab CA already exists in %s; keeping the existing key pair.\n' "$CERT_DIR"
  exit 0
fi

openssl req -x509 -newkey rsa:3072 -nodes \
  -keyout "$CERT_DIR/lab-ca-key.pem" \
  -out "$CERT_DIR/lab-ca.pem" \
  -days 365 -sha256 \
  -subj "/CN=Topic09 Disposable Local CA" \
  -addext "basicConstraints=critical,CA:TRUE" \
  -addext "keyUsage=critical,keyCertSign,cRLSign"

openssl req -newkey rsa:3072 -nodes \
  -keyout "$CERT_DIR/service-key.pem" \
  -out "$CERT_DIR/service.csr" \
  -subj "/CN=topic09-workload.local"
cat > "$CERT_DIR/service.ext" <<'EOF'
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=DNS:service-a,DNS:service-b,IP:127.0.0.1
EOF
openssl x509 -req -in "$CERT_DIR/service.csr" \
  -CA "$CERT_DIR/lab-ca.pem" -CAkey "$CERT_DIR/lab-ca-key.pem" -CAcreateserial \
  -out "$CERT_DIR/service.pem" -days 365 -sha256 -extfile "$CERT_DIR/service.ext"

openssl req -newkey rsa:3072 -nodes \
  -keyout "$CERT_DIR/gateway-client-key.pem" \
  -out "$CERT_DIR/gateway-client.csr" \
  -subj "/CN=topic09-envoy-gateway"
cat > "$CERT_DIR/gateway-client.ext" <<'EOF'
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=clientAuth
subjectAltName=URI:spiffe://topic09.local/ns/research/sa/envoy-gateway
EOF
openssl x509 -req -in "$CERT_DIR/gateway-client.csr" \
  -CA "$CERT_DIR/lab-ca.pem" -CAkey "$CERT_DIR/lab-ca-key.pem" -CAcreateserial \
  -out "$CERT_DIR/gateway-client.pem" -days 365 -sha256 -extfile "$CERT_DIR/gateway-client.ext"

chmod 600 "$CERT_DIR"/*-key.pem
printf 'Created disposable certificates in %s\n' "$CERT_DIR"
printf 'The CA and workload private keys are ignored by git. Do not reuse them outside this lab.\n'
