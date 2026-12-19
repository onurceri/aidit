"""Take README screenshots of every aidit page.

Run against the demo instance so no real configs end up in the repo:

    scripts/demo/run.sh 4511 &
    python3 scripts/take-screenshots.py            # AIDIT_URL=http://127.0.0.1:4511

Only loopback URLs are accepted, and the demo server is verified by finding the
synthetic demo marker from scripts/demo/seed.mjs under its scanned HOME before a
browser is opened. This prevents capturing real configs when the port is busy.
"""

import ipaddress
import json
import os
import sys
from pathlib import Path
from urllib.error import URLError
from urllib.parse import urlparse
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

BASE = os.environ.get("AIDIT_URL", "http://127.0.0.1:4511").rstrip("/")
OUT = Path(__file__).resolve().parent.parent / "docs" / "screenshots"

# Keep in sync with DEMO_MARKER in scripts/demo/seed.mjs.
DEMO_MARKER = "aidit-demo-sentinel-9b6f3c2a7d4e8f10"

DIFF_SOURCE_PREFIX = "cursor-global-mcp::"
DIFF_TARGET_PREFIX = "claude-code-user-mcp::"


def die(message):
    print(f"take-screenshots: {message}", file=sys.stderr)
    raise SystemExit(1)


def validate_loopback(url):
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        die(f"AIDIT_URL must use http or https: {url}")
    if not parsed.hostname:
        die(f"AIDIT_URL has no hostname: {url}")
    if parsed.username or parsed.password:
        die("AIDIT_URL must not include credentials")
    if parsed.query or parsed.fragment:
        die("AIDIT_URL must not include a query string or fragment")

    host = parsed.hostname.lower()
    if host != "localhost":
        try:
            if not ipaddress.ip_address(host).is_loopback:
                die(f"AIDIT_URL must point to loopback (127.0.0.1 or ::1): {url}")
        except ValueError:
            die(f"AIDIT_URL must point to loopback (127.0.0.1 or ::1): {url}")
    return url.rstrip("/")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def verify_demo(base):
    try:
        request = Request(f"{base}/api/scan", headers={"Accept": "application/json"})
        with build_opener(ProxyHandler({}), NoRedirect()).open(request, timeout=10) as response:
            if response.status != 200:
                die(f"demo verification failed: /api/scan returned HTTP {response.status}")
            scan = json.load(response)
    except (URLError, OSError, json.JSONDecodeError) as err:
        die(
            f"cannot verify demo server at {base}: {err}. "
            "Start scripts/demo/run.sh and make sure the port is free."
        )

    if not isinstance(scan, dict):
        die("demo verification failed: /api/scan did not return a scan object")

    home = scan.get("homeDir")
    if not isinstance(home, str) or not home:
        die("demo verification failed: scan result has no homeDir")

    if not any(
        config.get("pathEntryId") == "claude-code-user-mcp"
        and config.get("absolutePath") == os.path.join(home, ".claude.json")
        and (config.get("parsed") or {}).get("__aiditDemoMarker") == DEMO_MARKER
        for agent in scan.get("agents", [])
        for config in agent.get("configs", [])
    ):
        die(
            "demo verification failed: synthetic demo marker not found under the scanned "
            f"HOME ({home}). Refusing to screenshot in case another aidit instance is on "
            f"{base}."
        )


def select_by_prefix(select, prefix):
    values = select.locator("option").evaluate_all(
        "options => options.map(option => option.value)"
    )
    matches = [value for value in values if value.startswith(prefix)]
    if len(matches) != 1:
        raise RuntimeError(
            f"expected exactly one DiffSync option starting with {prefix!r}, found {matches!r}"
        )
    select.select_option(value=matches[0])


def prepare_diff(page):
    selects = page.locator("select")
    if selects.count() < 2:
        raise RuntimeError("DiffSync source/target dropdowns not found")
    select_by_prefix(selects.nth(0), DIFF_SOURCE_PREFIX)
    select_by_prefix(selects.nth(1), DIFF_TARGET_PREFIX)


PAGES = [
    ("overview", "/", None),
    ("mcp", "/mcp/claude-code", None),
    ("skills", "/skills", None),
    ("tools", "/tools", None),
    ("diff", "/diff", prepare_diff),
    ("settings", "/settings", None),
    ("paths", "/settings/paths", None),
]

BASE = validate_loopback(BASE)
verify_demo(BASE)
OUT.mkdir(parents=True, exist_ok=True)

from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    try:
        browser = p.chromium.launch(headless=True)
    except Exception:
        # Bundled browser missing or out of date: fall back to installed Chrome.
        browser = p.chromium.launch(headless=True, channel="chrome")
    ctx = browser.new_context(
        viewport={"width": 1440, "height": 900},
        device_scale_factor=2,
        color_scheme="dark",
    )
    page = ctx.new_page()

    for slug, path, prepare in PAGES:
        page.goto(f"{BASE}{path}", wait_until="networkidle", timeout=15000)
        if prepare:
            prepare(page)
        page.wait_for_timeout(800)
        out_path = OUT / f"{slug}.png"
        page.screenshot(path=str(out_path), full_page=False)
        print(f"saved {out_path}")

    browser.close()
