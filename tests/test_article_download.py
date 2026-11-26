import unittest
from unittest.mock import Mock, patch

from requests import Response

from backend.src.core import article


class ArticleDownloadTests(unittest.TestCase):
    def test_download_stops_at_byte_limit_and_closes_response(self):
        response = Mock(status_code=200, headers={"content-type": "text/html"})
        response.__enter__ = Mock(return_value=response)
        response.__exit__ = Mock(return_value=False)

        def chunks():
            yield b"abcdef"
            raise AssertionError("Read past the byte limit")

        response.iter_content.return_value = chunks()
        with patch.object(article, "_safe_host"), patch.object(article._ManualRedirectSession, "get", return_value=response) as get:
            result = article._safe_get("https://example.org/article", timeout=1, headers={}, max_bytes=4)
        self.assertEqual(result.content, b"abcd")
        self.assertTrue(get.call_args.kwargs["stream"])
        response.__exit__.assert_called_once()

    def test_checks_redirect_destination_before_downloading(self):
        response = Mock(status_code=302, headers={"location": "https://example.net/article"})
        response.__enter__ = Mock(return_value=response)
        response.__exit__ = Mock(return_value=False)
        with (patch.object(article, "_safe_host"),
              patch.object(article, "robots_allowed", side_effect=[True, False]) as allowed,
              patch.object(article._ManualRedirectSession, "get", return_value=response) as get):
            with self.assertRaisesRegex(ValueError, "robots.txt"):
                article.fetch_full_text("https://example.org/article")
        self.assertEqual(allowed.call_args.args, ("https://example.net/article",))
        get.assert_called_once()

    def test_requests_does_not_consume_redirect_body_internally(self):
        r = Response()
        r.status_code = 302
        r.headers["location"] = "https://example.net/article"
        r.raw = Mock()
        r.raw._original_response = None
        r.raw.read.side_effect = AssertionError("Read a redirect body")
        with article._ManualRedirectSession() as session:
            with patch("requests.adapters.HTTPAdapter.send", return_value=r):
                response = session.get("https://example.org/article", stream=True, allow_redirects=False)
        self.assertEqual(response.status_code, 302)
        r.raw.read.assert_not_called()

    def test_socket_failure_has_safe_error_message(self):
        with patch("socket.getaddrinfo", side_effect=OSError("internal diagnostic")):
            with self.assertRaisesRegex(ValueError, "сетевой адрес сайта") as raised:
                article._safe_host("https://example.org/article")
        self.assertNotIn("internal diagnostic", str(raised.exception))
