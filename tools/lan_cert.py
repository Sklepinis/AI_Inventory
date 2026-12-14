"""Phone access on the same Wi-Fi: keeps the local HTTPS certificate valid for this PC's current addresses.

Run by start.bat before the app starts. When the PC's network address is not in the certificate yet (new
Wi-Fi, new address from the router) or it expires within 30 days, a new certificate is issued with the
local certificate authority in certs/ (the one the phone already trusts), keeping every earlier address.
It also writes certs/lan.json with the phone address(es) for the "Open on phone" QR code.

Exit code 0 = unchanged, 3 = renewed (the web server must reload), 1 = error.
Uses only the standard library and openssl (shipped with Git for Windows).
"""

import ipaddress
import json
import re
import shutil
import socket
import subprocess
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

CERTS = Path(__file__).resolve().parent.parent / "certs"
SKIP_ADAPTERS = re.compile(r"vEthernet|WSL|Hyper-V|Docker|VirtualBox|VMware|Bluetooth|Loopback", re.I)


def openssl() -> str:
    for p in (shutil.which("openssl"), r"C:\Program Files\Git\usr\bin\openssl.exe",
              r"C:\Program Files\Git\mingw64\bin\openssl.exe"):
        if p and Path(p).exists():
            return p
    sys.exit("openssl not found (install Git for Windows)")


def lan_ips() -> list[str]:
    """Private IPv4 addresses of real network adapters (Wi-Fi, Ethernet, hotspot)."""
    ips: list[str] = []
    if sys.platform == "win32":
        out = subprocess.run(["ipconfig"], capture_output=True, text=True, errors="ignore").stdout
        adapter = ""
        for line in out.splitlines():
            if line and not line.startswith(" "):
                adapter = line
            m = re.search(r"IPv4[^:]*:\s*([\d.]+)", line)
            if m and not SKIP_ADAPTERS.search(adapter):
                ips.append(m.group(1))
    else:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.connect(("10.255.255.255", 1))
            ips.append(s.getsockname()[0])
        except OSError:
            pass
        finally:
            s.close()
    return [ip for ip in dict.fromkeys(ips) if ipaddress.ip_address(ip).is_private and not ip.startswith("127.")]


def current() -> tuple[set[str], set[str], datetime | None]:
    """(IP addresses, DNS names, expiry) of the certificate in use."""
    cert = CERTS / "fullchain.pem"
    if not cert.exists():
        return set(), set(), None
    out = subprocess.run([openssl(), "x509", "-in", str(cert), "-noout", "-ext", "subjectAltName", "-enddate"],
                         capture_output=True, text=True).stdout
    ips = set(re.findall(r"IP Address:([\d.]+)", out))
    dns = set(re.findall(r"DNS:([^,\s]+)", out))
    end = re.search(r"notAfter=(.+)", out)
    expiry = datetime.strptime(end.group(1).strip(), "%b %d %H:%M:%S %Y %Z").replace(tzinfo=UTC) if end else None
    return ips, dns, expiry


def renew(ips: set[str], dns: set[str]):
    ssl = openssl()
    san = ",".join([f"DNS:{d}" for d in sorted(dns)] + [f"IP:{i}" for i in sorted(ips, key=ipaddress.ip_address)])
    (CERTS / "ext.cnf").write_text(
        f"subjectAltName={san}\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n"
        "keyUsage=digitalSignature,keyEncipherment\n", encoding="ascii")
    csr = CERTS / "server.csr"
    if not csr.exists():
        subprocess.run([ssl, "req", "-new", "-key", str(CERTS / "privkey.pem"), "-subj", "/CN=inventorius.local",
                        "-out", str(csr)], check=True, capture_output=True)
    server = CERTS / "server.crt"
    subprocess.run([ssl, "x509", "-req", "-in", str(csr), "-CA", str(CERTS / "ca.crt"), "-CAkey", str(CERTS / "ca.key"),
                    "-CAcreateserial", "-out", str(server), "-days", "825", "-sha256",
                    "-extfile", str(CERTS / "ext.cnf")], check=True, capture_output=True)
    (CERTS / "fullchain.pem").write_text(server.read_text() + (CERTS / "ca.crt").read_text(), encoding="ascii")


def main() -> int:
    if not (CERTS / "ca.key").exists():
        print("No local certificate authority in certs/ - phone access needs it (see README).")
        return 1
    ips_now = lan_ips()
    host = socket.gethostname().lower() + ".local"
    have_ips, have_dns, expiry = current()
    want_ips = have_ips | set(ips_now) | {"127.0.0.1"}
    want_dns = have_dns | {"localhost", host}
    soon = expiry is None or expiry < datetime.now(UTC) + timedelta(days=30)
    changed = soon or not want_ips <= have_ips or not want_dns <= have_dns
    if changed:
        renew(want_ips, want_dns)
    (CERTS / "lan.json").write_text(json.dumps({
        "urls": [f"https://{ip}" for ip in ips_now], "name": f"https://{host}",
        "updated": datetime.now(UTC).isoformat(timespec="seconds"),
    }), encoding="utf-8")
    phone = ", ".join(f"https://{ip}" for ip in ips_now) or "(no Wi-Fi/Ethernet address found)"
    print(("Certificate renewed for: " if changed else "Certificate is valid for: ") + phone)
    return 3 if changed else 0


if __name__ == "__main__":
    sys.exit(main())
