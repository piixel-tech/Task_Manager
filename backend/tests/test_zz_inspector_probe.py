"""TEMPORARY: drives the real MCP Inspector CLI against a live /mcp as admin, employee and client; writes everything it saw to PROBE_OUT."""
import asyncio, json, os, re, shutil
import httpx, uvicorn
from datetime import datetime, timedelta, timezone

from app.main import app
from app.models import LeaveRequest
from tests.test_mcp import every_call, token_for, server, world  # noqa: F401
from tests.test_chat import group, live, sent  # noqa: F401
from tests.test_tasks import team  # noqa: F401

PORT = 8011
OUT = os.environ["PROBE_OUT"]
NPX = shutil.which("npx.cmd") or shutil.which("npx")


async def inspector(token, *args):
    cmd = [NPX, "-y", "@modelcontextprotocol/inspector", "--cli", f"http://127.0.0.1:{PORT}/mcp", "--transport", "http", *args]
    if token:
        cmd += ["--header", f"Authorization: Bearer {token}"]
    p = await asyncio.create_subprocess_exec(*cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
    try:
        out, err = await asyncio.wait_for(p.communicate(), 90)
    except asyncio.TimeoutError:
        p.kill()
        return -1, "", "TIMEOUT"
    return p.returncode, out.decode(errors="replace"), err.decode(errors="replace")


async def test_probe(client, world):
    await sent(client, world.hana, world.chat, "CANARY-GROUP hello team")
    dm = await client.post("/chat/direct", json={"user_id": str(world.mia.id)}, headers=world.hana.headers)
    print("dm", dm.status_code, dm.text[:200])
    tokens = {w: (await token_for(client, getattr(world, w)))["token"] for w in ("admin", "mia", "cleo", "ollie")}
    results = {}
    cfg = uvicorn.Config(app, host="127.0.0.1", port=PORT, lifespan="off", log_level="warning")
    srv = uvicorn.Server(cfg)
    async with server():
        task = asyncio.create_task(srv.serve())
        await asyncio.sleep(2)
        sem = asyncio.Semaphore(4)

        async def run(who, role, key, *args):
            async with sem:
                results[f"{who}:{key}"] = await inspector(tokens[who], *args)

        jobs = []
        for who, role in (("admin", "admin"), ("mia", "employee"), ("cleo", "client"), ("ollie", "employee")):
            jobs.append(run(who, role, "tools/list", "--method", "tools/list"))
            for name, arguments in every_call(world, role).items():
                a = ["--method", "tools/call", "--tool-name", name]
                for k, v in arguments.items():
                    a += ["--tool-arg", f"{k}={json.dumps(v) if not isinstance(v, str) else v}"]
                jobs.append(run(who, role, name, *a))
        # no token / bad token / forbidden tool for a client
        async with httpx.AsyncClient() as h:
            for k, hd in (("none", {}), ("bad", {"Authorization": "Bearer tm_pat_nope"})):
                r = await h.post(f"http://127.0.0.1:{PORT}/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"}, headers={"Accept": "application/json, text/event-stream", **hd})
                results[f"{k}:raw"] = (r.status_code, r.text, dict(r.headers))
        jobs.append(run("cleo", "client", "working_now(forbidden)", "--method", "tools/call", "--tool-name", "working_now"))
        jobs.append(run("mia", "employee", "monthly_report_summary(forbidden)", "--method", "tools/call", "--tool-name", "monthly_report_summary", "--tool-arg", "person=Hana", "--tool-arg", "month=2026-11"))
        await asyncio.gather(*jobs)
        srv.should_exit = True
        await task
    json.dump(results, open(OUT, "w"), indent=1)
