"""SSRF-safe HTTP GET (plan §6, §12).

Every hop: resolve DNS once, refuse any non-global IP, then connect to that exact IP
(Host header + TLS SNI keep the original name, so certs are still verified). This closes
the DNS-rebinding window between check and connect. Redirects are followed by hand.
"""
import ipaddress
import socket
from urllib.parse import urljoin, urlsplit, urlunsplit

import httpx

MAX_BYTES = 25 * 1024 * 1024
MAX_REDIRECTS = 5
TIMEOUT = httpx.Timeout(20.0, connect=10.0)
UA = "AMEERA/0.1 (+personal knowledge base)"


class Blocked(Exception):
    pass


def check_ip(ip_str: str) -> None:
    ip = ipaddress.ip_address(ip_str)
    if getattr(ip, "ipv4_mapped", None):
        ip = ip.ipv4_mapped
    # is_global is False for RFC1918, loopback, link-local (incl. 169.254.169.254 metadata), CGNAT, reserved...
    if not ip.is_global or ip.is_multicast:
        raise Blocked(f"adresse non publique refusée: {ip}")


def resolve(host: str, port: int) -> str:
    infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    ips = [i[4][0] for i in infos]
    if not ips:
        raise Blocked(f"DNS vide pour {host}")
    for ip in ips:  # refuse if ANY answer is internal
        check_ip(ip)
    return ips[0]


def safe_get(url: str, headers: dict | None = None) -> tuple[str, str, bytes]:
    """Returns (final_url, content_type, body). `headers` override the defaults (not Host)."""
    with httpx.Client(timeout=TIMEOUT, follow_redirects=False, trust_env=False) as client:
        for _ in range(MAX_REDIRECTS + 1):
            parts = urlsplit(url)
            if parts.scheme not in ("http", "https") or not parts.hostname:
                raise Blocked(f"schéma refusé: {parts.scheme}")
            port = parts.port or (443 if parts.scheme == "https" else 80)
            ip = resolve(parts.hostname, port)
            ip_host = f"[{ip}]" if ":" in ip else ip
            host_hdr = (f"[{parts.hostname}]" if ":" in parts.hostname else parts.hostname) + (f":{parts.port}" if parts.port else "")  # not netloc: it carries user:pw@
            pinned = urlunsplit((parts.scheme, f"{ip_host}:{port}", parts.path or "/", parts.query, ""))
            req = client.build_request(
                "GET", pinned,
                headers={"User-Agent": UA, "Accept": "text/html,application/pdf,*/*;q=0.5", **(headers or {}), "Host": host_hdr},
                extensions={"sni_hostname": parts.hostname},
            )
            resp = client.send(req, stream=True)
            try:
                if resp.is_redirect:
                    url = urljoin(url, resp.headers["location"])
                    continue
                resp.raise_for_status()
                body = bytearray()
                for chunk in resp.iter_bytes():
                    body += chunk
                    if len(body) > MAX_BYTES:
                        raise Blocked("réponse > 25 Mo")
                return url, resp.headers.get("content-type", ""), bytes(body)
            finally:
                resp.close()
    raise Blocked("trop de redirections")


if __name__ == "__main__":  # self-check: python ssrf.py
    for bad in ["127.0.0.1", "10.0.0.5", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "::ffff:10.0.0.1", "0.0.0.0"]:
        try:
            check_ip(bad)
            raise SystemExit(f"FAIL: {bad} accepted")
        except Blocked:
            pass
    check_ip("1.1.1.1")
    check_ip("2606:4700:4700::1111")
    for bad_url in ["file:///etc/passwd", "http://localhost/", "http://169.254.169.254/latest/meta-data/"]:
        try:
            safe_get(bad_url)
            raise SystemExit(f"FAIL: {bad_url} fetched")
        except Blocked:
            pass
    print("ssrf ok")
