"""Local .ipynb editor. The only writable values are Markdown cell sources."""

import base64
import binascii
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
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MANIFEST = json.loads((ROOT / ".codex-plugin/plugin.json").read_bytes())
VIEW = {
    "uri": "ui://notebook-editor/markdown.html",
    "name": MANIFEST["interface"]["displayName"],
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
    # Never infer identity from a cell's position. A structural change is
    # visible for reference, but only an existing Markdown source can be saved.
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


def snapshot(path):
    # Reject links, special files and multiply linked targets. Never truncate a file.
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as f:
        info = os.fstat(f.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise Problem("Open a regular notebook file directly.")
        return f.read(), info


def version(raw):
    return hashlib.sha256(raw).hexdigest()


def writable(path, info):
    return (
        info.st_uid == os.geteuid() and os.access(path, os.W_OK) and os.access(path.parent, os.W_OK)
    )


def save(path, expected, edits):
    raw, info = snapshot(path)
    conflict = "The file changed on disk. Choose Reload & review to compare."
    if version(raw) != expected:
        raise Problem(conflict)
    if not writable(path, info):
        raise Problem("The notebook or its folder is read only.")
    updated = patch(raw, edits)
    if updated == raw:
        return expected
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
    return version(updated)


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


def stored_outputs(cells):
    # Never send a rich MIME bundle to the editor. A PNG takes priority over
    # the text representation of the same figure. Other results use plain text.
    for index, cell in enumerate(cells):
        if cell.get("cell_type") != "code":
            continue
        lines = []
        for output in cell.get("outputs", []):
            data = output.get("data", {})
            if "image/png" in data:
                try:
                    encoded = "".join(multiline(data["image/png"]).split())
                    png = base64.b64decode(encoded, validate=True)
                    if png.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR") and len(png) >= 24:
                        width, height = struct.unpack(">II", png[16:24])
                        if lines:
                            yield {"index": index, "text": "\n".join(lines)}
                            lines.clear()
                        yield {"index": index, "png": encoded, "width": width, "height": height}
                        continue
                except (binascii.Error, ValueError, Problem):
                    pass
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


def output_page(path, revision, part=0):
    if type(part) is not int or part < 0:
        raise Problem("Invalid output part.")
    raw, _ = snapshot(path)
    if version(raw) != revision:
        raise Problem("The file changed on disk. Choose Reload & review to load the new outputs.")
    _, book = validate(raw)
    outputs = list(stored_outputs(book["cells"]))
    data = json.dumps(outputs, ensure_ascii=True, separators=(",", ":"))
    start = part * PART_SIZE
    if start >= len(data):
        raise Problem("Invalid output part.")
    if len(data) <= PART_SIZE:
        return {"revision": revision, "outputs": outputs}
    end = start + PART_SIZE
    return {"revision": revision, "outputPart": data[start:end], "more": end < len(data)}


def preview(path, revision, sources, include_outputs):
    if (
        not isinstance(sources, list)
        or not all(isinstance(s, str) for s in sources)
        or not isinstance(revision, str)
        or type(include_outputs) is not bool
    ):
        raise Problem("Invalid preview request.")
    result = output_page(path, revision) if include_outputs else {"revision": revision}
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


def schema(properties):
    return {
        "type": "object",
        "properties": properties,
        "required": list(properties),
        "additionalProperties": False,
    }


def tool(name, title, inputs, entry=False):
    meta = {"ui": {"visibility": ["app"]}}
    if entry:
        meta["ui"]["resourceUri"] = VIEW["uri"]
        meta["openai/ui"] = {"entrypoints": [{"type": "file", "extensions": [".ipynb"]}]}
    return {
        "name": name,
        "title": title,
        "description": title,
        "inputSchema": schema(inputs),
        "_meta": meta,
    }


STRING = {"type": "string"}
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
        {
            "revision": STRING,
            "edits": {
                "type": "array",
                "items": schema({"index": {"type": "integer"}, "text": STRING}),
            },
        },
    ),
]


def call(params):
    name = params.get("name")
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
    if name == "read_notebook_cells" and args == {}:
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
        data = output_page(path, args["revision"], args["part"])
    elif name == "save_notebook_markdown" and set(args) == {"revision", "edits"}:
        data = {"revision": save(path, args["revision"], args["edits"])}
    else:
        raise Problem("Unknown command or invalid arguments.")
    return {"content": [], "_meta": data}


def page():
    def read(name):
        return (ROOT / name).read_text(encoding="utf-8")

    template = re.sub(
        r"/\* ([a-z]+\.js|editor\.css) \*/", lambda m: read(m[1]), read("editor.html")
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
