"""Keep the Telegram bot token out of the logs.

Telegram puts the token in the URL path, and httpx logs the full URL of every request
at INFO. So with INFO logging on, each poll and each message wrote the bot's password
to the host's log. The rest of httpx's request lines are useful, so the token is
masked rather than the logger silenced.

Installed from `app/__init__.py`, so every entry point (web, poller, jobs) gets it
without having to remember to.
"""

import logging
import re

_TOKEN = re.compile(r"/bot\d+:[A-Za-z0-9_-]+")


class RedactBotToken(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        message = record.getMessage()
        if _TOKEN.search(message):
            record.msg, record.args = _TOKEN.sub("/bot<redacted>", message), ()
        return True


def install() -> None:
    # On the logger, not a handler: it applies whichever handlers the host adds.
    logger = logging.getLogger("httpx")
    if not any(isinstance(f, RedactBotToken) for f in logger.filters):
        logger.addFilter(RedactBotToken())
