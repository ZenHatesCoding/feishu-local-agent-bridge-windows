"""Hermes gateway hook for the local Feishu collaboration Hub.

This adapter uses only the Python standard library and never changes Hermes
sessions, model configuration, credentials, or tools. The pilot gateway copy
allows this hook to enrich ``message_full`` and cancel unauthorized bot wakes.
"""

from __future__ import annotations

import hashlib
import errno
import json
import os
import datetime
import re
import shutil
import subprocess
import tempfile
import threading
import asyncio
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any


_RUN_BY_SESSION: dict[str, tuple[str, str]] = {}
_MEMORY_BY_SESSION: dict[str, str] = {}


def _memory_command(mode: str, scope: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
    node = os.environ.get("LARK_MEMORY_NODE_BIN", "node")
    cli = os.environ.get("LARK_MEMORY_CLI", "")
    if not cli:
        raise RuntimeError("Worker memory CLI is not configured")
    arguments = [node, cli, "memory", mode, "--scope", scope]
    temporary = None
    try:
        if payload is not None:
            with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", suffix=".json", delete=False) as handle:
                json.dump(payload, handle, ensure_ascii=False)
                temporary = handle.name
            arguments.extend(["--file", temporary])
        env = dict(os.environ)
        env.pop("LARK_MEMORY_BINDING", None)
        result = subprocess.run(arguments, env=env, capture_output=True, text=True, encoding="utf-8", timeout=150, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        if result.returncode:
            raise RuntimeError("Worker topic memory command failed: " + mode)
        return json.loads(result.stdout)
    finally:
        if temporary:
            os.unlink(temporary)

_FILE_PATTERNS = (
    re.compile(r"MEDIA:\s*([^\r\n]+)", re.IGNORECASE),
    re.compile(r"\[[^\]]*\]\((?:file://)?([^\)]+)\)"),
    re.compile(r"`((?:[A-Za-z]:\\|/)[^`]+)`"),
    re.compile(
        r"((?:[A-Za-z]:\\|/)[^\r\n\"<>|]+?\."
        r"(?:pptx?|docx?|xlsx?|pdf|zip|csv|tsv|md|txt|png|jpe?g|gif|webp))\b",
        re.IGNORECASE,
    ),
)


def _settings() -> tuple[str, str, str, str]:
    url = os.environ.get("LARK_COLLAB_HUB_URL", "").rstrip("/")
    token = os.environ.get("LARK_COLLAB_HUB_TOKEN", "")
    tenant = os.environ.get("LARK_COLLAB_TENANT_KEY", "")
    agent = os.environ.get("LARK_COLLAB_AGENT_ID", "")
    if not url or not token or not tenant or not agent:
        raise RuntimeError("collaboration Hub environment is incomplete")
    return url, token, tenant, agent


def _safe_segment(value: str) -> str:
    safe = re.sub(r"[^A-Za-z0-9._-]", "_", value)
    return safe or "_"


def _conversation_thread(context: dict[str, Any]) -> str:
    thread = str(context.get("thread_id") or "")
    # Some Hermes versions use a message ID as a synthetic session key.
    if thread == str(context.get("message_id") or ""):
        thread = ""
    return thread or "_chat"


def _conversation_scope(context: dict[str, Any]) -> str:
    chat = str(context.get("chat_id") or "")
    thread = _conversation_thread(context)
    return chat if thread == "_chat" else f"{chat}:{thread}"


def _record_local_topic(context: dict[str, Any], kind: str, content: str) -> None:
    """Record only what this node's Hermes gateway actually observed."""
    root = os.environ.get("LARK_COLLAB_NODE_LEDGER_ROOT", "").strip()
    chat_id = str(context.get("chat_id") or "")
    if not root or not chat_id:
        return
    scope = _conversation_scope(context)
    thread_id = _conversation_thread(context)
    message_id = str(context.get("message_id") or context.get("session_id") or "")
    identity = f"{kind}:{message_id}" if message_id else f"{kind}:{hashlib.sha256(content.encode('utf-8')).hexdigest()[:24]}"
    record = {
        "id": identity,
        "scope": scope,
        "recordedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "kind": "bot-result" if kind == "bot-result" else "message",
        "messageId": message_id or None,
        "senderId": str(context.get("user_id") or "") or None,
        "content": content,
        "authorAgentId": os.environ.get("LARK_COLLAB_AGENT_ID", ""),
    }
    try:
        # The bridge reads <root>/collaboration/topics/<chatId>/<threadId>.jsonl
        # (one file per topic, one root per agent). A bare
        # <root>/local-topic-ledger.jsonl is never read, which used to make every
        # Hermes observation invisible to the local-context query.
        topics_dir = os.path.join(root, "collaboration", "topics", _safe_segment(chat_id))
        os.makedirs(topics_dir, exist_ok=True)
        journal = os.path.join(topics_dir, f"{_safe_segment(thread_id)}.jsonl")
        with open(journal, "a", encoding="utf-8") as handle:
            handle.write(json.dumps(record, ensure_ascii=False) + "\n")
    except OSError:
        pass
    if os.environ.get("LARK_MEMORY_ENABLED") == "1":
        try:
            _memory_command("observe", scope, {
                "origin": identity, "kind": kind, "content": content,
                "actor": "agent" if kind == "bot-result" or context.get("is_bot") else "human",
            })
        except Exception:
            pass  # The JSONL record above stays authoritative and can be re-imported.


def _request(path: str, *, body: dict[str, Any] | None = None) -> dict[str, Any]:
    url, token, _, _ = _settings()
    payload = None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(
        f"{url}{path}",
        data=payload,
        method="GET" if body is None else "POST",
        headers={
            "Authorization": f"Bearer {token}",
            **({} if payload is None else {"Content-Type": "application/json"}),
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Hub returned HTTP {exc.code}: {detail[:300]}") from exc


def _task_id(tenant: str, chat_id: str, thread_id: str) -> str:
    canonical = f"{tenant}\0{chat_id}\0{thread_id}".encode("utf-8")
    return f"task_{hashlib.sha256(canonical).hexdigest()[:24]}"


def _artifact_root() -> str:
    root = os.environ.get("LARK_COLLAB_ARTIFACT_ROOT", "").strip()
    if not root:
        raise RuntimeError("LARK_COLLAB_ARTIFACT_ROOT is required")
    return root


def _paths_in_text(text: str) -> list[str]:
    paths: list[str] = []
    seen: set[str] = set()
    for pattern in _FILE_PATTERNS:
        for match in pattern.finditer(text):
            candidate = match.group(1).strip().strip("'\" ").rstrip(".,;:)]}")
            if candidate.startswith("file:///"):
                candidate = candidate[8:]
            candidate = os.path.abspath(os.path.expanduser(candidate))
            key = os.path.normcase(candidate)
            if key not in seen and os.path.isfile(candidate):
                seen.add(key)
                paths.append(candidate)
    return paths


def _replace_with_retry(source: str, target: str) -> None:
    deadline = time.monotonic() + 1.0
    while True:
        try:
            os.replace(source, target)
            return
        except OSError as error:
            if (error.errno not in (errno.EPERM, errno.EACCES, errno.EBUSY)
                    and getattr(error, "winerror", None) not in (5, 32, 33)) or time.monotonic() >= deadline:
                raise
            time.sleep(0.025)


def _snapshot_artifact(task_id: str, path: str) -> dict[str, Any]:
    digest = hashlib.sha256()
    with open(path, "rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    sha256 = digest.hexdigest()
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", os.path.basename(path)).strip()
    name = (name or "artifact.bin")[:180]
    artifact_dir = os.path.join(
        _artifact_root(),
        re.sub(r"[^A-Za-z0-9._-]", "_", task_id)[:120],
        sha256,
    )
    os.makedirs(artifact_dir, exist_ok=True)
    local_path = os.path.join(artifact_dir, name)
    if not os.path.isfile(local_path):
        fd, temp_path = tempfile.mkstemp(prefix=".artifact-", suffix=".tmp", dir=artifact_dir)
        os.close(fd)
        try:
            shutil.copy2(path, temp_path)
            _replace_with_retry(temp_path, local_path)
        finally:
            if os.path.exists(temp_path):
                os.remove(temp_path)
    return {
        "id": f"artifact_{sha256[:24]}",
        "name": name,
        "kind": _kind_for_name(name),
        "localPath": local_path,
        "sha256": sha256,
        "size": os.path.getsize(local_path),
    }


def _kind_for_name(name: str) -> str:
    extension = os.path.splitext(name)[1].lower()
    if extension in {".ppt", ".pptx", ".key"}:
        return "presentation"
    if extension in {".doc", ".docx", ".md", ".txt"}:
        return "document"
    if extension in {".xls", ".xlsx", ".csv", ".tsv"}:
        return "spreadsheet"
    if extension in {".png", ".jpg", ".jpeg", ".gif", ".webp"}:
        return "image"
    if extension == ".pdf":
        return "pdf"
    return "file"


def _register_artifacts(task_id: str, agent_id: str, text: str, source: str) -> None:
    for path in _paths_in_text(text):
        artifact = _snapshot_artifact(task_id, path)
        _request("/v1/events", body={
            "type": "artifact",
            "idempotencyKey": f"artifact-{source}:{task_id}:{agent_id}:{artifact['id']}",
            "taskId": task_id,
            "actorAgentId": agent_id,
            "artifact": artifact,
        })


def _pending_dispatch(task_id: str, agent_id: str) -> dict[str, Any] | None:
    payload = _request(f"/v1/dispatches/agents/{urllib.parse.quote(agent_id)}")
    matches = [
        item for item in payload.get("dispatches", [])
        if item.get("taskId") == task_id and item.get("status") == "pending"
    ]
    return max(matches, key=lambda item: int(item.get("sequence", 0)), default=None)


def _wait_for_dispatch(task_id: str, agent_id: str) -> dict[str, Any] | None:
    """Wait for the canonical coordinator write to reach the Hub.

    Hermes is an execution endpoint, never a second event writer, when the
    Pilot enables the silent coordinator.  A short bounded wait tolerates the
    normal race between the coordinator and this bot's Feishu callback.
    """
    deadline = time.monotonic() + 10
    delay = 0.1
    while True:
        dispatch = _pending_dispatch(task_id, agent_id)
        if dispatch is not None or time.monotonic() >= deadline:
            return dispatch
        time.sleep(delay)
        delay = min(delay * 1.5, 1.0)


def _observed_human_targets(context: dict[str, Any], agent_id: str) -> list[str]:
    """Resolve the complete structured mention list shipped with this event."""
    try:
        roster = json.loads(os.environ.get("LARK_COLLAB_AGENT_ROSTER", "[]"))
    except json.JSONDecodeError:
        roster = []
    targets: list[str] = []
    for mention in context.get("mentions") or []:
        if not isinstance(mention, dict):
            continue
        candidates = {str(mention.get(key) or "").strip().lower() for key in ("openId", "open_id", "name")}
        for agent in roster if isinstance(roster, list) else []:
            if not isinstance(agent, dict):
                continue
            identities = [agent.get("id"), agent.get("displayName"), *(agent.get("aliases") or [])]
            if any(str(identity or "").strip().lower() in candidates for identity in identities):
                target = str(agent.get("id") or "").strip()
                if target and target not in targets:
                    targets.append(target)
    if bool(context.get("mentioned_bot")) and agent_id not in targets:
        targets.append(agent_id)
    return targets


def _submit_inbound(context: dict[str, Any], task_id: str, agent_id: str) -> dict[str, Any] | None:
    message_id = str(context.get("message_id") or "")
    message = str(context.get("message_full") or context.get("message") or "(empty message)")
    is_bot = bool(context.get("is_bot"))
    if is_bot:
        if not bool(context.get("mentioned_bot")):
            return None
        return _wait_for_dispatch(task_id, agent_id)

    # The canonical coordinator parses the complete structured mention list
    # once and creates every fan-out dispatch.  Do not reduce that list to
    # Hermes alone by writing a competing event from this callback.
    if os.environ.get("LARK_COLLAB_EVENT_SOURCE", "distributed") == "coordinator":
        if not bool(context.get("mentioned_bot")):
            return None
        return _wait_for_dispatch(task_id, agent_id)

    _, _, tenant, _ = _settings()
    stable_id = message_id or hashlib.sha256(
        f"{context.get('session_id')}\0{message}".encode("utf-8")
    ).hexdigest()[:24]
    result = _request("/v1/events", body={
        "type": "message",
        "idempotencyKey": f"feishu-message:{stable_id}",
        "address": {
            "tenantKey": tenant,
            "chatId": str(context.get("chat_id") or ""),
            "threadId": _conversation_thread(context),
        },
        "messageId": stable_id,
        "actor": {
            "type": "human",
            "id": str(context.get("user_id") or "unknown"),
        },
        "content": message[:100_000],
        "targetAgentIds": _observed_human_targets(context, agent_id) if context.get("mentioned_bot") else [],
    })
    if not bool(context.get("mentioned_bot")):
        return None
    return next(
        (item for item in result.get("dispatches", []) if item.get("targetAgentId") == agent_id),
        None,
    ) or _pending_dispatch(task_id, agent_id)


def _on_start(context: dict[str, Any]) -> None:
    if context.get("platform") != "feishu" or context.get("chat_type") in {"p2p", "dm", "private"}:
        return
    if not context.get("chat_id") or (not context.get("thread_id") and context.get("chat_type") not in {"group", "forum", "topic", "topic_group"}):
        return
    _, _, tenant, agent_id = _settings()
    task_id = _task_id(tenant, str(context.get("chat_id") or ""), _conversation_thread(context))
    message = str(context.get("message_full") or context.get("message") or "")
    _record_local_topic(context, "message", message)
    dispatch = _submit_inbound(context, task_id, agent_id)
    if dispatch is None:
        context["cancel"] = True
        return

    _register_artifacts(task_id, agent_id, message, "inbound")

    dispatch_id = str(dispatch["id"])
    encoded_task = urllib.parse.quote(task_id)
    encoded_agent = urllib.parse.quote(agent_id)
    encoded_dispatch = urllib.parse.quote(dispatch_id)
    projection = _request(
        f"/v1/tasks/{encoded_task}/prompt-context"
        f"?agentId={encoded_agent}&dispatchId={encoded_dispatch}"
    )
    prompt_context = str(projection.get("promptContext") or "")
    if not prompt_context:
        raise RuntimeError("Hub returned an empty collaboration prompt context")
    context["message_full"] = (
        f"{prompt_context}\n\n"
        f"{message}"
    )
    if os.environ.get("LARK_MEMORY_ENABLED") == "1":
        scope = _conversation_scope(context)
        try:
            prepared = _memory_command("prepare", scope)
        except Exception:
            context["cancel"] = True
            raise
        binding_file = str(prepared["bindingFile"])
        context["message_full"] = str(prepared["prompt"]) + "\nFor this Hermes turn, every memory tool command must include --binding " + json.dumps(binding_file) + "\n\n" + context["message_full"]
        _MEMORY_BY_SESSION[str(context.get("session_id") or "")] = binding_file
    session_id = str(context.get("session_id") or "")
    if session_id:
        _RUN_BY_SESSION[session_id] = (task_id, dispatch_id)
    _request(f"/v1/dispatches/{urllib.parse.quote(str(dispatch['id']))}/ack", body={
        "agentId": agent_id,
        "status": "accepted",
        "idempotencyKey": f"accept:{dispatch['id']}:{context.get('message_id') or session_id}",
    })


def _on_end(context: dict[str, Any]) -> None:
    session_id = str(context.get("session_id") or "")
    run = _RUN_BY_SESSION.pop(session_id, None)
    response = str(context.get("response_full") or context.get("response") or "").strip()
    if not run:
        return
    task_id, dispatch_id = run
    _, _, _, agent_id = _settings()
    if not response:
        _request(f"/v1/dispatches/{urllib.parse.quote(dispatch_id)}/ack", body={
            "agentId": agent_id,
            "status": "failed",
            "idempotencyKey": f"fail:{dispatch_id}:{session_id}",
        })
        return
    _record_local_topic(context, "bot-result", response)
    if _MEMORY_BY_SESSION.pop(session_id, None) and os.environ.get("LARK_MEMORY_BACKGROUND") != "0":
        scope = _conversation_scope(context)
        def maintain_memory() -> None:
            try:
                _memory_command("maintain", scope)
            except Exception:
                pass  # Persisted originals remain; next prepare retries maintenance.
        threading.Thread(target=maintain_memory, daemon=True).start()
    _register_artifacts(task_id, agent_id, response, "outbound")
    digest = hashlib.sha256(response.encode("utf-8")).hexdigest()[:24]
    _request("/v1/events", body={
        "type": "return",
        "idempotencyKey": f"agent-result:{agent_id}:{session_id}:{digest}",
        "taskId": task_id,
        "actorAgentId": agent_id,
        "causedByDispatchId": dispatch_id,
        "content": response[:100_000],
    })
    _request(f"/v1/dispatches/{urllib.parse.quote(dispatch_id)}/ack", body={
        "agentId": agent_id,
        "status": "completed",
        "idempotencyKey": f"complete:{dispatch_id}:{session_id}",
    })


async def handle(event_type: str, context: dict[str, Any]) -> None:
    if event_type == "message:observed":
        await asyncio.to_thread(_on_observation, context)
    elif event_type == "agent:start":
        await asyncio.to_thread(_on_start, context)
    elif event_type == "agent:end":
        await asyncio.to_thread(_on_end, context)


def _on_observation(context: dict[str, Any]) -> None:
    # The native adapter invokes this only after group admission, before its
    # mention gate. No session, model call, typing indicator or reply is created.
    if context.get("platform") != "feishu" or context.get("chat_type") not in {"group", "topic_group", "topic"}:
        return
    if not context.get("chat_id") or context.get("mentioned_bot"):
        return
    _, _, tenant, agent_id = _settings()
    _record_local_topic(context, "message", str(context.get("message_full") or context.get("message") or ""))
    _submit_inbound(context, _task_id(tenant, str(context["chat_id"]), _conversation_thread(context)), agent_id)
