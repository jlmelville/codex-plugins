"""Launch the real helper inside the hosted runner's existing network namespace."""

import os
import socket
import sys

# Hosted Ubuntu blocks nested user namespaces. Both the browser and the
# protocol suite enter here only after the workflow has dropped privileges.
if os.geteuid() == 0 or {name for _, name in socket.if_nameindex()} != {"lo"}:
    sys.exit("CI must run unprivileged in a loopback-only network namespace.")
if sys.argv[1] == "web-editor":
    os.execvp("node", ["node", "./server/main.mjs"])
if sys.argv[1] != "notebook-editor":
    sys.exit("Unknown editor")
python = "/usr/bin/python3"
os.execv(python, [python, "-I", "-B", "-S", "./server.py"])
