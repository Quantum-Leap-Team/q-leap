"""Read-only RSS diagnostics; run inside the affected backend container.

    docker exec -i alpha_news_analytics python -u - < scripts/check_rss_network.py

Prints JSON to stdout. Does not change feed settings, caches, DNS, or TLS checks.
Uses only official RSS URLs and stops checking a source after an access denial.
"""

from __future__ import annotations

import json
import os
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import feedparser

from backend.src.news.rss_parser import HEADERS, RSS_FEEDS


def probe(url: str, family: str = "default") -> dict:
    """curl preserves hostname/SNI and certificate checks in all address families."""
    with tempfile.TemporaryDirectory(prefix="qleap-rss-") as folder:
        body = Path(folder) / "response"
        command = ["curl", "--disable", "--silent", "--show-error", "--location", "--max-redirs", "3",
                   "--proto", "=https", "--proto-redir", "=https", "--connect-timeout", "5",
                   "--max-time", "12", "--max-filesize", "2097152",
                   "--output", str(body), "--write-out", "%{json}"]
        for key, value in HEADERS.items():
            command.extend(["--header", f"{key}: {value}"])
        if family != "default":
            command.append("--ipv4" if family == "ipv4" else "--ipv6")
        command.append(url)
        try:
            result = subprocess.run(command, capture_output=True, text=True, timeout=15, check=False)
        except (OSError, subprocess.TimeoutExpired) as exc:
            return {"url": url, "family": family, "error": type(exc).__name__}
        try:
            metrics = json.loads(result.stdout)
        except ValueError:
            metrics = {}
        # Whitelist fields: never print proxy URLs, headers, response bodies or env values.
        report = {"url": url, "family": family, "curl_exit": result.returncode,
                  **{k: metrics[k] for k in ("http_code", "remote_ip", "time_namelookup",
                                            "time_connect", "time_appconnect", "time_starttransfer",
                                            "time_total", "ssl_verify_result") if k in metrics}}
        if result.returncode == 0 and metrics.get("http_code") == 200 and body.exists():
            report["entries"] = len(feedparser.parse(body.read_bytes()).entries)
        return report


def check_source(source_id: str) -> dict:
    config = RSS_FEEDS[source_id]
    attempts = []
    for url in [config["url"], *config.get("alt", [])]:
        default = probe(url)
        attempts.append(default)
        if default.get("http_code") in (401, 403, 429) or default.get("http_code") == 503:
            break
        if default.get("curl_exit") in (5, 6, 7, 28, 35):
            for family in ("ipv4", "ipv6"):
                result = probe(url, family)
                attempts.append(result)
                if result.get("http_code") in (401, 403, 429, 503):
                    return {"source": source_id, "attempts": attempts}
    return {"source": source_id, "attempts": attempts}


def main() -> None:
    # Presence only: proxy addresses can contain credentials.
    proxies = {key: bool(os.environ.get(key)) for key in
               ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY",
                "http_proxy", "https_proxy", "all_proxy", "no_proxy")}
    with ThreadPoolExecutor(max_workers=3) as pool:
        reports = list(pool.map(check_source, ("ria", "rbc_news", "cnews")))
    print(json.dumps({"proxy_env_present": proxies, "sources": reports}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
