"""Exercise the registered launcher with real files, Git and Pandoc."""

import json
import os
import runpy
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
CATALOG = json.loads((ROOT / ".agents/plugins/marketplace.json").read_bytes())
ENTRY = next(p for p in CATALOG["plugins"] if p["name"] == "notebook-editor")
PLUGIN = ROOT / ENTRY["source"]["path"]
MANIFEST = json.loads((PLUGIN / "plugin.json").read_bytes())
SERVER = json.loads((PLUGIN / "mcp.json").read_bytes())["mcpServers"][ENTRY["name"]]
COMMAND = [SERVER["command"], *SERVER.get("args", [])]
if os.environ.get("CI_NETNS") == "1":
    COMMAND = ["/usr/bin/python3", "-I", "-B", "-S", str(ROOT / "tests/ci_netns.py"), ENTRY["name"]]
FIXTURE = r"""{
 "metadata":{"source":"leave this alone"},
 "cells":[
   {"metadata":{"source":"leave this alone"},"source":"One \u03b1","cell_type":"markdown","id":"a"},
   {"cell_type":"code","metadata":{},"source":["print(42)"],"execution_count":1,
    "outputs":[{"data":{"text/html":"<script>secretOutput()</script>"},"metadata":{},"output_type":"display_data"}]},
   {"cell_type":"markdown","source":[
     "Old\r\n",
     "text"
    ],"metadata":{}},
   {"cell_type":"markdown","source":[],"metadata":{}},
   {"cell_type":"markdown","metadata":{"editable":false},"source":"Locked"},
   {"cell_type":"raw","metadata":{},"source":"Raw"}
 ],"nbformat":4,"nbformat_minor":2
}"""


class TestPreviewBudget(unittest.TestCase):
    def test_output_transfer_reuses_work_but_checks_each_part(self):
        plugin = runpy.run_path(str(PLUGIN / "server.py"))
        transfer = plugin["transfer"]
        self.addCleanup(transfer.clear)
        book = json.loads(FIXTURE)
        text = "A long result. " * 30
        book["cells"][1]["outputs"] = [{"output_type": "stream", "text": text}]
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "result.ipynb"
            path.write_text(json.dumps(book))
            version = plugin["version"](path.read_bytes())
            state = transfer.page.__globals__
            extract = Mock(wraps=plugin["stored_outputs"])
            with patch.dict(state, PART_SIZE=100, stored_outputs=extract):
                parts = []
                while True:
                    page = transfer.page(path, version, len(parts))
                    parts.append(page["outputPart"])
                    if not page["more"]:
                        break
                self.assertGreater(len(parts), 1)
                self.assertEqual(json.loads("".join(parts)), [{"index": 1, "text": text}])
                extract.assert_called_once()
                self.assertFalse(transfer.pending)

                transfer.page(path, version)
                path.write_text(json.dumps(book) + "\n")
                with self.assertRaisesRegex(plugin["Problem"], "changed on disk"):
                    transfer.page(path, version, 1)
                self.assertFalse(transfer.pending)

    def test_budget_includes_escaped_markdown_and_stored_output(self):
        # Simulate Pandoc expansion with a small byte limit. Non-ASCII text
        # takes six bytes per character in the server's ASCII JSON lines.
        plugin = runpy.run_path(str(PLUGIN / "server.py"))
        preview = plugin["preview"]
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "preview.ipynb"
            book = json.loads(FIXTURE)
            book["cells"][1]["outputs"].append(
                {"output_type": "stream", "name": "stdout", "text": "y" * 300}
            )
            path.write_text(json.dumps(book))
            revision = plugin["version"](path.read_bytes())
            with patch.dict(
                preview.__globals__,
                PREVIEW_LIMIT=800,
                render_markdown=lambda source: "α" * len(source),
            ):
                small = "x" * 100
                self.assertEqual(preview(path, revision, [small], False)["html"], ["α" * 100])
                self.assertTrue(preview(path, revision, [small, small], False)["split"])
                with self.assertRaisesRegex(plugin["Problem"], "stored outputs separately"):
                    preview(path, revision, [small], True)
                with self.assertRaisesRegex(plugin["Problem"], "cell exceeds"):
                    preview(path, revision, [small * 2], False)


class TestNotebook(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.file = Path(self.tmp.name) / "A notebook.ipynb"
        self.raw = ("\ufeff" + FIXTURE.replace("\n", "\r\n") + "\r\n").encode()
        self.file.write_bytes(self.raw)
        self.file.chmod(0o640)
        self.install = self.file.parent / "plugin"
        shutil.copytree(PLUGIN, self.install)
        self.process = subprocess.Popen(
            COMMAND,
            cwd=self.install,
            env={**os.environ, "PLUGIN_ROOT": str(self.install), "PLUGIN_DATA": ""},
            text=True,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
        )
        self.addCleanup(self.close)
        self.info = self.rpc("initialize", {})["serverInfo"]

    def close(self):
        self.process.stdin.close()
        self.process.wait(timeout=5)
        self.process.stdout.close()
        self.assertEqual(self.process.returncode, 0)

    def rpc(self, method, params):
        req = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
        self.process.stdin.write(json.dumps(req) + "\n")
        self.process.stdin.flush()
        line = self.process.stdout.readline()
        self.assertTrue(line, "Notebook Editor stopped. Check the launcher diagnostics.")
        return json.loads(line)["result"]

    def tool(self, name="read_notebook_cells", args=None, path=None):
        return self.rpc(
            "tools/call",
            {
                "name": name,
                "arguments": args or {},
                "_meta": {"openai/resource": {"path": str(path or self.file)}},
            },
        )

    def write(self, revision, *edits, **extra):
        return self.tool(
            "save_notebook_markdown",
            {
                "revision": revision,
                "edits": [{"index": i, "text": value} for i, value in edits],
                **extra,
            },
        )

    def test_registration_and_omitted_output(self):
        self.assertEqual(self.info, {"name": ENTRY["name"], "version": MANIFEST["version"]})
        tools = self.rpc("tools/list", {})["tools"]
        for tool in tools:
            self.assertEqual(tool["_meta"]["ui"]["visibility"], ["app"])
        self.assertEqual(tools[0]["title"], "Notebook Editor")
        self.assertEqual(tools[0]["_meta"]["openai/ui"]["entrypoints"][0]["extensions"], [".ipynb"])
        html = self.rpc("resources/read", {"uri": tools[0]["_meta"]["ui"]["resourceUri"]})[
            "contents"
        ][0]["text"]
        self.assertIn((PLUGIN / "vendor/codemirror.js").read_text(), html)
        result = self.tool()
        self.assertEqual(result["content"], [])
        self.assertNotIn("secretOutput", str(result))
        self.assertEqual(result["_meta"]["cells"][0]["text"], "One α")
        self.assertFalse(result["_meta"]["cells"][4]["editable"])
        self.assertEqual(self.file.read_bytes(), self.raw)

    def test_arrange_preserves_original_tokens_and_only_rekeys_copies(self):
        # A nested ID, escapes, BOM and CRLF distinguish splicing from reserialization.
        raw = self.raw.replace(b'"nbformat_minor":2', b'"nbformat_minor":5')
        for i in range(1, 6):
            raw = raw.replace(b'{"cell_type":', b'{"id":"c%d","cell_type":' % i, 1)
        raw = raw.replace(b'{"id":"c1",', b'{"extra":{"id":"nested"},"id":"c1",')
        self.file.write_bytes(raw)
        before = json.loads(raw)["cells"]
        order = [
            {"op": "move", "index": 5},
            {"op": "insert", "text": "New ✨"},
            {"op": "copy", "index": 1},
            *({"op": "keep", "index": i} for i in range(5)),
        ]
        request = {"revision": self.tool()["_meta"]["revision"], "edits": [], "order": order}
        result = self.tool("arrange_notebook_cells", request)["_meta"]
        saved = self.file.read_bytes()
        rows = json.loads(saved)["cells"]
        self.assertEqual(len(set(result["ids"])), len(order))
        self.assertEqual([c["id"] for c in rows], result["ids"])
        self.assertEqual(rows[0], before[5])
        self.assertEqual(rows[1]["source"], "New ✨")
        self.assertEqual(rows[2], {**before[1], "id": rows[2]["id"]})
        self.assertEqual(rows[3:], before[:5])
        self.assertIn(
            raw[raw.index(b'{"metadata":{"source"') : raw.index(b',\r\n   {"id":"c5"')], saved
        )
        self.assertTrue(saved.startswith(raw[: raw.index(b"[") + 1]))
        self.assertTrue(saved.endswith(raw[raw.index(b"\r\n ],") :]))
        self.assertTrue(self.tool("arrange_notebook_cells", request)["isError"])
        self.assertEqual(self.file.read_bytes(), saved)

    def test_arrange_rejects_deletion_injected_code_and_locked_moves(self):
        base = [{"op": "keep", "index": i} for i in range(6)]
        revision = self.tool()["_meta"]["revision"]
        for order in [
            base[:-1],
            base + [base[0]],
            base + [{"op": "copy", "index": True}],
            base + [{"op": "copy", "index": 1, "outputs": []}],
            base + [{"op": "insert", "text": "code", "cell_type": "code"}],
            [{"op": "move", "index": 4}, *base[:4], base[5]],
            list(reversed(base)),
        ]:
            with self.subTest(order=order):
                args = {"revision": revision, "edits": [], "order": order}
                self.assertTrue(self.tool("arrange_notebook_cells", args)["isError"])
                self.assertEqual(self.file.read_bytes(), self.raw)

    def test_preview_after_reinstall(self):
        # Codex can delete the server's working directory while a tab is open.
        shutil.rmtree(self.install)
        shutil.copytree(PLUGIN, self.install)
        (self.install / "literal.lua").write_text(
            'function Str(el) return pandoc.Str("reinstalled") end'
        )
        args = {
            "revision": self.tool()["_meta"]["revision"],
            "sources": ["Before"],
            "includeOutputs": False,
        }
        result = self.tool("preview_notebook", args)
        self.assertIn("reinstalled", result["_meta"]["html"][0])

    def test_example_preview_and_save(self):
        original = (ROOT / "examples/try-me.ipynb").read_bytes()
        self.file.write_bytes(original)
        data = self.tool()["_meta"]
        cells = [c for c in data["cells"] if c["editable"]]
        args = {
            "revision": data["revision"],
            "sources": [c["text"] for c in cells],
            "includeOutputs": True,
        }
        result = self.tool("preview_notebook", args)
        self.assertNotIn("isError", result, result.get("content"))
        preview = result["_meta"]
        self.assertIn("data-pos=", preview["html"][0])
        self.assertIn("<math ", preview["html"][1])
        self.assertIn("png", preview["outputs"][0])
        first = cells[0]
        self.write(data["revision"], (first["index"], first["text"].replace("winds", "turns")))
        self.assertEqual(self.file.read_bytes(), original.replace(b"winds around", b"turns around"))

    def test_preview_math_and_stored_outputs(self):
        png = (
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk"
            "+A8AAQUBAScY42YAAAAASUVORK5CYII="
        )
        book = json.loads(FIXTURE)
        outputs = book["cells"][1]["outputs"]
        outputs[0]["data"].update(
            {"image/png": [png[:30] + "\n", png[30:]], "text/plain": "duplicate"}
        )
        outputs.append({"output_type": "stream", "text": ["a\n", "b"]})
        original = json.dumps(book).encode()
        self.file.write_bytes(original)
        rev = self.tool()["_meta"]["revision"]
        args = {
            "revision": rev,
            "sources": ["Draft $x$.\n\n$$x^2$$", "<script>bad()</script>"],
            "includeOutputs": True,
        }
        result = self.tool("preview_notebook", args)
        self.assertEqual(result["content"], [])
        self.assertNotIn("secretOutput", str(result))
        meta = result["_meta"]
        self.assertEqual(
            meta["outputs"],
            [{"index": 1, "width": 1, "height": 1, "png": png}, {"index": 1, "text": "a\nb"}],
        )
        self.assertEqual(meta["html"][0].count("<math "), 2)
        self.assertIn('display="block"', meta["html"][0])
        self.assertNotIn("<script>", meta["html"][1])
        args.update(includeOutputs=False, sources=["**New**"])
        update = self.tool("preview_notebook", args)["_meta"]
        self.assertNotIn("outputs", update)
        self.assertEqual(len(update["html"]), 1)
        self.assertIn("<strong", update["html"][0])
        self.assertEqual(self.file.read_bytes(), original)

    def test_git_baseline_follows_markdown_ids_only(self):
        root = self.file.parent

        def git(*args):
            return subprocess.check_output(
                ["/usr/bin/git", *args],
                cwd=root,
                env={
                    "PATH": "/usr/bin:/bin",
                    "GIT_CONFIG_GLOBAL": "/dev/null",
                    "GIT_CONFIG_NOSYSTEM": "1",
                },
            )

        def review():
            return self.tool("review_notebook", {"revision": self.tool()["_meta"]["revision"]})

        git("init", "-q")
        self.assertTrue(review()["isError"])
        book = json.loads(FIXTURE)
        for i, item in enumerate(book["cells"]):
            item["id"] = str(i)
        self.file.write_text(json.dumps(book))
        git("add", "--", self.file.name)
        git(
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "commit",
            "-qm",
            "Baseline",
        )
        old = book["cells"]
        book["cells"] = [
            old[2],
            old[1],
            old[0],
            old[4],
            {"cell_type": "markdown", "id": "new", "source": "A new cell"},
        ]
        old[2]["source"] = "Edited"
        changed = json.dumps(book).encode()
        self.file.write_bytes(changed)
        git("add", "--", self.file.name)
        before = git("write-tree")
        result = review()
        self.assertEqual(result["content"], [])
        self.assertNotIn("secretOutput", str(result))
        self.assertNotIn("print(42)", str(result))
        meta = result["_meta"]
        self.assertEqual(meta["revision"], git("rev-parse", "HEAD").decode().strip())
        self.assertEqual(
            meta["originals"],
            [
                {"index": 0, "text": "Old\r\ntext"},
                {"index": 2, "text": "One α"},
                {"index": 3, "text": "Locked"},
            ],
        )
        self.assertEqual(meta["added"], [4])
        self.assertEqual(meta["removed"], [{"index": 3, "text": ""}])
        self.assertEqual(before, git("write-tree"))
        self.assertEqual(changed, self.file.read_bytes())
        rev = self.tool()["_meta"]["revision"]
        self.assertTrue(
            self.tool("review_notebook", {"revision": rev, "path": str(root)})["isError"]
        )
        old[2]["id"] = "0"
        self.file.write_text(json.dumps(book))
        self.assertTrue(review()["isError"])
        del old[2]["id"]
        self.file.write_text(json.dumps(book))
        self.assertTrue(review()["isError"])
        self.assertTrue(self.tool("review_notebook", {"revision": rev})["isError"])

    def test_large_output_parts_and_stale_read(self):
        # A single stored result bigger than the desktop's 16 MiB line limit.
        book = json.loads(FIXTURE)
        text = "x" * (16 * 1024 * 1024) + " end"
        outputs = book["cells"][1]["outputs"]
        outputs[0]["data"]["text/plain"] = "\x1b[34mfirst\x1b[0m\n"
        outputs.append({"output_type": "stream", "text": text})
        self.file.write_text(json.dumps(book))
        rev = self.tool()["_meta"]["revision"]
        page = self.tool(
            "preview_notebook", {"revision": rev, "sources": [], "includeOutputs": True}
        )
        parts = []
        while True:
            self.assertLess(len(json.dumps(page)) + 128, 16 * 1024 * 1024)
            meta = page["_meta"]
            self.assertEqual(meta["revision"], rev)
            parts.append(meta["outputPart"])
            if not meta["more"]:
                break
            page = self.tool("read_preview_part", {"revision": rev, "part": len(parts)})
        self.assertGreater(len(parts), 1)
        items = json.loads("".join(parts))
        self.assertTrue(items == [{"index": 1, "text": "first\n" + text}])
        self.file.write_bytes(self.raw)
        self.assertTrue(self.tool("read_preview_part", {"revision": rev, "part": 1})["isError"])
        self.assertEqual(self.file.read_bytes(), self.raw)

    def test_preview_requires_current_notebook_for_outputs(self):
        args = {"revision": self.tool()["_meta"]["revision"], "sources": [], "includeOutputs": True}
        self.assertTrue(self.tool("preview_notebook", args, path="relative.ipynb")["isError"])
        self.assertTrue(self.tool("preview_notebook", dict(args, path=str(self.file)))["isError"])
        self.file.write_bytes(self.raw + b"\n")
        self.assertTrue(self.tool("preview_notebook", args)["isError"])
        self.assertEqual(self.file.read_bytes(), self.raw + b"\n")

    def test_only_source_tokens_change(self):
        old = self.tool()["_meta"]["revision"]
        value = '}" \u03b2 <script> \\sum\n🐈'
        result = self.write(old, (0, value), (2, "Now\ntext"), (3, "New"))
        expected = self.raw.replace(
            rb'"One \u03b1"', json.dumps(value, ensure_ascii=False).encode()
        )
        expected = expected.replace(rb'"Old\r\n"', rb'"Now\r\n"').replace(
            b'"source":[]', b'"source":["New"]'
        )
        self.assertEqual(self.file.read_bytes(), expected)
        self.assertEqual(self.file.stat().st_mode & 0o777, 0o640)
        read = self.tool()["_meta"]
        self.assertEqual(read["revision"], result["_meta"]["revision"])
        self.assertEqual(read["cells"][0]["text"], value)
        self.assertEqual(read["cells"][2]["text"], "Now\r\ntext")
        self.assertTrue(self.write(old, (0, "Stale"))["isError"])
        self.assertEqual(self.file.read_bytes(), expected)

    def test_no_op_and_external_conflict(self):
        rev = self.tool()["_meta"]["revision"]
        self.assertEqual(self.write(rev, (0, "One α"), (2, "Old\ntext"))["_meta"]["revision"], rev)
        self.assertEqual(self.file.read_bytes(), self.raw)
        other = self.raw.replace(b"secretOutput", b"newOutput")
        self.file.write_bytes(other)
        self.assertTrue(self.write(rev, (0, "Stale"))["isError"])
        self.assertEqual(other, self.file.read_bytes())

    def test_rejects_entire_invalid_batch(self):
        rev = self.tool()["_meta"]["revision"]
        for i in [-1, 0, 1, 4, 5, 6, True, 1.5, "0"]:
            self.assertTrue(self.write(rev, (0, "First"), (i, "Other"))["isError"])
        self.assertTrue(self.write(rev, (0, "Edit"), path="elsewhere.ipynb")["isError"])
        self.assertEqual(self.file.read_bytes(), self.raw)

    def test_path_and_read_only_checks(self):
        link = self.file.with_name("link.ipynb")
        link.symlink_to(self.file)
        for path in [link, "relative.ipynb", "/tmp/input.txt"]:
            self.assertTrue(self.tool(path=path)["isError"])
        self.assertTrue(self.tool(args={"path": str(self.file)})["isError"])
        self.assertTrue(self.rpc("tools/call", {"name": "read_notebook_cells"})["isError"])
        self.file.chmod(0o444)
        meta = self.tool()["_meta"]
        self.assertFalse(meta["writable"])
        self.assertTrue(self.write(meta["revision"], (0, "Edit"))["isError"])
        self.assertEqual(self.file.read_bytes(), self.raw)

    def test_rejects_invalid_or_ambiguous_input(self):
        for text in [
            "{",
            "{}",
            '{"cells":[],"nbformat":3}',
            FIXTURE.replace('"source":[]', '"source":[],"source":"conflict"'),
        ]:
            self.file.write_text(text)
            self.assertTrue(self.tool()["isError"])
            self.assertEqual(self.file.read_text(), text)


if __name__ == "__main__":
    unittest.main()
