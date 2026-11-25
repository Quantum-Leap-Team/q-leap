"""Diagnostic probing must stop at access restrictions and preserve TLS checks."""

import json
import subprocess
import unittest
from unittest.mock import patch

from scripts import check_rss_network as diag


class NetworkDiagnosticsTests(unittest.TestCase):
    def test_denial_stops_variants_and_fallbacks(self):
        for status in (401, 403, 429, 503):
            with self.subTest(status=status), patch.object(diag, "probe", return_value={"http_code": status}) as probe:
                report = diag.check_source("cnews")
                self.assertEqual(len(report["attempts"]), 1)
                probe.assert_called_once()

    def test_timeout_checks_address_families_and_official_alternative(self):
        with patch.object(diag, "probe", side_effect=[
                {"curl_exit": 28}, {"http_code": 200}, {"curl_exit": 7}, {"http_code": 200}]) as probe:
            report = diag.check_source("cnews")
        self.assertEqual(len(report["attempts"]), 4)
        url = diag.RSS_FEEDS["cnews"]["url"]
        self.assertEqual(probe.call_args_list[1].args, (url, "ipv4"))
        self.assertEqual(probe.call_args_list[2].args, (url, "ipv6"))
        self.assertEqual(probe.call_args_list[3].args, (diag.RSS_FEEDS["cnews"]["alt"][0],))

    def test_probe_keeps_tls_validation_and_does_not_log_sensitive_metrics(self):
        result = subprocess.CompletedProcess([], 28, stdout=json.dumps({
            "http_code": 0, "time_total": 12, "proxy_url": "https://secret@proxy", "errormsg": "secret"}),
            stderr="secret")
        with patch.object(diag.subprocess, "run", return_value=result) as run:
            report = diag.probe(diag.RSS_FEEDS["ria"]["url"], "ipv4")
        command = run.call_args.args[0]
        self.assertNotIn("--insecure", command)
        self.assertIn("--ipv4", command)
        self.assertEqual(report["curl_exit"], 28)
        self.assertNotIn("secret", json.dumps(report))
