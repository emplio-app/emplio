#!/usr/bin/env python3
# The browser runs far away (about 0.1 to 0.2 s each way), and agent-browser asks it one small thing at a time: 23 trips
# for one look at a page with a frame in it, 9 for a click. This sits between the two on the computer, passing everything
# on as it is and in order, except that
#   - what it already knows it answers itself (is the browser there, a part that's already switched on)
#   - what a look at a page always asks next, it asks at once, and keeps the answers ready for a moment
#   - big answers come squeezed (a page's outline is half a megabyte, 10 times less that way)
#   - the mouse's move and press don't wait for their "ok" (nothing's in it); its release does, so a click is still over
#     when agent-browser says it is
# Reads only are asked ahead, and only within one command: the next command, or anything that isn't a read, drops them.
# `near.py <file>`: listens on this computer only, writes its address to <file>, connects to $BROWSER_CDP_URL. Ends by
# itself when nobody has used it for a minute. Standard library only.
import asyncio, base64, hashlib, json, os, secrets, ssl, sys, time, urllib.parse, urllib.request, zlib

IDLE_S = 60
FRESH_S = 20  # heard from the browser this lately: it's there
MOST = 256 * 1024 * 1024
ENABLES = {"Page.enable", "Runtime.enable", "Network.enable", "WebMCP.enable", "DOM.enable", "Accessibility.enable"}
READS = {"Accessibility.enable", "DOM.enable", "Page.getFrameTree", "Accessibility.getFullAXTree", "DOM.getDocument", "DOM.querySelectorAll", "DOM.describeNode"}
HREF = {"awaitPromise": True, "expression": "location.href", "returnByValue": True}
MARK = "data-__ab-ci"  # how agent-browser marks what can be clicked, during a look
OURS = 1 << 30  # our own questions' numbers; agent-browser counts up from 1


# ---- websocket frames ----

class Inflate:
    # squeezed messages may refer back to the ones before; one may also end its stream, and the next starts another
    def __init__(self):
        self.z, self.tail = zlib.decompressobj(-15), b""

    def __call__(self, data):
        if self.z.eof:
            self.z = zlib.decompressobj(-15, zdict=self.tail)
        out = self.z.decompress(data + b"\0\0\xff\xff", MOST)
        if self.z.unconsumed_tail:
            raise ConnectionError("too big")
        self.tail = (self.tail + out[-32768:])[-32768:]
        return out


async def message(r, inflate=None):
    parts, kind, small = [], None, False
    while True:
        a, b = await r.readexactly(2)
        op, size = a & 15, b & 127
        if size == 126:
            size = int.from_bytes(await r.readexactly(2), "big")
        elif size == 127:
            size = int.from_bytes(await r.readexactly(8), "big")
        if size > MOST:
            raise ConnectionError("too big")
        mask = await r.readexactly(4) if b & 128 else None
        data = await r.readexactly(size)
        if mask and mask != b"\0\0\0\0" and size:
            pad = (mask * (size // 4 + 1))[:size]
            data = (int.from_bytes(data, "big") ^ int.from_bytes(pad, "big")).to_bytes(size, "big")
        if op >= 8:
            return op, data
        if op:
            kind, small = op, bool(a & 64)
        parts.append(data)
        if a & 128:
            data = b"".join(parts)
            if small:
                data = inflate(data)
            return kind, data


def frame(data, op=1, client=False):
    n, m = len(data), 128 if client else 0
    head = bytes([128 | op, m | (n if n < 126 else 126 if n < 65536 else 127)])
    head += b"" if n < 126 else n.to_bytes(2 if n < 65536 else 8, "big")
    return head + (b"\0\0\0\0" if client else b"") + data  # a mask of zeros: allowed, and nothing to work out


async def browser():
    url = os.environ["BROWSER_CDP_URL"]
    if url.startswith("http"):
        at = urllib.parse.urlsplit(url)
        about = urllib.parse.urlunsplit((at.scheme, at.netloc, at.path.rstrip("/") + "/json/version", at.query, ""))
        ask = urllib.request.Request(about, headers={"User-Agent": "emplio"})
        url = json.loads(await asyncio.to_thread(lambda: urllib.request.urlopen(ask, timeout=20).read()))["webSocketDebuggerUrl"]
    at = urllib.parse.urlsplit(url)
    secure = at.scheme == "wss"
    r, w = await asyncio.wait_for(asyncio.open_connection(at.hostname, at.port or (443 if secure else 80), ssl=ssl.create_default_context() if secure else None, limit=1 << 20), 20)
    key = base64.b64encode(os.urandom(16)).decode()
    w.write(f"GET {at.path or '/'}{'?' + at.query if at.query else ''} HTTP/1.1\r\nHost: {at.netloc}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Extensions: permessage-deflate; client_no_context_takeover\r\n\r\n".encode())
    head = await asyncio.wait_for(r.readuntil(b"\r\n\r\n"), 20)
    if b" 101 " not in head.split(b"\r\n")[0]:
        raise ConnectionError("the browser didn't answer")
    return r, w


# ---- between agent-browser and the browser ----

def same(sid, method, params):
    return sid, method, json.dumps(params, sort_keys=True)


class Line:
    def __init__(self, down, up):
        self.down, self.up = down, up
        self.count = OURS
        self.heard = 0.0
        self.version = None
        self.on = set()      # (session, method) switched on
        self.enabled = {}    # method: what switching it on answered, the first time
        self.waiting = {}    # a number we wait on: what to do with its answer
        self.ready = {}      # asked ahead: what (same) -> its answer, or who's waiting for it
        self.looking = False
        self.after_tree = False
        self.scan = None     # the script a look runs on the page
        self.unmark = {}     # the one that takes its marks off again: what it answers, always the same

    def answer(self, id_, sid, got):
        out = {"id": id_, **got}
        if sid:
            out["sessionId"] = sid
        self.down.write(frame(json.dumps(out).encode()))

    def ask(self, sid, method, params, then=None):
        """Ask the browser ourselves, now; the answer waits for agent-browser to ask the same."""
        k = same(sid, method, params)
        if k in self.ready:
            return
        self.count += 1
        slot = self.ready[k] = {"got": None, "who": None}

        def came(got):
            slot["got"] = got
            if slot["who"] is not None:
                self.answer(slot["who"], sid, got)
            if then and "result" in got and (self.ready.get(k) is slot or slot["who"] is not None):
                then(got["result"])

        self.waiting[self.count] = came
        out = {"id": self.count, "method": method, "params": params}
        if sid:
            out["sessionId"] = sid
        self.up.write(frame(json.dumps(out).encode(), client=True))

    def drop(self):
        # a look that stopped halfway leaves its marks on the page: taken off
        for (sid, method, params), slot in self.ready.items():
            if method == "Runtime.evaluate" and MARK in params:
                self.ask_only(sid, "Runtime.evaluate", {"expression": f"document.querySelectorAll('[{MARK}]').forEach((e) => e.removeAttribute('{MARK}'))"})
        self.ready = {}

    def ask_only(self, sid, method, params):
        self.count += 1
        self.waiting[self.count] = lambda got: None
        self.up.write(frame(json.dumps({"id": self.count, "method": method, "params": params, **({"sessionId": sid} if sid else {})}).encode(), client=True))

    def look(self, sid):
        """agent-browser starts a look at the page: everything it will ask."""
        first, self.looking = not self.looking, True

        def frames(got):
            for child in got.get("frameTree", {}).get("childFrames") or []:
                self.ask(sid, "Accessibility.getFullAXTree", {"frameId": child["frame"]["id"]})

        def marked(got):
            for n in (got.get("nodeIds") or [])[:300]:
                self.ask(sid, "DOM.describeNode", {"nodeId": n})

        def document(got):
            self.ask(sid, "DOM.querySelectorAll", {"nodeId": got["root"]["nodeId"], "selector": f"[{MARK}]"}, marked)

        def inside(got):
            for n in got.get("nodes") or []:
                if (n.get("role") or {}).get("value") == "Iframe" and "backendDOMNodeId" in n:
                    self.ask(sid, "DOM.describeNode", {"backendNodeId": n["backendDOMNodeId"], "depth": 1})

        self.ask(sid, "Page.getFrameTree", {}, frames)
        if first:
            self.ask(sid, "Accessibility.getFullAXTree", {}, inside)
        if self.scan:
            self.ask(sid, "Runtime.evaluate", self.scan)
            self.ask(sid, "DOM.getDocument", {"depth": 0}, document)
            self.ask(sid, "Runtime.evaluate", HREF)

    def sent(self, data):
        """From agent-browser: True to pass it on as it is."""
        m = json.loads(data)
        id_, method, params, sid = m.get("id"), m.get("method"), m.get("params") or {}, m.get("sessionId")
        if method == "Browser.getVersion":  # how every command starts
            self.looking = False
            self.drop()
            if self.version and time.monotonic() - self.heard < FRESH_S:
                self.answer(id_, sid, self.version)
                return False
            self.waiting[id_] = lambda got: setattr(self, "version", got if "result" in got else None)
            return True
        after_tree, self.after_tree = self.after_tree, method == "Accessibility.getFullAXTree"
        if after_tree and method == "Runtime.evaluate" and MARK in params.get("expression", ""):
            self.scan = params
        elif method == "Runtime.evaluate" and "querySelectorAll('[" + MARK in params.get("expression", ""):
            said = self.unmark.get(params["expression"])
            if said is None:
                self.waiting[id_] = lambda got: "result" in got and self.unmark.__setitem__(params["expression"], got)
                return True
            self.answer(id_, sid, said)
            self.ask_only(sid, method, params)
            return False
        k = same(sid, method, params)
        slot = self.ready.pop(k, None)
        if method == "DOM.enable" and (sid, method) in self.on:
            self.look(sid)
        if slot:
            if slot["got"] is None:
                slot["who"] = id_
            else:
                self.answer(id_, sid, slot["got"])
            return False
        if method in ENABLES and not params:
            if (sid, method) in self.on:
                self.answer(id_, sid, {"result": {}})
                return False
            self.on.add((sid, method))
            if method in self.enabled:  # on another tab: it'll say the same there
                self.answer(id_, sid, self.enabled[method])
                m["id"] = self.count = self.count + 1
                self.waiting[self.count] = lambda got: None
                self.up.write(frame(json.dumps(m).encode(), client=True))
                return False
            self.waiting[id_] = lambda got: self.enabled.__setitem__(method, {x: got[x] for x in ("result", "error") if x in got})
            return True
        if method.endswith(".disable"):
            self.on.discard((sid, method.replace(".disable", ".enable")))
        reads = method in READS or (method == "Runtime.evaluate" and (params == HREF or MARK in params.get("expression", "")))
        if not reads:
            self.drop()
        if method == "DOM.scrollIntoViewIfNeeded" and list(params) == ["backendNodeId"]:
            # a click by ref: where it is, and the thing itself
            self.up.write(frame(data, client=True))
            self.ask(sid, "DOM.getBoxModel", params)
            self.ask(sid, "DOM.resolveNode", {**params, "objectGroup": "agent-browser"})
            return False
        if method == "DOM.getBoxModel" or method == "DOM.resolveNode":
            return True
        if method == "Input.dispatchMouseEvent" and params.get("type") in ("mouseMoved", "mousePressed"):
            self.answer(id_, sid, {"result": {}})
            m["id"] = self.count = self.count + 1
            self.waiting[self.count] = lambda got: None
            self.up.write(frame(json.dumps(m).encode(), client=True))
            return False
        return True

    def came(self, data):
        """From the browser: True to pass it on."""
        self.heard = time.monotonic()
        if data.startswith(b'{"id":'):
            end = 6
            while data[end:end + 1].isdigit():
                end += 1
            id_ = int(data[6:end])
        elif b'"method"' in data[:200]:
            return True
        else:
            id_ = json.loads(data).get("id")
        then = self.waiting.pop(id_, None)
        if then:
            got = json.loads(data)
            then({x: got[x] for x in ("result", "error") if x in got})
        return id_ is None or id_ < OURS


async def serve(path):
    clients, used, secret = set(), [time.monotonic()], secrets.token_hex(8)

    async def client(r, w):
        up = None
        clients.add(w)
        try:
            head = (await asyncio.wait_for(r.readuntil(b"\r\n\r\n"), 10)).decode("latin-1")
            if f"/{secret}" not in head.split("\r\n")[0]:
                return
            key = next(l.split(":", 1)[1].strip() for l in head.split("\r\n") if l.lower().startswith("sec-websocket-key:"))
            ur, up = await browser()
            accept = base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
            w.write(f"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n".encode())
            line, inflate = Line(w, up), Inflate()

            async def one_way(source, back, on, out, to_browser):
                while True:
                    op, data = await message(source, inflate if source is ur else None)
                    if op == 8:
                        return
                    if op == 9:
                        back.write(frame(data, 10, client=not to_browser))
                    elif op in (1, 2) and on(data):
                        out.write(frame(data, op, client=to_browser))
                    await out.drain()

            both = [asyncio.create_task(one_way(r, w, line.sent, up, True)), asyncio.create_task(one_way(ur, up, line.came, w, False))]
            # either side gone: both are, as if there was nothing in between
            _, rest = await asyncio.wait(both, return_when=asyncio.FIRST_COMPLETED)
            for t in rest:
                t.cancel()
        except (OSError, asyncio.IncompleteReadError, asyncio.LimitOverrunError, asyncio.TimeoutError, StopIteration, ValueError, zlib.error):
            pass
        finally:
            clients.discard(w)
            used[0] = time.monotonic()
            for x in (w, up):
                if x:
                    x.close()

    # the same address as before when it was started again, so agent-browser keeps its session
    port, old = 0, None
    try:
        old = urllib.parse.urlsplit(open(path).read().strip())
        port, secret = old.port or 0, old.path.strip("/") or secret
    except (OSError, ValueError):
        pass
    try:
        server = await asyncio.start_server(client, "127.0.0.1", port, limit=1 << 20)
    except OSError:
        server = await asyncio.start_server(client, "127.0.0.1", 0, limit=1 << 20)
    with open(os.open(path + ".new", os.O_CREAT | os.O_WRONLY | os.O_TRUNC, 0o600), "w") as f:
        f.write(f"ws://127.0.0.1:{server.sockets[0].getsockname()[1]}/{secret}")
    os.replace(path + ".new", path)
    while clients or time.monotonic() - used[0] < IDLE_S:
        await asyncio.sleep(5)


if __name__ == "__main__":
    asyncio.run(serve(sys.argv[1]))
