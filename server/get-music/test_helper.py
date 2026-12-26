"""python3 server/get-music/test_helper.py: the helper against stand-ins for slskd and Navidrome."""
import json
import os
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

downloads = tempfile.mkdtemp()
music = tempfile.mkdtemp()
REMOTE = '@@x\\Music\\Some Album\\Band - Song.flac'
RESPONSES = [{'username': 'peer one', 'hasFreeUploadSlot': True, 'uploadSpeed': 10, 'files': [
    {'filename': '@@x\\Music\\Band - Song.mp3', 'size': 3, 'bitRate': 320},
    {'filename': REMOTE, 'size': 5},
    {'filename': '@@x\\Music\\Band - Song (Live).flac', 'size': 9},
    {'filename': '@@x\\Music\\Other.flac', 'size': 9},
    {'filename': '@@x\\Music\\Band - Song.exe', 'size': 9},
]}]


asked = {}  # what the last search sent, and whether it was stopped


class Fake(BaseHTTPRequestHandler):
    def answer(self, body):
        data = json.dumps(body).encode()
        self.send_response(200)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass

    def complete(self):
        return asked['searchText'] != 'song band' or asked.get('stopped', False)

    def do_PUT(self):
        asked['stopped'] = True
        self.answer({})

    def do_GET(self):
        if self.path.endswith('/responses'):
            self.answer(RESPONSES if self.complete() else [])
        elif '/searches/' in self.path:
            self.answer({'isComplete': self.complete()})
        else:
            self.answer({'directories': [{'files': [{'filename': REMOTE, 'state': 'Completed, Succeeded'}]}]})

    def do_POST(self):
        body = self.rfile.read(int(self.headers['Content-Length']))
        if self.path.startswith('/rest/'):
            ok = b't=good' in body
            return self.answer({'subsonic-response': {'status': 'ok' if ok else 'failed'}})
        if self.path.endswith('/searches'):
            asked.clear()
            asked.update(json.loads(body))
        if '/transfers/' in self.path:
            with open(os.path.join(downloads, 'Band - Song.flac'), 'wb') as f:
                f.write(b'12345')
        self.answer({})


def serve(handler):
    server = ThreadingHTTPServer(('127.0.0.1', 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return f'http://127.0.0.1:{server.server_port}'


fake = serve(Fake)
os.environ.update(SYNC_DIR=tempfile.mkdtemp(), ALLOWED_USERS='ann', SLSKD_URL=fake, SLSKD_API_KEY='k', NAVIDROME_URL=fake, DOWNLOADS_DIR=downloads, MUSIC_DIR=music)
import helper  # noqa: E402  (reads the environment above)

helper.Handler.log_message = Fake.log_message
base = serve(helper.Handler)


def post(path, **form):
    form = {'u': 'ann', 't': 'good', **form}
    with urllib.request.urlopen(base + path, urllib.parse.urlencode(form).encode()) as r:
        return json.load(r)


try:
    post('/search', q='band song', t='bad')
    raise AssertionError('a wrong login got in')
except urllib.error.HTTPError as e:
    assert e.code == 401
for _ in range(helper.MAX_FAILS):
    try:
        post('/search', q='x', t='bad')
    except urllib.error.HTTPError as e:
        last = e.code
assert last == 429, 'guessing is not slowed down'
helper.fails.clear()

results = post('/search', q='band song')['results']
assert [(r['name'], r['ext']) for r in results] == [
    ('Band - Song', 'flac'), ('Band - Song', 'mp3'), ('Band - Song (Live)', 'flac')], results
assert asked['searchTimeout'] == 8000, 'slskd reads milliseconds'
assert 'stopped' not in asked
helper.SEARCH_SECONDS = 1
assert post('/search', q='song band')['results'], 'a search that goes on is stopped and read'
assert asked['stopped']
job = post('/download', id=results[0]['id'])['job']
for _ in range(20):
    time.sleep(1)
    if post('/status', job=job)['state'] != 'downloading':
        break
assert post('/status', job=job)['state'] == 'done'
assert os.path.exists(os.path.join(music, 'Some Album', 'Band - Song.flac'))
assert helper.parts('..\\..\\etc/passwd') == ['etc', 'passwd']
assert post('/sync', device='phone0001', data='{"a":1}')['others'] == []
assert post('/sync', device='laptop001', data='{"b":2}')['others'] == [{'a': 1}]
assert post('/sync', u='bob', device='bobphone1', data='{}')['others'] == [], 'another user sees nothing'
for path, form in (('/search', {'u': 'bob', 'q': 'x'}), ('/sync', {'device': '../../etc', 'data': '{}'}),
                   ('/sync', {'device': 'phone0001', 'data': '{}', 'apiKey': 'k'})):
    try:
        post(path, **form)
        raise AssertionError(f'{path} {form} was allowed')
    except urllib.error.HTTPError as e:
        assert e.code in (403, 502), e.code
print('get-music helper: ok')
