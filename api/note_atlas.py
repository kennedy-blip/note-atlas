"""
NOTE-ATLAS Python 3.12 Knowledge Core & Sync API
Supports both:
  1) Vercel Python Serverless (`handler(BaseHTTPRequestHandler)`)
  2) Local HTTP Server (`python3 api/note_atlas.py --port 8000`)

Uses pure Python standard library + `python_atlas` engines so zero heavy third-party
binary wheels are required while staying 100% bit-identical with JavaScript engines.
"""

from __future__ import annotations

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import sys
import time
from typing import Any
from urllib.parse import urlparse

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from python_atlas.crdt_sync import (  # noqa: E402
    canonical_hash,
    create_document,
    materialize_document,
    merge_ops,
    serialize_markdown,
)
from python_atlas.database_engine import (  # noqa: E402
    export_database_csv,
    query_database,
)
from python_atlas.graph_search import (  # noqa: E402
    bm25_search,
    build_knowledge_graph,
    compute_ego_network,
    compute_pagerank,
    fruchterman_reingold,
    sm2_schedule,
)

SYNC_LOG_PATH = Path(os.environ.get("NOTE_ATLAS_SYNC_LOG", "/tmp/note_atlas_sync_store.json"))
_IN_MEMORY_DELTAS: list[dict[str, Any]] = []


def _load_deltas() -> list[dict[str, Any]]:
    if _IN_MEMORY_DELTAS:
        return _IN_MEMORY_DELTAS
    if SYNC_LOG_PATH.exists():
        try:
            data = json.loads(SYNC_LOG_PATH.read_text(encoding="utf-8"))
            if isinstance(data, list):
                _IN_MEMORY_DELTAS.extend(data)
        except Exception:
            pass
    return _IN_MEMORY_DELTAS


def _persist_deltas(deltas: list[dict[str, Any]]) -> None:
    try:
        SYNC_LOG_PATH.write_text(json.dumps(deltas[-500:]), encoding="utf-8")
    except Exception:
        pass


def handle_get_route(path: str) -> tuple[int, dict[str, Any]]:
    norm = path.rstrip("/") or "/"
    if norm in ("/health", "/api/health", "/api/note_atlas"):
        return 200, {
            "ok": True,
            "service": "note-atlas-python-api",
            "version": "1.0.0-build.51",
            "python": sys.version.split()[0],
            "persistedDeltas": len(_load_deltas()),
            "timestampMs": int(time.time() * 1000),
        }
    return 404, {"ok": False, "error": f"Unknown GET endpoint: {path}"}


def handle_post_route(path: str, payload: dict[str, Any]) -> tuple[int, dict[str, Any]]:
    norm = path.rstrip("/")
    if norm in ("/crdt/merge", "/api/crdt/merge"):
        doc_id = str(payload.get("docId") or "doc-default")
        ops = list(payload.get("ops") or [])
        ops.extend(payload.get("opsA") or [])
        ops.extend(payload.get("opsB") or [])
        doc = create_document(doc_id, "python-api")
        merge_ops(doc, ops)
        hashed = canonical_hash(doc)
        return 200, {
            "ok": True,
            "docId": doc_id,
            "hash": hashed["hash"],
            "canonicalJson": hashed["canonicalJson"],
            "blocks": hashed["snapshot"]["blocks"],
            "opCount": len(doc["ops"]),
        }

    if norm in ("/search", "/api/search"):
        docs = payload.get("docs") or []
        query = str(payload.get("query") or "")
        limit = int(payload.get("limit") or 20)
        hits = bm25_search(docs, query, limit=limit)
        return 200, {"ok": True, "query": query, "hits": hits}

    if norm in ("/graph", "/api/graph"):
        pages = payload.get("pages") or []
        focus_id = payload.get("focusId")
        graph = build_knowledge_graph(pages)
        pageranks = graph.get("pageranks") or compute_pagerank(graph["nodes"], graph["edges"])
        layout = fruchterman_reingold(
            graph["nodes"],
            graph["edges"],
            iterations=int(payload.get("iterations") or 25),
        )
        ego = compute_ego_network(focus_id, graph["nodes"], graph["edges"], pageranks=pageranks) if focus_id else None
        return 200, {
            "ok": True,
            "nodes": graph["nodes"],
            "edges": graph["edges"],
            "orphans": graph["orphans"],
            "pageranks": pageranks,
            "layout": layout,
            "ego": ego,
        }

    if norm in ("/srs/schedule", "/api/srs/schedule"):
        card = payload.get("card") or {}
        grade = payload.get("grade") if payload.get("grade") is not None else "good"
        now_ms = int(payload.get("nowMs") if payload.get("nowMs") is not None else time.time() * 1000)
        scheduled = sm2_schedule(card, grade, now_ms=now_ms)
        return 200, {"ok": True, **scheduled}

    if norm in ("/sync", "/api/sync"):
        client_id = str(payload.get("clientId") or "unknown-client")
        incoming = payload.get("deltas") or payload.get("items") or []
        if not isinstance(incoming, list):
            return 400, {"ok": False, "error": "deltas must be a list"}
        store = _load_deltas()
        seen_ids = {item.get("id") for item in store if item.get("id")}
        ack_ids = []
        for delta in incoming:
            if not isinstance(delta, dict):
                continue
            item_id = delta.get("id")
            if item_id and item_id in seen_ids:
                ack_ids.append(item_id)
                continue
            entry = {
                "id": item_id,
                "clientId": client_id,
                "type": delta.get("type", "delta"),
                "payload": delta.get("payload", delta),
                "receivedMs": int(time.time() * 1000),
            }
            store.append(entry)
            if item_id:
                seen_ids.add(item_id)
                ack_ids.append(item_id)
        _persist_deltas(store)
        return 200, {
            "ok": True,
            "clientId": client_id,
            "syncedCount": len(ack_ids) or len(incoming),
            "ackIds": ack_ids,
            "totalVaultDeltas": len(store),
            "serverTs": int(time.time() * 1000),
        }

    if norm in ("/database/query", "/api/database/query"):
        db = payload.get("database") or {}
        db_map = payload.get("dbMap") or {}
        result = query_database(db, db_map=db_map, now_ms=payload.get("nowMs"))
        csv_text = export_database_csv(db, db_map=db_map) if payload.get("includeCsv") else None
        return 200, {"ok": True, **result, **({"csv": csv_text} if csv_text is not None else {})}

    if norm in ("/export/markdown", "/api/export/markdown"):
        page = payload.get("page") if isinstance(payload.get("page"), dict) else payload
        blocks = page.get("blocks") or []
        title = str(page.get("title") or "Untitled")
        md = serialize_markdown(blocks)
        return 200, {"ok": True, "title": title, "markdown": f"# {title}\n\n{md}" if title else md}

    return 404, {"ok": False, "error": f"Unknown POST endpoint: {path}"}


class handler(BaseHTTPRequestHandler):
    """Vercel-compatible & standalone stdlib HTTP request handler."""

    def _send_json(self, status: int, body: dict[str, Any]) -> None:
        raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self._send_json(204, {})

    def do_GET(self) -> None:  # noqa: N802
        try:
            parsed = urlparse(self.path)
            status, body = handle_get_route(parsed.path)
            self._send_json(status, body)
        except Exception as exc:
            self._send_json(500, {"ok": False, "error": str(exc)})

    def do_POST(self) -> None:  # noqa: N802
        try:
            parsed = urlparse(self.path)
            length = int(self.headers.get("Content-Length") or "0")
            raw = self.rfile.read(length) if length > 0 else b"{}"
            try:
                payload = json.loads(raw.decode("utf-8") or "{}")
                if not isinstance(payload, dict):
                    payload = {}
            except json.JSONDecodeError as exc:
                self._send_json(400, {"ok": False, "error": f"Invalid JSON: {exc}"})
                return
            status, body = handle_post_route(parsed.path, payload)
            self._send_json(status, body)
        except Exception as exc:
            self._send_json(500, {"ok": False, "error": str(exc)})

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        if os.environ.get("NOTE_ATLAS_API_LOG") == "1":
            super().log_message(format, *args)


def run_server(host: str = "0.0.0.0", port: int = 8000) -> None:
    server = ThreadingHTTPServer((host, port), handler)
    print(f"NOTE-ATLAS Python API listening on http://{host}:{port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Run NOTE-ATLAS Python Knowledge API")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8000")))
    args = parser.parse_args()
    run_server(args.host, args.port)
