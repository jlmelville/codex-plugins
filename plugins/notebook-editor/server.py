"""Local .ipynb editor. Only Markdown text can come from the editor."""

import base64
import binascii
import errno
import hashlib
import json
import os
import re
import stat
import struct
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path
from threading import Timer

ROOT = Path(__file__).resolve().parent
MANIFEST = json.loads((ROOT / "plugin.json").read_bytes())
VIEW = {
    "uri": "ui://notebook-editor/markdown.html",
    "name": MANIFEST["extensions"]["com.openai"]["interface"]["displayName"],
    "mimeType": "text/html;profile=mcp-app",
}
DECODER = json.JSONDecoder()
SPACE = re.compile(r"\s*")


class Problem(Exception):
    pass


def unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise Problem("Duplicate JSON keys. This notebook cannot be edited safely.")
    return obj


def validate(raw):
    text = raw.decode("utf-8")
    # Keep a UTF-8 BOM in the original text so patch offsets include it.
    start = 1 if text.startswith("\ufeff") else 0
    book = json.loads(text[start:], object_pairs_hook=unique)
    if (
        not isinstance(book, dict)
        or book.get("nbformat") != 4
        or not isinstance(book.get("cells"), list)
    ):
        raise Problem("This editor requires a Jupyter notebook in nbformat 4.")
    return text, book


def field(text, start, name):
    # Input already passed JSON validation and duplicate-key checks. Walk only
    # direct fields, skipping values (including nested objects) with raw_decode.
    pos = SPACE.match(text, start + 1).end()
    while text[pos] != "}":
        key, end = DECODER.raw_decode(text, pos)
        pos = SPACE.match(text, text.index(":", end) + 1).end()
        if key == name:
            return pos
        _, end = DECODER.raw_decode(text, pos)
        pos = SPACE.match(text, end).end()
        if text[pos] == ",":
            pos = SPACE.match(text, pos + 1).end()
    raise Problem("A required notebook field is missing.")


def multiline(value):
    # nbformat stores multiline values as one string or a list of strings.
    if isinstance(value, list) and all(isinstance(line, str) for line in value):
        return "".join(value)
    if not isinstance(value, str):
        raise Problem("Invalid notebook text.")
    return value


def source_text(cell):
    if not isinstance(cell, dict) or not isinstance(cell.get("metadata", {}), dict):
        raise Problem("Invalid notebook cell.")
    return multiline(cell.get("source"))


def editable(cell):
    return (
        cell.get("cell_type") == "markdown"
        and cell.get("metadata", {}).get("editable") is not False
    )


def movable(cell):
    meta = cell.get("metadata", {})
    return meta.get("editable") is not False and meta.get("deletable") is not False


def describe(cells):
    result = []
    for index, cell in enumerate(cells):
        source = source_text(cell)
        kind = cell.get("cell_type")
        if kind not in ("markdown", "code", "raw"):
            raise Problem("Unsupported notebook cell type.")
        key = cell.get("id")
        result.append(
            {
                "id": key if isinstance(key, str) else None,
                "index": index,
                "kind": kind,
                "text": source,
                "editable": editable(cell),
                "movable": movable(cell),
                "outputs": len(cell.get("outputs", [])),
            }
        )
    return result


def committed_markdown(path, revision):
    # Only the desktop-selected file in local HEAD. Read a raw Git blob with
    # no text filters, external diff, network, inherited Git paths or index writes.
    raw, _ = snapshot(path)
    if version(raw) != revision:
        raise Problem("The file changed on disk. Review uses the text at open.")

    def git(*args):
        return subprocess.run(
            ["/usr/bin/git", "--no-replace-objects", "-c", "core.fsmonitor=false", *args],
            cwd=path.parent,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            timeout=5,
            check=True,
            env={
                "PATH": "/usr/bin:/bin",
                "GIT_CONFIG_NOSYSTEM": "1",
                "GIT_CONFIG_GLOBAL": "/dev/null",
                "GIT_ALLOW_PROTOCOL": "",
                "GIT_NO_LAZY_FETCH": "1",
                "GIT_OPTIONAL_LOCKS": "0",
                "GIT_TERMINAL_PROMPT": "0",
            },
        ).stdout

    def markdown(cells):
        ids = set()
        result = {}
        for index, cell in enumerate(cells):
            key = cell.get("id")
            if not isinstance(key, str) or not key or key in ids:
                raise Problem("Missing or repeated cell IDs. Review uses the text at open.")
            ids.add(key)
            if cell.get("cell_type") == "markdown":
                result[key] = {"index": index, "text": source_text(cell)}
        return result

    try:
        head = git("rev-parse", "--verify", "HEAD").decode("ascii").strip()
        if not re.fullmatch(r"(?:[0-9a-f]{40}|[0-9a-f]{64})", head):
            raise Problem("No readable Git revision.")
        blob = head + ":./" + path.name
        if int(git("cat-file", "-s", blob)) > 128 * 1024 * 1024:
            raise Problem("Git notebook exceeds the 128 MiB review limit.")
        old = markdown(validate(git("cat-file", "blob", blob))[1]["cells"])
    except (OSError, subprocess.SubprocessError, UnicodeError, ValueError):
        raise Problem("No readable local Git version.") from None
    current = markdown(validate(raw)[1]["cells"])
    # Never infer identity from a cell's position.
    result = {
        "revision": head,
        "originals": [
            {"index": c["index"], "text": old[key]["text"]}
            for key, c in current.items()
            if key in old
        ],
        "added": [c["index"] for key, c in current.items() if key not in old],
        "removed": [c for key, c in old.items() if key not in current],
    }
    if len(json.dumps(result)) > 12 * 1024 * 1024:
        raise Problem("The committed Markdown is too large for review.")
    return result


def encode_source(value, old, token):
    # Keep the original string/list representation, line breaks and indentation.
    source = source_text(old)
    if "\r\n" in source and "\n" not in source.replace("\r\n", ""):
        value = value.replace("\n", "\r\n")
    if isinstance(old["source"], str):
        return json.dumps(value, ensure_ascii=False)
    if not value:
        return "[]"
    lines = [json.dumps(line, ensure_ascii=False) for line in value.splitlines(keepends=True)]
    prefix = SPACE.match(token, 1).group()
    inner = token[1 + len(prefix) : -1]
    suffix = inner[len(inner.rstrip()) :]
    separator = "," + (prefix if "\n" in prefix else " ")
    return "[" + prefix + separator.join(lines) + suffix + "]"


def patch(raw, edits):
    text, book = validate(raw)
    cells = book["cells"]
    if not isinstance(edits, list) or not edits:
        raise Problem("No Markdown edits supplied.")
    changes = {}
    for edit in edits:
        if not isinstance(edit, dict) or set(edit) != {"index", "text"}:
            raise Problem("Invalid edit.")
        i, value = edit["index"], edit["text"]
        if (
            type(i) is not int
            or i < 0
            or i >= len(cells)
            or i in changes
            or not isinstance(value, str)
            or not isinstance(cells[i], dict)
            or not editable(cells[i])
        ):
            raise Problem("Only editable Markdown cells can be changed.")
        changes[i] = value

    # Never serialize the notebook. Splice only the JSON tokens for edited sources.
    pos = field(text, text.index("{"), "cells") + 1
    parts = []
    last = 0
    final = max(changes)
    for i in range(final + 1):
        pos = SPACE.match(text, pos).end()
        if i in changes:
            start = field(text, pos, "source")
            original, end = DECODER.raw_decode(text, start)
            if original != cells[i]["source"]:
                raise Problem("Could not locate the source safely.")
            if changes[i] != source_text(cells[i]).replace("\r\n", "\n"):
                parts.append(text[last:start])
                parts.append(encode_source(changes[i], cells[i], text[start:end]))
                last = end
        if i != final:
            _, end = DECODER.raw_decode(text, pos)
            pos = text.index(",", end) + 1
    parts.append(text[last:])
    return "".join(parts).encode("utf-8")


# The client names original slots, never replacement cell objects. All originals
# must appear exactly once and only explicit moves can disturb their order.
def check_order(cells, order):
    seen = set()
    last = -1
    if not isinstance(order, list) or not order:
        raise Problem("No cell order supplied.")
    for item in order:
        if not isinstance(item, dict):
            raise Problem("Invalid cell operation.")
        op, index = item.get("op"), item.get("index")
        if op == "insert" and set(item) == {"op", "text"} and isinstance(item["text"], str):
            continue
        if (
            set(item) != {"op", "index"}
            or op not in ("keep", "move", "copy")
            or type(index) is not int
            or not 0 <= index < len(cells)
        ):
            raise Problem("Invalid cell reference.")
        if op == "copy":
            continue
        if op == "move" and not movable(cells[index]):
            raise Problem("Cannot cut a protected cell.")
        if op == "keep":
            if index <= last:
                raise Problem("Invalid original order.")
            last = index
        if index in seen:
            raise Problem("An original cell occurs twice. Use Copy to duplicate it.")
        seen.add(index)
    if len(seen) != len(cells):
        raise Problem("Keep each original cell exactly once.")


def cell_tokens(text, count):
    pos = field(text, text.index("{"), "cells") + 1
    tokens = []
    for i in range(count):
        if i:
            pos = text.index(",", pos) + 1
        start = SPACE.match(text, pos).end()
        _, pos = DECODER.raw_decode(text, start)
        tokens.append((start, pos))
    return tokens


def duplicate(token, key):
    # A copied plot can be many MiB. Change only the ID token, never serialize
    # its output, execution count, metadata or attachments back from Python.
    start = field(token, 0, "id")
    _, end = DECODER.raw_decode(token, start)
    return token[:start] + json.dumps(key) + token[end:]


def arrange(raw, order):
    text, book = validate(raw)
    cells = book["cells"]
    check_order(cells, order)
    spans = cell_tokens(text, len(cells))
    start = field(text, text.index("{"), "cells") + 1
    first = spans[0][0] if spans else SPACE.match(text, start).end()
    last = spans[-1][1] if spans else first
    gap = text[start:first]
    separator = "," + gap if gap else ", "
    keys = [cell.get("id") for cell in cells]
    modern = book.get("nbformat_minor", 0) >= 5
    expected = len(cells) if modern else sum(key is not None for key in keys)
    if len({key for key in keys if isinstance(key, str) and key}) != expected:
        raise Problem("Check for missing or duplicate cell IDs before arranging cells.")
    parts, ids = [], []
    for item in order:
        op = item["op"]
        if op == "insert":
            key = os.urandom(8).hex() if modern else None
            cell = {"cell_type": "markdown", "metadata": {}, "source": item["text"]}
            if key:
                cell["id"] = key
            token = json.dumps(cell, ensure_ascii=False)
        else:
            i = item["index"]
            key = keys[i]
            token = text[slice(*spans[i])]
            if op == "copy" and key is not None:
                key = os.urandom(8).hex()
                token = duplicate(token, key)
        parts.append(token)
        ids.append(key)
    if len({k for k in ids if k is not None}) != sum(k is not None for k in ids):
        raise Problem("Cell IDs must be unique.")
    return (text[:first] + separator.join(parts) + text[last:]).encode("utf-8"), ids


def snapshot(path, *, limit=-1):
    # Reject links, special files and multiply linked targets. Never truncate a file.
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as f:
        info = os.fstat(f.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise Problem("Open a regular notebook file directly.")
        return f.read(limit), info


def version(raw):
    return hashlib.sha256(raw).hexdigest()


def writable(path, info):
    return (
        info.st_uid == os.geteuid() and os.access(path, os.W_OK) and os.access(path.parent, os.W_OK)
    )


def save(path, expected, edits, order=None):
    raw, info = snapshot(path)
    conflict = "The file changed on disk. Choose Reload & review to compare."
    if version(raw) != expected:
        raise Problem(conflict)
    if not writable(path, info):
        raise Problem("The notebook or its folder is read only.")
    updated = raw
    result = {}
    if order is not None:
        # References name original slots. Prose edits name the final slots, so
        # a pasted Markdown cell and its original can be edited independently.
        updated, result["ids"] = arrange(raw, order)
    if edits or order is None:
        updated = patch(updated, edits)
    result["revision"] = version(updated)
    if updated == raw:
        return result
    # Flush a complete sibling file, then check again before the atomic rename.
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".notebook-", delete=False) as tmp:
        name = tmp.name
        try:
            tmp.write(updated)
            tmp.flush()
            os.fchmod(tmp.fileno(), stat.S_IMODE(info.st_mode) & 0o777)
            os.fsync(tmp.fileno())
            latest, current = snapshot(path)
            if (
                latest != raw
                or not os.path.samestat(info, current)
                or current.st_mode != info.st_mode
                or not writable(path, current)
            ):
                raise Problem(conflict)
            os.replace(name, path)
        finally:
            Path(name).unlink(missing_ok=True)
    return result


def find_pandoc():
    # Prefer Quarto's copy. Never resolve an executable relative to the notebook.
    if sys.platform == "darwin":
        dirs = [
            Path("/Applications/RStudio.app/Contents/Resources/app/quarto/bin"),
            Path("/opt/homebrew/bin"),
            Path("/usr/local/bin"),
        ]
    else:
        dirs = [Path("/opt/quarto/bin"), Path("/usr/local/bin"), Path("/usr/bin")]
    arch = "aarch64" if os.uname().machine in ("arm64", "aarch64") else "x86_64"
    for folder in dirs:
        tools = (folder / "quarto").resolve().parent / "tools"
        for binary in (tools / arch / "pandoc", tools / "pandoc", folder / "pandoc"):
            if binary.is_file() and os.access(binary, os.X_OK):
                return binary
    return None


PANDOC = find_pandoc()


def render_markdown(source):
    # Only Markdown on stdin. Always use our installed filter. Pandoc's
    # CommonMark reader can pass raw tags through even with -raw_html.
    if not source.strip():
        return ""
    if PANDOC is None:
        raise Problem(
            "Preview needs Pandoc. Install Quarto or Pandoc in the desktop agent's environment."
        )
    try:
        result = subprocess.run(
            [
                PANDOC,
                "--sandbox",
                "--from=commonmark+tex_math_dollars+sourcepos+pipe_tables+strikeout",
                "--lua-filter",
                ROOT / "literal.lua",
                "--to=html5",
                "--mathml",
                "--wrap=none",
                "--no-highlight",
            ],
            # Codex can replace the installed directory while the tab is open.
            cwd=ROOT,
            input=source.encode("utf-8"),
            capture_output=True,
            timeout=5,
            env={"LANG": "en_US.UTF-8", "HOME": "/var/empty"},
        )
    except FileNotFoundError:
        raise Problem(
            "Preview cannot find Pandoc or the editor. Reopen the tab after reinstalling."
        ) from None
    except subprocess.TimeoutExpired:
        raise Problem("Preview timed out while rendering a Markdown cell.") from None
    if result.returncode:
        raise Problem("Pandoc could not render the Markdown. Check the cell and retry.")
    return result.stdout.decode("utf-8")


# Rich progress messages can have ANSI styling and terminal hyperlinks.
TERMINAL_ESCAPE = re.compile(r"\x1b(?:\[[0-9;]*m|\]8;[^\x07\x1b]*(?:\x07|\x1b\\))")


# Extract one text table from a stored result. Pandas and drnb include style
# blocks and wrapper divs. Neither those nor the original markup enter the UI.
class TableReader(HTMLParser):
    INLINE = {"i", "em", "b", "strong", "small", "code", "sub", "sup", "span", "br"}
    CONTENT = {"caption", "th", "td"} | INLINE
    CHILDREN = {
        None: {"style", "div", "table"},
        "div": {"style", "div", "table"},
        "table": {"caption", "thead", "tbody", "tfoot", "tr"},
        "thead": {"tr"},
        "tbody": {"tr"},
        "tfoot": {"tr"},
        "tr": {"th", "td"},
    }

    def __init__(self):
        super().__init__()
        self.stack = []
        self.table = None
        self.slots = 0

    def handle_starttag(self, tag, attrs):
        parent = self.stack[-1]["tag"] if self.stack else None
        allowed = self.INLINE if parent in self.CONTENT else self.CHILDREN.get(parent, ())
        if tag not in allowed or len(self.stack) >= 16:
            raise ValueError
        node = {"tag": tag, "children": []}
        if tag == "table":
            if self.table is not None:
                raise ValueError
            self.table = node
        elif tag not in ("style", "div"):
            self.stack[-1]["children"].append(node)
        if tag in ("th", "td"):
            self.cell(node, dict(attrs))
        if tag != "br":
            self.stack.append(node)

    def cell(self, node, attrs):
        for key in ("rowspan", "colspan"):
            if key in attrs:
                value = attrs[key] or ""
                if not re.fullmatch(r"[1-9][0-9]{0,2}", value):
                    raise ValueError
                node[key] = int(value)
        self.slots += node.get("rowspan", 1) * node.get("colspan", 1)
        if self.slots > 10_000:
            raise ValueError
        if attrs.get("scope") in ("row", "col", "rowgroup", "colgroup"):
            node["scope"] = attrs["scope"]

    def handle_startendtag(self, tag, attrs):
        if tag != "br":
            raise ValueError
        self.handle_starttag(tag, attrs)

    def handle_endtag(self, tag):
        if not self.stack or self.stack.pop()["tag"] != tag:
            raise ValueError

    def handle_data(self, data):
        parent = self.stack[-1] if self.stack else None
        if parent and parent["tag"] in self.CONTENT:
            parent["children"].append(data)
        elif data.strip() and not (parent and parent["tag"] == "style"):
            raise ValueError


def stored_table(value):
    # If a rich display cannot be represented faithfully, keep the existing
    # plain-text fallback. A malformed output must not pause the whole preview.
    try:
        source = multiline(value)
        if len(source) > 1_000_000 or "<table" not in source.lower():
            return None
        reader = TableReader()
        reader.feed(source)
        reader.close()
        if reader.slots and not reader.stack:
            return {"table": reader.table}
    except (Problem, ValueError, AssertionError):
        pass
    return None


def stored_display(data):
    if "image/png" in data:
        try:
            encoded = "".join(multiline(data["image/png"]).split())
            png = base64.b64decode(encoded, validate=True)
            if png.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR") and len(png) >= 24:
                width, height = struct.unpack(">II", png[16:24])
                return {"png": encoded, "width": width, "height": height}
        except (binascii.Error, ValueError, Problem):
            pass
    if "text/html" in data:
        return stored_table(data["text/html"])
    return None


def stored_outputs(cells):
    # Emit one representation per output, preserving adjacent stream order.
    for index, cell in enumerate(cells):
        if cell.get("cell_type") != "code":
            continue
        lines = []
        for output in cell.get("outputs", []):
            data = output.get("data", {})
            display = stored_display(data)
            if display:
                if lines:
                    yield {"index": index, "text": "\n".join(lines)}
                    lines.clear()
                yield {"index": index, **display}
                continue
            if output.get("output_type") == "error":
                # A failed cell has neither a MIME bundle nor a stream. Keep
                # its plain exception summary beside any preceding messages.
                text = f"{output.get('ename', 'Error')}: {output.get('evalue', '')}"
            else:
                text = multiline(data.get("text/plain", output.get("text", "")))
            text = TERMINAL_ESCAPE.sub("", text)
            if text.strip():
                lines.append(text.rstrip("\r\n"))
        if lines:
            yield {"index": index, "text": "\n".join(lines)}


# Codex accepts a 16 MiB JSON line. Split even inside a single large PNG.
# ASCII JSON can at most double in size when quoted in the outer response.
PART_SIZE = 6 * 1024 * 1024
# Leave space for the tool result and JSON-RPC envelope.
PREVIEW_LIMIT = 15 * 1024 * 1024


class OutputTransfer:
    """Hold at most one multipart result. Every request still checks the selected file."""

    def __init__(self):
        self.pending = {}
        self.expiry = None

    def clear(self):
        if self.expiry:
            self.expiry.cancel()
            self.expiry = None
        self.pending.clear()

    def keep(self, key, data):
        # Closing the preview can abandon a transfer without another request.
        # Bind the timer to this payload so it cannot evict a later transfer.
        self.pending = {key: data}
        self.expiry = Timer(30, self.pending.clear)
        self.expiry.daemon = True
        self.expiry.start()

    def page(self, path, revision, part=0):
        more = False
        try:
            if type(part) is not int or part < 0:
                raise Problem("Invalid output part.")
            raw, _ = snapshot(path)
            if version(raw) != revision:
                raise Problem(
                    "The file changed on disk. Choose Reload & review to load the new outputs."
                )
            key = (path, revision)
            start = part * PART_SIZE
            end = start + PART_SIZE
            data = self.pending.get(key) if part else None
            cached = data is not None
            if data is None:
                self.clear()
                _, book = validate(raw)
                outputs = list(stored_outputs(book["cells"]))
                data = json.dumps(outputs, ensure_ascii=True, separators=(",", ":"))
                if len(data) <= PART_SIZE and not part:
                    return {"revision": revision, "outputs": outputs}
            if start >= len(data):
                raise Problem("Invalid output part.")
            more = end < len(data)
            if more and not cached:
                self.keep(key, data)
            return {"revision": revision, "outputPart": data[start:end], "more": more}
        finally:
            if not more:
                self.clear()


transfer = OutputTransfer()


def preview(path, revision, sources, include_outputs):
    if (
        not isinstance(sources, list)
        or not all(isinstance(s, str) for s in sources)
        or not isinstance(revision, str)
        or type(include_outputs) is not bool
    ):
        raise Problem("Invalid preview request.")
    result = transfer.page(path, revision) if include_outputs else {"revision": revision}
    if len(sources) > 1:
        # Each Pandoc process handles one cell. map preserves notebook order.
        with ThreadPoolExecutor(max_workers=4) as pool:
            result["html"] = list(pool.map(render_markdown, sources))
    else:
        result["html"] = [render_markdown(source) for source in sources]
    # Pandoc's source positions and MathML can expand short text dramatically.
    # Measure the whole ASCII JSON payload, including any quoted output part.
    if len(json.dumps(result, separators=(",", ":"))) > PREVIEW_LIMIT:
        if include_outputs:
            raise Problem("Preview exceeds the size limit. Request stored outputs separately.")
        if len(sources) > 1:
            return {"revision": revision, "split": True}
        raise Problem("A rendered Markdown cell exceeds the preview size limit. Shorten the cell.")
    return result


def schema(properties, required=None):
    return {
        "type": "object",
        "properties": properties,
        "required": list(properties) if required is None else required,
        "additionalProperties": False,
    }


def tool(name, title, inputs, entry=False, *, required=None):
    meta = {"ui": {"visibility": ["app"]}}
    if entry:
        meta["ui"]["resourceUri"] = VIEW["uri"]
        meta["openai/ui"] = {"entrypoints": [{"type": "file", "extensions": [".ipynb"]}]}
    return {
        "name": name,
        "title": title,
        "description": title,
        "inputSchema": schema(inputs, required),
        "_meta": meta,
    }


# Store only bounded coordinates, numeric fingerprints and flags. The caller
# cannot choose the storage key or provide notebook prose, cell IDs or paths.
PERCENT = {"type": "integer", "minimum": 25, "maximum": 75}
FLAG = {"type": "boolean"}
NUMBER = {"type": "integer", "minimum": 0, "maximum": 0xFFFFFFFF}
FIELDS = "revision anchor head source preview cell identity offset top".split()
PLACE_RECORDS = {
    "preferences": schema({"width": PERCENT, "height": PERCENT, "follow": FLAG, "code": FLAG}),
    "position": schema(dict.fromkeys(FIELDS, NUMBER), ["revision"]),
}


def valid_record(key, record):
    rule = PLACE_RECORDS.get(key)
    if not rule or not isinstance(record, dict) or not all(k in record for k in rule["required"]):
        return False
    for name, value in record.items():
        field_rule = rule["properties"].get(name)
        if field_rule is FLAG:
            if not isinstance(value, bool):
                return False
        elif (
            not field_rule
            or type(value) is not int
            or not field_rule["minimum"] <= value <= field_rule["maximum"]
        ):
            return False
    return True


def read_record(path):
    try:
        raw, info = snapshot(path, limit=512)
        if info.st_size == len(raw):
            return json.loads(raw)
    except OSError as error:
        if error.errno not in (errno.ENOENT, errno.ELOOP):
            raise
    except (Problem, ValueError):
        return None


def write_record(path, record):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        name = Path(tmp.name)
        try:
            tmp.write(json.dumps(record).encode())
            tmp.flush()
            os.replace(name, path)
        finally:
            name.unlink(missing_ok=True)


def notebook_place(selected, args):
    root = Path(os.path.normpath(os.environ.get("PLUGIN_DATA", "")))
    if not root.is_absolute() or not root.name or not stat.S_ISDIR(root.lstat().st_mode):
        raise Problem("Editor position unavailable.")
    files = {
        "preferences": root / "preferences-v1.json",
        "position": root / f"position-v1-{version(selected.encode())}.json",
    }
    if args == {}:
        return {
            key: record
            for key, path in files.items()
            if valid_record(key, record := read_record(path))
        }
    if not isinstance(args, dict):
        raise Problem("Invalid editor position.")
    if len(args) == 1 and args.get("clear") is True:
        files["position"].unlink(missing_ok=True)
        return {}
    if not all(valid_record(key, value) for key, value in args.items()):
        raise Problem("Invalid editor position.")
    for key, value in args.items():
        write_record(files[key], value)
    return {}


STRING = {"type": "string"}
EDITS = {"type": "array", "items": schema({"index": {"type": "integer"}, "text": STRING})}
ORDER = {
    "type": "array",
    "items": {
        "oneOf": [
            schema(
                {
                    "op": {"type": "string", "enum": ["keep", "move", "copy"]},
                    "index": {"type": "integer"},
                }
            ),
            schema({"op": {"type": "string", "enum": ["insert"]}, "text": STRING}),
        ]
    },
}
TOOLS = [
    tool(
        "open_notebook",
        VIEW["name"],
        {
            "file": {
                "type": "object",
                "properties": {"name": STRING, "resourceUri": STRING},
                "required": ["name", "resourceUri"],
            }
        },
        True,
    ),
    tool("read_notebook_cells", "Read sources from this notebook without running code", {}),
    tool(
        "notebook_place",
        "Remember layout and reading position for the selected notebook locally.",
        {**PLACE_RECORDS, "clear": {"type": "boolean", "const": True}},
        required=[],
    ),
    tool(
        "review_notebook",
        "Compare Markdown cells with their local Git versions",
        {"revision": STRING},
    ),
    tool(
        "preview_notebook",
        "Preview Markdown and stored plots without executing cells",
        {
            "revision": STRING,
            "sources": {"type": "array", "items": STRING},
            "includeOutputs": {"type": "boolean"},
        },
    ),
    tool(
        "read_preview_part",
        "Continue reading this notebook's stored outputs",
        {"revision": STRING, "part": {"type": "integer", "minimum": 1}},
    ),
    tool(
        "save_notebook_markdown",
        "Save edited Markdown cells in this notebook",
        {"revision": STRING, "edits": EDITS},
    ),
    tool(
        "arrange_notebook_cells",
        "Save cell moves, copies, new Markdown and pending prose in this notebook",
        {"revision": STRING, "edits": EDITS, "order": ORDER},
    ),
]


def call(params):
    name = params.get("name")
    if name not in ("read_preview_part", "notebook_place"):
        transfer.clear()
    args = params.get("arguments", {})
    if name == "open_notebook":
        file = args.get("file", {})
        if not file.get("resourceUri") or not file.get("name", "").lower().endswith(".ipynb"):
            raise Problem("Select a notebook.")
        return {"content": []}

    # The UI has no file-path argument. Desktop sets the path for each app-only
    # call from the file tab. The notebook itself cannot send requests.
    selected = params.get("_meta", {}).get("openai/resource", {}).get("path")
    if (
        not isinstance(selected, str)
        or not os.path.isabs(selected)
        or not selected.lower().endswith(".ipynb")
        or "\0" in selected
    ):
        raise Problem("Open a local .ipynb file in Codex.")
    path = Path(selected)
    if name == "notebook_place":
        data = notebook_place(selected, args)
    elif name == "read_notebook_cells" and args == {}:
        raw, info = snapshot(path)
        _, book = validate(raw)
        metadata = book.get("metadata", {})
        language = (
            metadata.get("language_info", {}).get("name")
            or metadata.get("kernelspec", {}).get("language")
            or ""
        )
        data = {
            "revision": version(raw),
            "cells": describe(book["cells"]),
            "writable": writable(path, info),
            "language": language if isinstance(language, str) else "",
        }
    elif name == "review_notebook" and set(args) == {"revision"}:
        data = committed_markdown(path, args["revision"])
    elif name == "preview_notebook" and set(args) == {"revision", "sources", "includeOutputs"}:
        data = preview(path, args["revision"], args["sources"], args["includeOutputs"])
    elif name == "read_preview_part" and set(args) == {"revision", "part"} and args["part"] >= 1:
        data = transfer.page(path, args["revision"], args["part"])
    elif name == "save_notebook_markdown" and set(args) == {"revision", "edits"}:
        data = save(path, args["revision"], args["edits"])
    elif name == "arrange_notebook_cells" and set(args) == {"revision", "edits", "order"}:
        if not isinstance(args["edits"], list) or not isinstance(args["order"], list):
            raise Problem("Invalid cell operation.")
        data = save(path, args["revision"], args["edits"], args["order"])
    else:
        raise Problem("Unknown command or invalid arguments.")
    return {"content": [], "_meta": data}


def page():
    def read(name):
        return (ROOT / name).read_text(encoding="utf-8")

    template = re.sub(
        r"/\* ([a-z]+\.js|editor\.css|panes\.css) \*/", lambda m: read(m[1]), read("editor.html")
    )
    return template.replace("{{version}}", MANIFEST["version"]).replace(
        "/* vendor */", read("vendor/codemirror.js")
    )


def reply(method, params):
    if method == "initialize":
        versions = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
        v = params.get("protocolVersion")
        return {
            "protocolVersion": v if v in versions else versions[0],
            "capabilities": {"tools": {}, "resources": {}},
            "serverInfo": {"name": MANIFEST["name"], "version": MANIFEST["version"]},
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": TOOLS}
    if method == "tools/call":
        try:
            return call(params)
        except Problem as error:
            message = str(error)
        except OSError:
            message = "Cannot access this file. Check the file and folder permissions."
        except (ValueError, TypeError, KeyError, AttributeError, IndexError, RecursionError):
            message = "Invalid notebook or request. No changes were saved."
        return {"isError": True, "content": [{"type": "text", "text": message}]}
    if method == "resources/list":
        return {"resources": [VIEW]}
    if method == "resources/templates/list":
        return {"resourceTemplates": []}
    if method == "resources/read" and params.get("uri") == VIEW["uri"]:
        return {
            "contents": [
                {
                    **VIEW,
                    "text": page(),
                    "_meta": {"ui": {"csp": {"connectDomains": [], "resourceDomains": []}}},
                }
            ]
        }
    raise KeyError


if __name__ == "__main__":
    for line in sys.stdin.buffer:
        try:
            req = json.loads(line)
            if "id" not in req:
                continue
            response = {"id": req["id"], "result": reply(req["method"], req.get("params") or {})}
        except KeyError:
            response = {
                "id": req.get("id"),
                "error": {"code": -32601, "message": "Unknown method or resource."},
            }
        except (ValueError, TypeError, AttributeError):
            response = {"id": None, "error": {"code": -32600, "message": "Invalid request."}}
        print(json.dumps({"jsonrpc": "2.0", **response}, separators=(",", ":")), flush=True)
