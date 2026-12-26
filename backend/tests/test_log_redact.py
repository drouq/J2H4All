"""The bot token must never reach the logs: httpx logs every request URL, and
Telegram's URLs contain it."""
import logging

import httpx

import app  # noqa: F401 - importing the package installs the filter

_FAKE = "123456789:" + "x" * 35


def _get(url):
    transport = httpx.MockTransport(lambda request: httpx.Response(200, json={}))
    with httpx.Client(transport=transport) as client:
        client.get(url)


def test_bot_token_is_masked_in_httpx_request_logs(caplog):
    with caplog.at_level(logging.INFO, logger="httpx"):
        _get(f"https://api.telegram.org/bot{_FAKE}/getUpdates?timeout=50")
    assert _FAKE not in caplog.text
    # Still logged, just masked: this also fails if httpx stops logging here at all.
    assert "/bot<redacted>/getUpdates" in caplog.text and "200 OK" in caplog.text


def test_other_request_logs_are_untouched(caplog):
    with caplog.at_level(logging.INFO, logger="httpx"):
        _get("https://example.com/v1/messages")
    assert "https://example.com/v1/messages" in caplog.text
