import os
import signal
import sys
import threading
import time
import webbrowser
from http.client import HTTPConnection

import uvicorn


def open_when_listening(port: int) -> None:
    for _ in range(80):
        conn = HTTPConnection("127.0.0.1", port, timeout=1)
        try:
            conn.request("GET", "/api/health")
            if b'"app":"speakroom"' in conn.getresponse().read():
                webbrowser.open(f"http://127.0.0.1:{port}")
                return
        except OSError:
            pass
        finally:
            conn.close()
        time.sleep(0.25)


if __name__ == "__main__":
    port = int(os.environ.get("SPEAKROOM_PORT", "8756"))
    if os.environ.get("SPEAKROOM_OPEN") == "1":
        threading.Thread(target=open_when_listening, args=(port,), daemon=True).start()
    # Uvicorn re-raises a captured signal after graceful shutdown. Let Python
    # release the ML libraries' multiprocessing resources on app termination.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    uvicorn.run(
        "app.server:app",
        host="127.0.0.1",
        port=port,
        proxy_headers=False,
        access_log=False,
    )
