#!/usr/bin/env python3
"""
Local HTTP + HTTPS development server for the WebXR Meadow app.
- Serves HTTP on http://localhost:8000 (works for Desktop & ADB port forwarding).
- Generates a self-signed TLS certificate (via Windows PowerShell + .NET) and
  serves HTTPS on https://<LAN-IP>:8443 so Meta Quest 3 can connect over Wi-Fi.
"""

import http.server
import json
import os
import socket
import ssl
import subprocess
import sys
import threading
from functools import partial
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
CERT_DIR = ROOT_DIR / ".certs"
CERT_FILE = CERT_DIR / "cert.pem"
KEY_FILE = CERT_DIR / "key.pem"

HTTP_PORT = 8000
HTTPS_PORT = 8443


def get_lan_ips() -> list[str]:
    ips = set()
    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None, socket.AF_INET):
            ip = info[4][0]
            if not ip.startswith("127."):
                ips.add(ip)
    except OSError:
        pass
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            ip = s.getsockname()[0]
            if not ip.startswith("127."):
                ips.add(ip)
    except OSError:
        pass
    return sorted(ips)


def _der_len(length: int) -> bytes:
    if length < 0x80:
        return bytes([length])
    raw = length.to_bytes((length.bit_length() + 7) // 8, "big")
    return bytes([0x80 | len(raw)]) + raw


def _der_tlv(tag: int, payload: bytes) -> bytes:
    return bytes([tag]) + _der_len(len(payload)) + payload


def _der_int(raw_be: bytes) -> bytes:
    # Ensure positive INTEGER in ASN.1 (prepend 0x00 if MSB is 1)
    stripped = raw_be.lstrip(b"\x00") or b"\x00"
    if stripped[0] & 0x80:
        stripped = b"\x00" + stripped
    return _der_tlv(0x02, stripped)


def _rsa_params_to_pkcs1_pem(params: dict[str, list[int]]) -> str:
    import base64

    def b(key: str) -> bytes:
        return bytes(params[key])

    version = _der_int(b"\x00")
    fields = [
        version,
        _der_int(b("Modulus")),
        _der_int(b("Exponent")),
        _der_int(b("D")),
        _der_int(b("P")),
        _der_int(b("Q")),
        _der_int(b("DP")),
        _der_int(b("DQ")),
        _der_int(b("InverseQ")),
    ]
    seq = _der_tlv(0x30, b"".join(fields))
    b64 = base64.encodebytes(seq).decode("ascii")
    return f"-----BEGIN RSA PRIVATE KEY-----\n{b64}-----END RSA PRIVATE KEY-----\n"


def ensure_self_signed_cert(lan_ips: list[str]) -> bool:
    if CERT_FILE.exists() and KEY_FILE.exists():
        return True

    if sys.platform != "win32":
        return False

    CERT_DIR.mkdir(parents=True, exist_ok=True)
    dns_names = ["localhost", "127.0.0.1", *lan_ips]
    dns_list_ps = ", ".join(f'"{name}"' for name in dns_names)

    ps_script = rf"""
$ErrorActionPreference = 'Stop'
$cert = New-SelfSignedCertificate `
    -DnsName @({dns_list_ps}) `
    -CertStoreLocation 'Cert:\CurrentUser\My' `
    -KeyExportPolicy Exportable `
    -KeyAlgorithm RSA `
    -KeyLength 2048 `
    -NotAfter (Get-Date).AddYears(2) `
    -FriendlyName 'WebXR Meadow Local Dev'

try {{
    $rsa = [System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($cert)
    $p = $rsa.ExportParameters($true)
    $certB64 = [Convert]::ToBase64String($cert.RawData, 'InsertLineBreaks')
    $out = @{{
        certB64 = $certB64
        params = @{{
            Modulus  = [int[]]$p.Modulus
            Exponent = [int[]]$p.Exponent
            D        = [int[]]$p.D
            P        = [int[]]$p.P
            Q        = [int[]]$p.Q
            DP       = [int[]]$p.DP
            DQ       = [int[]]$p.DQ
            InverseQ = [int[]]$p.InverseQ
        }}
    }}
    $out | ConvertTo-Json -Compress -Depth 4
}} finally {{
    Remove-Item -Path ("Cert:\CurrentUser\My\" + $cert.Thumbprint) -ErrorAction SilentlyContinue
}}
"""
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=20,
            check=True,
        )
        data = json.loads(proc.stdout.strip())
        cert_pem = (
            "-----BEGIN CERTIFICATE-----\n"
            + data["certB64"].replace("\r\n", "\n").strip()
            + "\n-----END CERTIFICATE-----\n"
        )
        key_pem = _rsa_params_to_pkcs1_pem(data["params"])
        CERT_FILE.write_text(cert_pem, encoding="ascii")
        KEY_FILE.write_text(key_pem, encoding="ascii")
        return True
    except Exception as exc:
        print(f"[HTTPS] Could not auto-generate self-signed cert: {exc}")
        return False


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "application/javascript; charset=utf-8",
        ".mjs": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".html": "text/html; charset=utf-8",
        ".json": "application/json; charset=utf-8",
    }

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, format: str, *args) -> None:
        # Keep console output clean
        if args and str(args[1]).startswith(("4", "5")):
            super().log_message(format, *args)


def main() -> None:
    handler = partial(QuietHandler, directory=str(ROOT_DIR))
    lan_ips = get_lan_ips()

    http_server = http.server.ThreadingHTTPServer(("0.0.0.0", HTTP_PORT), handler)
    threading.Thread(target=http_server.serve_forever, daemon=True).start()

    https_server = None
    if ensure_self_signed_cert(lan_ips):
        try:
            ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            ctx.load_cert_chain(certfile=str(CERT_FILE), keyfile=str(KEY_FILE))
            https_server = http.server.ThreadingHTTPServer(("0.0.0.0", HTTPS_PORT), handler)
            https_server.socket = ctx.wrap_socket(https_server.socket, server_side=True)
            threading.Thread(target=https_server.serve_forever, daemon=True).start()
        except Exception as exc:
            print(f"[HTTPS] Failed to start HTTPS server: {exc}")
            https_server = None

    print("=" * 64)
    print("  WebXR Поляна (3D Meadow) - Local Test Server")
    print("=" * 64)
    print(f"  Desktop (PC):     http://localhost:{HTTP_PORT}")
    if https_server:
        print(f"  HTTPS (Local):    https://localhost:{HTTPS_PORT}")
        for ip in lan_ips:
            print(f"  Meta Quest 3 LAN: https://{ip}:{HTTPS_PORT}")
        print("\n  Забележка за Quest 3: При първо отваряне по HTTPS приемете")
        print("  предупреждението за self-signed сертификат (Advanced -> Proceed).")
    else:
        print("  HTTPS не е активен; за Quest 3 ползвайте USB ADB:")
        print(f"    adb reverse tcp:{HTTP_PORT} tcp:{HTTP_PORT}")
        print(f"    и отворете http://localhost:{HTTP_PORT} в Quest Browser.")
    print("=" * 64)
    print("Натиснете Ctrl+C за спиране.\n")

    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        print("\nСпиране на сървъра...")
        http_server.shutdown()
        if https_server:
            https_server.shutdown()


if __name__ == "__main__":
    main()
