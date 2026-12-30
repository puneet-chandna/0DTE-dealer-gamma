"""How often to ask a source for quotes once the market has closed.

Quotes don't move after the close, and they soon go bad. Asking again with every request kept the app
busy all night, so what a source said stands for a while.
"""

from datetime import timedelta

ANSWER_STANDS_SECONDS = 900
# A source that could not be reached may be back in a minute.
FAILURE_STANDS_SECONDS = 60
# A capture from this close to the end of the session is the best there will be until the next one.
FINAL_STRETCH = timedelta(minutes=30)
# An earlier capture is nearly as good, so a slow source gets this long before that one is shown.
CLOSED_WAIT_SECONDS = 1
