"""The Resonus helper, beside your music server: gets missing music and syncs devices.

It searches slskd and puts the download in your library, and keeps what each of
your devices learned so the others can read it. A listener signs in with their
normal Navidrome login; the slskd key stays here.
"""
import hashlib
import json
import os
import re
import shutil
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SLSKD_URL = os.environ.get('SLSKD_URL', '').rstrip('/')
SLSKD_API_KEY = os.environ.get('SLSKD_API_KEY', '')
NAVIDROME_URL = os.environ.get('NAVIDROME_URL', '').rstrip('/')
DOWNLOADS = os.environ.get('DOWNLOADS_DIR', '/downloads')
MUSIC = os.environ.get('MUSIC_DIR', '/music')
# Comma-separated Navidrome names; empty lets everyone with a login download.
ALLOWED = {u.strip().lower() for u in os.environ.get('ALLOWED_USERS', '').split(',') if u.strip()}
PORT = int(os.environ.get('PORT', '8765'))
SYNC_DIR = os.environ.get('SYNC_DIR', '/data')
MAX_SYNC = 4 * 1024 * 1024
MAX_DEVICES = 10

AUDIO = ('flac', 'mp3', 'm4a', 'opus', 'ogg')
MAX_RESULTS = 8
WAIT_SECONDS = 1800
# slskd ends a search this long after its last answer. Its docs say seconds, but
# it hands the number to a library that reads milliseconds.
SEARCH_TIMEOUT_MS = 8000
# A popular search keeps getting answers, so it is stopped after this long.
SEARCH_SECONDS = 20
# A login that keeps failing waits, and nobody can pile up work without end.
MAX_FAILS = 10
FAIL_WINDOW = 300
MAX_RUNNING = 5
MAX_KEPT = 500

found = {}  # id -> candidate, only what a search here returned can be downloaded
jobs = {}  # id -> {'state': ..., 'name': ...}
fails = {}  # address -> times of its failed logins
searching = threading.BoundedSemaphore(2)


def keep(store, key, value):
    store[key] = value
    while len(store) > MAX_KEPT:
        store.pop(next(iter(store)), None)


def blocked(address):
    fails[address] = [t for t in fails.get(address, []) if t > time.time() - FAIL_WINDOW]
    return len(fails[address]) >= MAX_FAILS


def call(url, data=None, headers=None, method=None):
    request = urllib.request.Request(url, data=data, headers=headers or {}, method=method)
    with urllib.request.urlopen(request, timeout=30) as answer:
        body = answer.read()
    return json.loads(body) if body else None


def slskd(path, body=None, method=None):
    headers = {'X-API-Key': SLSKD_API_KEY, 'Content-Type': 'application/json'}
    return call(f'{SLSKD_URL}/api/v0{path}', None if body is None else json.dumps(body).encode(), headers, method)


def navidrome(view, login):
    answer = call(f'{NAVIDROME_URL}/rest/{view}', urllib.parse.urlencode(login).encode())
    return answer['subsonic-response']


def signed_in(login):
    """The login is good if Navidrome says so."""
    try:
        if navidrome('ping.view', login).get('status') != 'ok':
            return False
    except (OSError, ValueError, KeyError):
        return False
    return True


def may_download(login):
    return not ALLOWED or login.get('u', '').lower() in ALLOWED


def sync(user, device, data):
    """Keeps this device's copy and returns what the others left. Nothing is merged here."""
    if not re.fullmatch(r'[a-z0-9]{8,40}', device):
        raise ValueError('bad device')
    json.loads(data)  # only ever hand back JSON
    folder = os.path.join(SYNC_DIR, hashlib.sha256(user.lower().encode()).hexdigest())
    os.makedirs(folder, exist_ok=True)
    mine = os.path.join(folder, f'{device}.json')
    with open(f'{mine}.tmp', 'w') as f:
        f.write(data)
    os.replace(f'{mine}.tmp', mine)
    files = [os.path.join(folder, n) for n in os.listdir(folder) if n.endswith('.json')]
    files.sort(key=os.path.getmtime, reverse=True)
    for old in files[MAX_DEVICES:]:
        os.remove(old)
    others = []
    for path in files[:MAX_DEVICES]:
        if path != mine:
            with open(path) as f:
                others.append(json.load(f))
    return others


def parts(remote):
    """A peer's path, which is Windows-style, as safe names."""
    return [p for p in re.split(r'[\\/]', remote) if p not in ('', '.', '..')]


def rank(responses, query):
    """Best first: every word in the path, lossless, then a free slot and speed."""
    words = re.findall(r'\w+', query.lower())
    ranked = []
    for response in responses:
        for f in response.get('files', []):
            names = parts(f.get('filename', ''))
            if not names:
                continue
            ext = names[-1].rsplit('.', 1)[-1].lower()
            path = ' '.join(names).lower()
            if ext not in AUDIO or not all(w in path for w in words):
                continue
            bitrate = f.get('bitRate') or 0
            if ext != 'flac' and bitrate and bitrate < 192:
                continue
            # A remix or live take only when asked for.
            odd = any(w in names[-1].lower() and w not in words for w in ('remix', 'live', 'karaoke', 'instrumental'))
            score = (not odd, ext == 'flac', bool(response.get('hasFreeUploadSlot')),
                     min(bitrate, 320), response.get('uploadSpeed') or 0)
            ranked.append((score, {
                'name': names[-1].rsplit('.', 1)[0],
                'folder': names[-2] if len(names) > 1 else '',
                'ext': ext,
                'bitRate': bitrate or None,
                'size': f.get('size', 0),
                'length': f.get('length'),
                'username': response.get('username', ''),
                'filename': f['filename'],
            }))
    ranked.sort(key=lambda r: r[0], reverse=True)
    out, seen = [], set()
    for _, c in ranked:
        key = (c['name'].lower(), c['ext'])
        if key not in seen:
            seen.add(key)
            out.append(c)
    return out[:MAX_RESULTS]


def finished(search_id, seconds):
    for _ in range(seconds):
        time.sleep(1)
        if slskd(f'/searches/{search_id}').get('isComplete'):
            return True
    return False


def search(query):
    wanted = str(uuid.uuid4())
    slskd('/searches', {'id': wanted, 'searchText': query, 'searchTimeout': SEARCH_TIMEOUT_MS})
    if not finished(wanted, SEARCH_SECONDS):
        # slskd only hands over what it found once a search has ended.
        slskd(f'/searches/{wanted}', method='PUT')
        finished(wanted, 5)
    results = []
    for c in rank(slskd(f'/searches/{wanted}/responses'), query):
        key = uuid.uuid4().hex
        keep(found, key, c)
        results.append({'id': key, **{k: c[k] for k in ('name', 'folder', 'ext', 'bitRate', 'size', 'length')}})
    return results


def downloaded_file(c):
    """The finished file, wherever slskd's folder layout put it."""
    name = parts(c['filename'])[-1]
    stem, dot, ext = name.rpartition('.')
    best = None
    for root, _, files in os.walk(DOWNLOADS):
        for f in files:
            # slskd adds a number to a name that is already taken.
            if f == name or (f.startswith(f'{stem}_') and f.endswith(dot + ext)):
                path = os.path.join(root, f)
                if os.path.getsize(path) == c['size'] and (not best or os.path.getmtime(path) > os.path.getmtime(best)):
                    best = path
    return best


def state_of(c):
    user = urllib.parse.quote(c['username'], safe='')
    try:
        answer = slskd(f'/transfers/downloads/{user}')
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return ''
        raise
    states = [f.get('state', '') for d in answer.get('directories', [])
              for f in d.get('files', []) if f.get('filename') == c['filename']]
    return states[-1] if states else ''


def fetch(job, c, login):
    try:
        slskd(f"/transfers/downloads/{urllib.parse.quote(c['username'], safe='')}",
              [{'filename': c['filename'], 'size': c['size']}])
        end = time.time() + WAIT_SECONDS
        while time.time() < end:
            time.sleep(3)
            state = state_of(c)
            if 'Succeeded' in state:
                source = downloaded_file(c)
                if not source:
                    break
                folder = os.path.join(MUSIC, c['folder'] or 'Singles')
                os.makedirs(folder, exist_ok=True)
                target = os.path.join(folder, parts(c['filename'])[-1])
                if not os.path.exists(target):
                    shutil.move(source, target)
                job['state'] = 'done'
                try:
                    navidrome('startScan.view', login)
                except (OSError, ValueError, KeyError):
                    pass  # Not an admin: Navidrome finds it on its next scan.
                return
            if 'Completed' in state:
                break
    except (OSError, ValueError) as e:
        print('download failed:', e, flush=True)
    job['state'] = 'failed'


class Handler(BaseHTTPRequestHandler):
    timeout = 30  # a client that stops talking does not hold a thread

    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Access-Control-Allow-Origin', '*')
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        try:
            length = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            length = -1
        if not 0 <= length <= (MAX_SYNC if self.path == '/sync' else 8192):
            return self.reply(413, {'error': 'bad size'})
        address = self.client_address[0]
        if blocked(address):
            return self.reply(429, {'error': 'try again later'})
        form = dict(urllib.parse.parse_qsl(self.rfile.read(length).decode()))
        login = {k: form[k] for k in ('u', 't', 's', 'p', 'apiKey', 'v', 'c', 'f') if k in form}
        login['f'] = 'json'
        if not signed_in(login):
            keep(fails, address, fails.get(address, []) + [time.time()])
            return self.reply(401, {'error': 'sign in'})
        try:
            if self.path == '/sync':
                # The name is only proven by a password login, not by a key.
                if not login.get('u') or 'apiKey' in login:
                    return self.reply(403, {'error': 'needs a user name'})
                others = sync(login['u'], form.get('device', ''), form.get('data', ''))
                return self.reply(200, {'others': others})
            if not may_download(login):
                return self.reply(403, {'error': 'not allowed to download'})
            if self.path == '/search':
                query = form.get('q', '').strip()[:200]
                if not searching.acquire(blocking=False):
                    return self.reply(429, {'error': 'busy'})
                try:
                    return self.reply(200, {'results': search(query) if query else []})
                finally:
                    searching.release()
            if self.path == '/download':
                c = found.get(form.get('id', ''))
                if not c:
                    return self.reply(404, {'error': 'search again'})
                if sum(j['state'] == 'downloading' for j in list(jobs.values())) >= MAX_RUNNING:
                    return self.reply(429, {'error': 'busy'})
                key = uuid.uuid4().hex
                keep(jobs, key, {'state': 'downloading', 'name': c['name']})
                threading.Thread(target=fetch, args=(jobs[key], c, login), daemon=True).start()
                return self.reply(200, {'job': key})
            if self.path == '/status':
                return self.reply(200, jobs.get(form.get('job', ''), {'state': 'failed'}))
        except (OSError, ValueError) as e:
            print('request failed:', e, flush=True)
            return self.reply(502, {'error': 'slskd did not answer'})
        return self.reply(404, {'error': 'not found'})


if __name__ == '__main__':
    missing = [n for n, v in (('SLSKD_URL', SLSKD_URL), ('SLSKD_API_KEY', SLSKD_API_KEY),
                              ('NAVIDROME_URL', NAVIDROME_URL)) if not v]
    if missing:
        raise SystemExit('Set ' + ', '.join(missing))
    ThreadingHTTPServer(('', PORT), Handler).serve_forever()
