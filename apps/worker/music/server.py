"""Private Unix socket shared only with Next. No listening TCP port."""
import json
import os
import socketserver
import threading
import time
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import unquote

from jobs import Queue
from providers import ACCOUNT, Problem, require


class Handler(BaseHTTPRequestHandler):
    timeout = 90

    def log_message(self, *args):
        pass

    def do_POST(self):
        try:
            account = self.headers['X-Account']
            require(ACCOUNT.fullmatch(account))
            size = int(self.headers['Content-Length'])
            if self.path == '/upload':
                data = self.server.jobs.upload(account, unquote(self.headers['X-Music-Name']),
                                               size, self.rfile, self.headers.get('X-Music-Metadata'))
            else:
                require(self.path == '/jobs' and 0 < size <= 131072)
                body = json.loads(self.rfile.read(size))
                require(isinstance(body, dict))
                data = self.server.jobs.request(account, body)
            code = 200
        except Problem as error:
            code, data = 422, {'error': str(error)}
        except (TypeError, KeyError, ValueError, AttributeError):
            code, data = 400, {'error': 'Solicitud no válida'}
        except Exception:
            code, data = 503, {'error': 'Comprueba el estado del importador'}
        result = json.dumps(data).encode()
        self.send_response(code)
        self.send_header('Content-Length', str(len(result)))
        self.end_headers()
        self.wfile.write(result)


class Server(socketserver.ThreadingUnixStreamServer):
    slots = threading.BoundedSemaphore(6)
    daemon_threads = True

    def process_request(self, *args):
        self.slots.acquire()
        super().process_request(*args)

    def process_request_thread(self, *args):
        try:
            super().process_request_thread(*args)
        finally:
            self.slots.release()


def consume(queue):
    while True:
        try:
            if not queue.run():
                time.sleep(1)
        except Exception:
            print('[music] Queue unavailable', flush=True)
            time.sleep(15)


def index(queue):
    while True:
        try:
            queue.refresh()
            time.sleep(900)
        except Exception:
            print('[music] Check source manifest and library permissions', flush=True)
            time.sleep(60)


if __name__ == '__main__':
    os.umask(0o027)
    reserve = int(os.environ.get('MUSIC_RESERVE_GIB', 50))
    require(reserve >= 1 and os.getuid() != 0)
    queue = Queue(Path('/media/music'), os.environ['MUSIC_VOLUME_ID'], reserve * 1024**3)
    socket = Path(os.environ['MUSIC_SOCKET'])
    socket.unlink(missing_ok=True)
    with Server(str(socket), Handler) as server:
        socket.chmod(0o600)
        server.jobs = queue
        for task in (index, consume, consume):
            threading.Thread(target=task, args=(queue,), daemon=True).start()
        print('[music] Importer ready', flush=True)
        server.serve_forever()
