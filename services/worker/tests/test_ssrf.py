import socket

import httpx
import pytest

import ssrf
from ssrf import Blocked, check_ip, resolve, safe_get

BLOCKED = [
    "127.0.0.1", "127.1.2.3", "10.0.0.5", "172.16.0.1", "172.31.255.255", "192.168.1.1",
    "169.254.169.254", "169.254.0.1", "100.64.0.1", "0.0.0.0", "224.0.0.1", "240.0.0.1",
    "::1", "::", "fc00::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "::ffff:127.0.0.1", "::ffff:169.254.169.254",
]
ALLOWED = ["1.1.1.1", "8.8.8.8", "93.184.216.34", "2606:4700:4700::1111", "::ffff:8.8.8.8"]


@pytest.mark.parametrize("ip", BLOCKED)
def test_check_ip_blocks_non_public(ip):
    with pytest.raises(Blocked):
        check_ip(ip)


@pytest.mark.parametrize("ip", ALLOWED)
def test_check_ip_allows_public(ip):
    check_ip(ip)


@pytest.fixture
def dns(monkeypatch):
    """Fake resolver: dns({"host": ["ip", ...]}); literal IPs resolve to themselves; unknown names fail."""
    table: dict[str, list[str]] = {}

    def fake(host, port, type=0, **_):
        ips = table.get(host)
        if ips is None:
            try:
                socket.inet_pton(socket.AF_INET6 if ":" in host else socket.AF_INET, host)
                ips = [host]
            except OSError:
                raise socket.gaierror("unknown host")
        return [(socket.AF_INET6 if ":" in ip else socket.AF_INET, socket.SOCK_STREAM, 6, "",
                 (ip, port, 0, 0) if ":" in ip else (ip, port)) for ip in ips]

    monkeypatch.setattr(ssrf.socket, "getaddrinfo", fake)
    return table


@pytest.fixture
def transport(monkeypatch):
    """Route safe_get through httpx.MockTransport. Returns the list of requests seen; set .handler."""
    seen: list[httpx.Request] = []

    class State:
        requests = seen
        handler = staticmethod(lambda req: httpx.Response(200, text="ok", headers={"content-type": "text/plain"}))

    real = httpx.Client

    def factory(**kw):
        def h(req):
            seen.append(req)
            return State.handler(req)
        return real(transport=httpx.MockTransport(h), **kw)

    monkeypatch.setattr(ssrf.httpx, "Client", factory)
    return State


def test_resolve_refuses_if_any_answer_is_internal(dns):
    dns["mixed.test"] = ["1.1.1.1", "10.0.0.1"]
    with pytest.raises(Blocked):
        resolve("mixed.test", 80)


def test_resolve_empty_answer_blocked(monkeypatch):
    monkeypatch.setattr(ssrf.socket, "getaddrinfo", lambda *a, **k: [])
    with pytest.raises(Blocked):
        resolve("empty.test", 80)


def test_resolve_returns_first_public_ip(dns):
    dns["ok.test"] = ["1.1.1.1", "8.8.8.8"]
    assert resolve("ok.test", 443) == "1.1.1.1"


@pytest.mark.parametrize("url", [
    "file:///etc/passwd", "ftp://example.com/x", "gopher://example.com/", "javascript:alert(1)", "http:///nohost", "//example.com/x",
])
def test_non_http_schemes_and_missing_host_blocked(url, transport, dns):
    with pytest.raises(Blocked):
        safe_get(url)
    assert transport.requests == []


@pytest.mark.parametrize("url", [
    "http://127.0.0.1/", "http://localhost/", "http://10.1.2.3:8080/admin", "http://192.168.0.1/",
    "http://169.254.169.254/latest/meta-data/", "http://[::1]/", "http://[fd00::1]/", "http://[::ffff:10.0.0.1]/",
    "http://user:pw@127.0.0.1/", "http://example.com@127.0.0.1/",
])
def test_internal_targets_blocked_before_any_request(url, transport, dns):
    dns["localhost"] = ["127.0.0.1", "::1"]
    with pytest.raises(Blocked):
        safe_get(url)
    assert transport.requests == []


def test_hostname_resolving_to_private_ip_blocked(transport, dns):
    dns["evil.test"] = ["192.168.1.10"]
    with pytest.raises(Blocked):
        safe_get("https://evil.test/")
    assert transport.requests == []


def test_unresolvable_host_raises_not_connects(transport, dns):
    with pytest.raises(socket.gaierror):
        safe_get("http://nxdomain.test/")
    assert transport.requests == []


def test_success_pins_ip_keeps_host_header(transport, dns):
    dns["example.test"] = ["93.184.216.34"]
    url, ctype, body = safe_get("https://example.test/a/b?x=1", headers={"Accept": "application/json", "Host": "evil"})
    assert (url, ctype, body) == ("https://example.test/a/b?x=1", "text/plain", b"ok")
    req = transport.requests[0]
    assert req.url.host == "93.184.216.34" and req.url.port in (None, 443)  # httpx drops default ports
    assert req.url.path == "/a/b" and req.url.query == b"x=1"
    assert req.headers["host"] == "example.test"  # caller cannot override Host
    assert req.headers["accept"] == "application/json"
    assert req.headers["user-agent"] == ssrf.UA


def test_ipv6_pinned_with_brackets(transport, dns):
    dns["v6.test"] = ["2606:4700:4700::1111"]
    safe_get("http://v6.test/")
    assert transport.requests[0].url.host == "2606:4700:4700::1111"


def test_redirect_to_internal_ip_is_rechecked(transport, dns):
    dns["a.test"] = ["1.1.1.1"]
    transport.handler = lambda req: httpx.Response(302, headers={"location": "http://169.254.169.254/latest/meta-data/"})
    with pytest.raises(Blocked):
        safe_get("http://a.test/")
    assert len(transport.requests) == 1  # second hop never sent


def test_redirect_to_internal_hostname_is_rechecked(transport, dns):
    dns["a.test"], dns["internal.test"] = ["1.1.1.1"], ["10.0.0.9"]
    transport.handler = lambda req: httpx.Response(301, headers={"location": "https://internal.test/x"})
    with pytest.raises(Blocked):
        safe_get("http://a.test/")
    assert len(transport.requests) == 1


def test_redirect_to_bad_scheme_blocked(transport, dns):
    dns["a.test"] = ["1.1.1.1"]
    transport.handler = lambda req: httpx.Response(302, headers={"location": "file:///etc/passwd"})
    with pytest.raises(Blocked):
        safe_get("http://a.test/")


def test_relative_redirect_followed_to_final_url(transport, dns):
    dns["a.test"] = ["1.1.1.1"]

    def h(req):
        if req.url.path == "/old":
            return httpx.Response(302, headers={"location": "/new"})
        return httpx.Response(200, text="final")

    transport.handler = h
    url, _, body = safe_get("http://a.test/old")
    assert url == "http://a.test/new" and body == b"final"


def test_redirect_loop_is_capped(transport, dns):
    dns["a.test"] = ["1.1.1.1"]
    transport.handler = lambda req: httpx.Response(302, headers={"location": "/again"})
    with pytest.raises(Blocked, match="redirections"):
        safe_get("http://a.test/")
    assert len(transport.requests) == ssrf.MAX_REDIRECTS + 1


def test_oversized_body_blocked(transport, dns, monkeypatch):
    dns["a.test"] = ["1.1.1.1"]
    monkeypatch.setattr(ssrf, "MAX_BYTES", 10)
    transport.handler = lambda req: httpx.Response(200, content=b"x" * 100)
    with pytest.raises(Blocked):
        safe_get("http://a.test/")


def test_http_error_status_raises_with_response(transport, dns):
    dns["a.test"] = ["1.1.1.1"]
    transport.handler = lambda req: httpx.Response(404)
    with pytest.raises(httpx.HTTPStatusError) as ei:
        safe_get("http://a.test/")
    assert ei.value.response.status_code == 404


def test_userinfo_not_leaked_into_host_header(transport, dns):
    dns["a.test"] = ["1.1.1.1"]
    safe_get("http://user:secret@a.test/")
    assert "@" not in transport.requests[0].headers["host"]
    assert "secret" not in str(transport.requests[0].headers)
