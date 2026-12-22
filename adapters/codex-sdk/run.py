"""Translate Feishu bridge events to one official Codex SDK turn. No session store."""
import json
import os
import sys
import shutil
import threading

from openai_codex import ApprovalMode, Codex, CodexConfig, LocalImageInput, Sandbox, TextInput

output_lock = threading.Lock()


def emit(kind, **fields):
    with output_lock:
        print(json.dumps(dict(type=kind, **fields), ensure_ascii=True), flush=True)


def messages():
    # Do not hold a buffered stdin lock during interpreter shutdown.
    buf = bytearray()
    while chunk := os.read(sys.stdin.fileno(), 65536):
        buf.extend(chunk)
        while (end := buf.find(b"\n")) >= 0:
            yield bytes(buf[:end])
            del buf[:end + 1]


def controls(turn):
    for raw in incoming:
        request = json.loads(raw)
        try:
            if request["op"] == "stop":
                turn.interrupt()
                return
            turn.steer(request["text"])
            emit("ack", id=request["id"])
        except Exception:
            emit("ack", id=request.get("id"), error=True)
    try:
        turn.interrupt()
    except Exception:
        pass


def run(req):
    binary = req["binary"]
    # CodexConfig expects an executable path. Resolve bare launcher names
    # against absolute PATH entries only, never against a task workspace.
    if not os.path.dirname(binary):
        names = [binary]
        if os.name == "nt" and not os.path.splitext(binary)[1]:
            names = [binary + ext for ext in (".exe", ".cmd", ".bat")]
        for directory in os.get_exec_path():
            if not os.path.isabs(directory):
                continue
            found = next((path for name in names
                          if (path := shutil.which(os.path.join(directory, name)))), None)
            if found:
                binary = found
                break
        else:
            raise FileNotFoundError("Configured Codex launcher is missing from PATH")
    sandbox = req["sandbox"]
    options = dict(cwd=os.getcwd(), approval_mode=ApprovalMode.deny_all,
                   sandbox=Sandbox.full_access if sandbox == "danger-full-access" else Sandbox(sandbox),
                   config={"project_doc_max_bytes": 0} if req["ignoreRules"] else None)
    if req.get("model"):
        options["model"] = req["model"]
    config = CodexConfig(codex_bin=binary, cwd=os.getcwd(), config_overrides=(
        "model_auto_compact_token_limit=" + str(int(os.getenv("LARK_CODEX_AUTO_COMPACT_TOKENS", "96000"))),
        "tool_output_token_limit=" + str(int(os.getenv("LARK_CODEX_TOOL_OUTPUT_TOKENS", "4096"))),
        'shell_environment_policy.inherit="all"',
        'shell_environment_policy.set.CODEX_CLI_PATH=' + json.dumps(binary, ensure_ascii=False),
    ))
    with Codex(config) as client:
        if req.get("threadId"):
            thread = client.thread_resume(req["threadId"], **options)
            if thread.id != req["threadId"]:
                raise RuntimeError("Unexpected thread on resume")
        else:
            thread = client.thread_start(**options)
        inputs = [TextInput(req["prompt"])]
        inputs.extend(LocalImageInput(path) for path in req.get("images", []))
        turn = thread.turn(inputs)
        emit("system", threadId=thread.id, cwd=os.getcwd())
        threading.Thread(target=controls, args=(turn,), daemon=True).start()
        answer = fallback = ""
        for event in turn.stream():
            data = event.payload
            if getattr(data, "thread_id", thread.id) != thread.id:
                continue
            if event.method == "turn/completed" and data.turn.id == turn.id:
                status = data.turn.status.value
                if status == "failed":
                    raise RuntimeError(data.turn.error.message if data.turn.error else "Turn failed")
                if status == "interrupted":
                    emit("done", threadId=thread.id, terminationReason="interrupted")
                    return
                if status != "completed" or not (answer or fallback):
                    raise RuntimeError("Codex finished without a final response")
                emit("text", delta=answer or fallback)
                emit("done", threadId=thread.id, terminationReason="normal")
                return
            if event.method == "thread/tokenUsage/updated":
                usage = data.token_usage.last
                emit("usage", inputTokens=usage.input_tokens, outputTokens=usage.output_tokens,
                     cachedInputTokens=usage.cached_input_tokens)
            if event.method in ("item/started", "item/completed"):
                item = data.item.model_dump(mode="json", by_alias=True)
                finished = event.method == "item/completed"
                if item["type"] == "commandExecution":
                    if finished:
                        emit("tool_result", id=item["id"], output=item.get("aggregatedOutput") or "",
                             isError=item.get("exitCode") != 0)
                    else:
                        emit("tool_use", id=item["id"], name="shell", input={"command": item["command"]})
                elif finished and item["type"] == "agentMessage":
                    if item.get("phase") == "final_answer":
                        answer = item["text"]
                    elif item.get("phase") is None:
                        fallback = item["text"]
                emit("activity")
            elif event.method.endswith("/delta"):
                emit("activity")


if __name__ == "__main__":
    try:
        incoming = messages()
        run(json.loads(next(incoming)))
    except Exception as exc:
        emit("error", message=f"Codex SDK {type(exc).__name__}: {str(exc)[:350]}", terminationReason="failed")
        sys.exit(1)
