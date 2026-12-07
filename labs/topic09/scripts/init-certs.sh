#!/usr/bin/env sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
LAB_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
CERT_DIR="$LAB_DIR/.lab-data/certs"
mkdir -p "$CERT_DIR"
umask 077

if [ ! -e "$CERT_DIR/lab-ca.pem" ] || [ ! -e "$CERT_DIR/lab-ca-key.pem" ]; then
  openssl req -x509 -newkey rsa:3072 -nodes \
    -keyout "$CERT_DIR/lab-ca-key.pem" \
    -out "$CERT_DIR/lab-ca.pem" \
    -days 365 -sha256 \
    -subj "/CN=Topic09 Disposable Local CA" \
    -addext "basicConstraints=critical,CA:TRUE" \
    -addext "keyUsage=critical,keyCertSign,cRLSign"
fi

if [ ! -e "$CERT_DIR/service.pem" ]; then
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
fi

if [ ! -e "$CERT_DIR/gateway-client.pem" ]; then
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
fi

# Envoy TLS 1.3 ingress server certificate (ECDSA P-256)
if [ ! -e "$CERT_DIR/envoy-tls.pem" ]; then
  openssl ecparam -name prime256v1 -genkey -noout -out "$CERT_DIR/envoy-tls-key.pem"
  openssl req -new -key "$CERT_DIR/envoy-tls-key.pem" \
    -out "$CERT_DIR/envoy-tls.csr" \
    -subj "/CN=topic09-envoy-tls13.local"
  cat > "$CERT_DIR/envoy-tls.ext" <<'EOF'
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=serverAuth
subjectAltName=DNS:envoy,DNS:localhost,IP:127.0.0.1
EOF
  openssl x509 -req -in "$CERT_DIR/envoy-tls.csr" \
    -CA "$CERT_DIR/lab-ca.pem" -CAkey "$CERT_DIR/lab-ca-key.pem" -CAcreateserial \
    -out "$CERT_DIR/envoy-tls.pem" -days 365 -sha256 -extfile "$CERT_DIR/envoy-tls.ext"
fi

# Client certificate for RFC 8705 cert-bound tokens (cnf.x5t#S256) via Envoy XFCC
if [ ! -e "$CERT_DIR/client-bound.pem" ]; then
  openssl ecparam -name prime256v1 -genkey -noout -out "$CERT_DIR/client-bound-key.pem"
  openssl req -new -key "$CERT_DIR/client-bound-key.pem" \
    -out "$CERT_DIR/client-bound.csr" \
    -subj "/CN=topic09-mtls-client"
  cat > "$CERT_DIR/client-bound.ext" <<'EOF'
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=clientAuth
subjectAltName=URI:spiffe://topic09.local/ns/research/sa/client-bound
EOF
  openssl x509 -req -in "$CERT_DIR/client-bound.csr" \
    -CA "$CERT_DIR/lab-ca.pem" -CAkey "$CERT_DIR/lab-ca-key.pem" -CAcreateserial \
    -out "$CERT_DIR/client-bound.pem" -days 365 -sha256 -extfile "$CERT_DIR/client-bound.ext"
fi

chmod 600 "$CERT_DIR"/*-key.pem
chmod 644 "$CERT_DIR"/*.pem 2>/dev/null || true
chmod 600 "$CERT_DIR"/*-key.pem
printf 'Lab certificates ready in %s\n' "$CERT_DIR"
