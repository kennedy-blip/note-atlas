"""NOTE-ATLAS CRDT Engine (RGA Causal-Tree + LWW Registers + Tombstones + Markdown AST).
Bit-identical parity mirror of `src/lib/engines/crdtSync.js` and `markdownAst.js`.
"""

from __future__ import annotations

import bisect
import copy
import hashlib
import json
import re
from typing import Any

ROOT_KEY = "__ROOT__"


def id_to_key(op_id: list[Any] | tuple[int, str, int]) -> str:
    return f"{op_id[0]}:{op_id[1]}:{op_id[2]}"


def compare_op_id(a: list[Any] | tuple[int, str, int], b: list[Any] | tuple[int, str, int]) -> int:
    if a[0] != b[0]:
        return -1 if a[0] < b[0] else 1
    if a[1] != b[1]:
        return -1 if a[1] < b[1] else 1
    if a[2] != b[2]:
        return -1 if a[2] < b[2] else 1
    return 0


def _insert_child_desc(
    children_map: dict[str, list[str]],
    nodes_by_id: dict[str, dict[str, Any]],
    parent_key: str,
    node_key: str,
) -> None:
    kids = children_map.get(parent_key)
    if kids is None:
        children_map[parent_key] = [node_key]
        return
    node_id = nodes_by_id[node_key]["id"]
    lo = 0
    hi = len(kids)
    while lo < hi:
        mid = (lo + hi) // 2
        cmp = compare_op_id(node_id, nodes_by_id[kids[mid]]["id"])
        if cmp > 0:
            hi = mid
        else:
            lo = mid + 1
    kids.insert(lo, node_key)


def dfs_flatten(
    children_map: dict[str, list[str]],
    nodes_by_id: dict[str, dict[str, Any]],
    root_key: str = ROOT_KEY,
) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    root_kids = children_map.get(root_key)
    if not root_kids:
        return result

    stack = list(reversed(root_kids))
    while stack:
        key = stack.pop()
        node = nodes_by_id.get(key)
        if node is not None:
            result.append(node)
        kids = children_map.get(key)
        if kids:
            stack.extend(reversed(kids))
    return result


def _create_text_tree() -> dict[str, Any]:
    return {
        "nodesById": {},
        "children": {},
        "tombstones": set(),
        "pending": [],
    }


def create_document(doc_id: str, site_id: str = "site-local") -> dict[str, Any]:
    return {
        "docId": doc_id,
        "siteId": site_id,
        "lamport": 0,
        "counter": 0,
        "appliedIds": set(),
        "ops": [],
        "placements": {
            "nodesById": {},
            "children": {},
            "pending": [],
        },
        "deletedBlocks": set(),
        "blocks": {},
        "meta": {},
    }


def _ensure_block(doc: dict[str, Any], block_id: str) -> dict[str, Any]:
    blk = doc["blocks"].get(block_id)
    if blk is None:
        blk = {
            "blockId": block_id,
            "latestPlacementId": None,
            "latestPlacementKey": None,
            "attrs": {},
            "textTree": _create_text_tree(),
            "comments": {},
        }
        doc["blocks"][block_id] = blk
    return blk


def _set_lww_attr(attr_map: dict[str, Any], key: str, value: Any, op_id: list[Any]) -> None:
    existing = attr_map.get(key)
    if existing is None or compare_op_id(op_id, existing["id"]) > 0:
        attr_map[key] = {"value": copy.deepcopy(value), "id": list(op_id)}


def _try_place_block_node(doc: dict[str, Any], op: dict[str, Any]) -> bool:
    origin = op.get("originLeft")
    if origin is not None and origin not in doc["placements"]["nodesById"]:
        return False
    key = id_to_key(op["id"])
    node = {
        "id": list(op["id"]),
        "idKey": key,
        "originLeft": origin,
        "blockId": op["blockId"],
    }
    doc["placements"]["nodesById"][key] = node
    _insert_child_desc(
        doc["placements"]["children"],
        doc["placements"]["nodesById"],
        origin if origin is not None else ROOT_KEY,
        key,
    )

    blk = _ensure_block(doc, op["blockId"])
    if blk["latestPlacementId"] is None or compare_op_id(op["id"], blk["latestPlacementId"]) > 0:
        blk["latestPlacementId"] = list(op["id"])
        blk["latestPlacementKey"] = key
    if op.get("kind") == "block_insert":
        _set_lww_attr(blk["attrs"], "type", op.get("blockType") or "paragraph", op["id"])
        _set_lww_attr(blk["attrs"], "indent", op.get("indent") if op.get("indent") is not None else 0, op["id"])
        _set_lww_attr(blk["attrs"], "props", op.get("props") or {}, op["id"])
    return True


def _drain_pending_placements(doc: dict[str, Any]) -> None:
    progressed = True
    while progressed and doc["placements"]["pending"]:
        progressed = False
        remaining: list[dict[str, Any]] = []
        for op in doc["placements"]["pending"]:
            if _try_place_block_node(doc, op):
                progressed = True
            else:
                remaining.append(op)
        doc["placements"]["pending"] = remaining


def _try_insert_char(tree: dict[str, Any], op: dict[str, Any]) -> bool:
    origin = op.get("originLeft")
    if origin is not None and origin not in tree["nodesById"]:
        return False
    key = id_to_key(op["id"])
    tree["nodesById"][key] = {
        "id": list(op["id"]),
        "idKey": key,
        "originLeft": origin,
        "char": op["char"],
    }
    _insert_child_desc(
        tree["children"],
        tree["nodesById"],
        origin if origin is not None else ROOT_KEY,
        key,
    )
    return True


def _drain_pending_chars(tree: dict[str, Any]) -> None:
    progressed = True
    while progressed and tree["pending"]:
        progressed = False
        remaining: list[dict[str, Any]] = []
        for op in tree["pending"]:
            if _try_insert_char(tree, op):
                progressed = True
            else:
                remaining.append(op)
        tree["pending"] = remaining


def apply_op(doc: dict[str, Any], op: dict[str, Any]) -> bool:
    key = id_to_key(op["id"])
    if key in doc["appliedIds"]:
        return False
    doc["appliedIds"].add(key)
    doc["ops"].append(op)

    if op["id"][0] > doc["lamport"]:
        doc["lamport"] = op["id"][0]
    if op["id"][1] == doc["siteId"] and op["id"][2] > doc["counter"]:
        doc["counter"] = op["id"][2]

    kind = op.get("kind")
    if kind in ("block_insert", "block_move"):
        if _try_place_block_node(doc, op):
            _drain_pending_placements(doc)
        else:
            doc["placements"]["pending"].append(op)
    elif kind == "block_delete":
        doc["deletedBlocks"].add(op["blockId"])
    elif kind == "block_attr":
        blk = _ensure_block(doc, op["blockId"])
        _set_lww_attr(blk["attrs"], op["key"], op["value"], op["id"])
    elif kind == "text_insert":
        blk = _ensure_block(doc, op["blockId"])
        tree = blk["textTree"]
        if _try_insert_char(tree, op):
            _drain_pending_chars(tree)
        else:
            tree["pending"].append(op)
    elif kind == "text_delete":
        blk = _ensure_block(doc, op["blockId"])
        blk["textTree"]["tombstones"].add(op["targetId"])
    elif kind == "comment_add":
        blk = _ensure_block(doc, op["blockId"])
        cid = op["commentId"]
        if cid not in blk["comments"]:
            blk["comments"][cid] = {
                "commentId": cid,
                "author": op.get("author") or "Writer",
                "text": op.get("text") or "",
                "createdAt": op.get("createdAt") or 0,
                "id": list(op["id"]),
            }
    elif kind == "doc_meta":
        _set_lww_attr(doc["meta"], op["key"], op["value"], op["id"])

    return True


def merge_ops(doc: dict[str, Any], ops: list[dict[str, Any]]) -> int:
    applied = 0
    for op in ops:
        if apply_op(doc, op):
            applied += 1
    return applied


def _next_id(doc: dict[str, Any]) -> list[Any]:
    doc["lamport"] += 1
    doc["counter"] += 1
    return [doc["lamport"], doc["siteId"], doc["counter"]]


def set_doc_meta(doc: dict[str, Any], key: str, value: Any) -> dict[str, Any]:
    op = {
        "id": _next_id(doc),
        "docId": doc["docId"],
        "kind": "doc_meta",
        "key": key,
        "value": value,
    }
    apply_op(doc, op)
    return op


def insert_block(
    doc: dict[str, Any],
    block_id: str,
    block_type: str = "paragraph",
    indent: int = 0,
    props: dict[str, Any] | None = None,
    origin_left: str | None = None,
    initial_text: str = "",
) -> dict[str, Any]:
    emitted: list[dict[str, Any]] = []
    op_id = _next_id(doc)
    placement_key = id_to_key(op_id)
    insert_op = {
        "id": op_id,
        "docId": doc["docId"],
        "kind": "block_insert",
        "blockId": block_id,
        "blockType": block_type,
        "indent": indent,
        "props": props or {},
        "originLeft": origin_left,
    }
    apply_op(doc, insert_op)
    emitted.append(insert_op)

    if initial_text:
        prev_char_key: str | None = None
        for ch in initial_text:
            cid = _next_id(doc)
            c_key = id_to_key(cid)
            char_op = {
                "id": cid,
                "docId": doc["docId"],
                "kind": "text_insert",
                "blockId": block_id,
                "originLeft": prev_char_key,
                "char": ch,
            }
            apply_op(doc, char_op)
            emitted.append(char_op)
            prev_char_key = c_key

    return {"placementKey": placement_key, "ops": emitted}


def move_block(doc: dict[str, Any], block_id: str, origin_left: str | None = None) -> dict[str, Any]:
    op = {
        "id": _next_id(doc),
        "docId": doc["docId"],
        "kind": "block_move",
        "blockId": block_id,
        "originLeft": origin_left,
    }
    apply_op(doc, op)
    return op


def delete_block(doc: dict[str, Any], block_id: str) -> dict[str, Any]:
    op = {
        "id": _next_id(doc),
        "docId": doc["docId"],
        "kind": "block_delete",
        "blockId": block_id,
    }
    apply_op(doc, op)
    return op


def set_block_attr(doc: dict[str, Any], block_id: str, key: str, value: Any) -> dict[str, Any]:
    op = {
        "id": _next_id(doc),
        "docId": doc["docId"],
        "kind": "block_attr",
        "blockId": block_id,
        "key": key,
        "value": value,
    }
    apply_op(doc, op)
    return op


def set_block_prop(doc: dict[str, Any], block_id: str, prop_key: str, value: Any) -> dict[str, Any]:
    return set_block_attr(doc, block_id, f"prop:{prop_key}", value)


def get_visible_char_nodes(doc: dict[str, Any], block_id: str) -> list[dict[str, Any]]:
    blk = doc["blocks"].get(block_id)
    if blk is None:
        return []
    tree = blk["textTree"]
    tombstones = tree["tombstones"]
    return [n for n in dfs_flatten(tree["children"], tree["nodesById"]) if n["idKey"] not in tombstones]


def insert_text_at(doc: dict[str, Any], block_id: str, index: int, text: str) -> list[dict[str, Any]]:
    visible = get_visible_char_nodes(doc, block_id)
    clamped = max(0, min(index, len(visible)))
    prev_key = visible[clamped - 1]["idKey"] if clamped > 0 else None
    ops: list[dict[str, Any]] = []
    for ch in text:
        cid = _next_id(doc)
        op = {
            "id": cid,
            "docId": doc["docId"],
            "kind": "text_insert",
            "blockId": block_id,
            "originLeft": prev_key,
            "char": ch,
        }
        apply_op(doc, op)
        ops.append(op)
        prev_key = id_to_key(cid)
    return ops


def delete_text_range(doc: dict[str, Any], block_id: str, index: int, count: int) -> list[dict[str, Any]]:
    visible = get_visible_char_nodes(doc, block_id)
    start = max(0, index)
    end = min(len(visible), start + count)
    ops: list[dict[str, Any]] = []
    for i in range(start, end):
        op = {
            "id": _next_id(doc),
            "docId": doc["docId"],
            "kind": "text_delete",
            "blockId": block_id,
            "targetId": visible[i]["idKey"],
        }
        apply_op(doc, op)
        ops.append(op)
    return ops


def _sort_canonical(obj: Any) -> Any:
    if obj is None or not isinstance(obj, (dict, list)):
        return obj
    if isinstance(obj, list):
        return [_sort_canonical(x) for x in obj]
    return {k: _sort_canonical(obj[k]) for k in sorted(obj.keys())}


def materialize_document(doc: dict[str, Any]) -> dict[str, Any]:
    placements = dfs_flatten(doc["placements"]["children"], doc["placements"]["nodesById"])
    blocks: list[dict[str, Any]] = []

    for p in placements:
        bid = p["blockId"]
        if bid in doc["deletedBlocks"]:
            continue
        blk = doc["blocks"].get(bid)
        if blk is None or blk["latestPlacementKey"] != p["idKey"]:
            continue

        chars = get_visible_char_nodes(doc, bid)
        text = "".join(c["char"] for c in chars)

        attrs = blk["attrs"]
        b_type = attrs["type"]["value"] if "type" in attrs else "paragraph"
        indent = attrs["indent"]["value"] if "indent" in attrs else 0
        base_props = copy.deepcopy(attrs["props"]["value"]) if "props" in attrs else {}
        base_props_id = attrs["props"]["id"] if "props" in attrs else None

        for ak, entry in attrs.items():
            if ak.startswith("prop:"):
                sub_key = ak[5:]
                if sub_key not in base_props or base_props_id is None or compare_op_id(entry["id"], base_props_id) > 0:
                    base_props[sub_key] = copy.deepcopy(entry["value"])

        props = _sort_canonical(base_props)
        comments = sorted(
            blk["comments"].values(),
            key=lambda c: (c["id"][0], c["id"][1], c["id"][2]),
        )
        clean_comments = [
            {
                "commentId": c["commentId"],
                "author": c["author"],
                "text": c["text"],
                "createdAt": c["createdAt"],
            }
            for c in comments
        ]

        blocks.append(
            {
                "id": bid,
                "placementKey": p["idKey"],
                "type": b_type,
                "indent": indent,
                "text": text,
                "props": props,
                "comments": clean_comments,
            }
        )

    meta = {k: _sort_canonical(doc["meta"][k]["value"]) for k in sorted(doc["meta"].keys())}
    return {"docId": doc["docId"], "meta": meta, "blocks": blocks}


def canonical_hash(doc: dict[str, Any]) -> dict[str, Any]:
    mat = materialize_document(doc)
    canonical_obj = _sort_canonical(
        {
            "docId": mat["docId"],
            "meta": mat["meta"],
            "blocks": [
                {
                    "id": b["id"],
                    "type": b["type"],
                    "indent": b["indent"],
                    "text": b["text"],
                    "props": b["props"],
                    "comments": b["comments"],
                }
                for b in mat["blocks"]
            ],
        }
    )
    canonical_json = json.dumps(canonical_obj, separators=(",", ":"), sort_keys=True, ensure_ascii=False)
    digest = hashlib.sha256(canonical_json.encode("utf-8")).hexdigest()
    return {"snapshot": mat, "canonicalJson": canonical_json, "hash": digest}


def hydrate_from_ops(doc_id: str, site_id: str, ops: list[dict[str, Any]]) -> dict[str, Any]:
    doc = create_document(doc_id, site_id)
    merge_ops(doc, ops)
    return doc


# ---------------------------------------------------------------------------
# Lossless Markdown <-> Block AST mirror (matches src/lib/engines/markdownAst.js)
# ---------------------------------------------------------------------------


def _split_table_row(line: str) -> list[str]:
    s = line.strip()
    if s.startswith("|"):
        s = s[1:]
    if s.endswith("|"):
        s = s[:-1]
    cells: list[str] = []
    cur: list[str] = []
    i = 0
    while i < len(s):
        if s[i] == "\\" and i + 1 < len(s) and s[i + 1] == "|":
            cur.append("\\|")
            i += 2
        elif s[i] == "|":
            cells.append("".join(cur).strip().replace("\\|", "|"))
            cur = []
            i += 1
        else:
            cur.append(s[i])
            i += 1
    cells.append("".join(cur).strip().replace("\\|", "|"))
    return cells


def _is_table_sep(line: str) -> bool:
    t = line.strip()
    if "|" not in t:
        return False
    parts = _split_table_row(t)
    return bool(parts) and all(re.match(r"^:?-{3,}:?$", p.strip()) for p in parts)


def parse_markdown(markdown: str) -> list[dict[str, Any]]:
    normalized = (markdown or "").replace("\r\n", "\n")
    lines = normalized.split("\n")
    blocks: list[dict[str, Any]] = []
    i = 0

    while i < len(lines):
        line = lines[i]
        trimmed = line.strip()
        if trimmed == "":
            i += 1
            continue

        fence = re.match(r"^```([a-zA-Z0-9_-]*)\s*$", line)
        if fence:
            lang = (fence.group(1) or "plaintext").lower()
            i += 1
            buf: list[str] = []
            while i < len(lines) and not re.match(r"^```\s*$", lines[i]):
                buf.append(lines[i])
                i += 1
            if i < len(lines) and re.match(r"^```\s*$", lines[i]):
                i += 1
            if lang == "mermaid":
                blocks.append({"type": "diagram", "indent": 0, "text": "\n".join(buf), "props": {"engine": "mermaid"}})
            else:
                blocks.append({"type": "code", "indent": 0, "text": "\n".join(buf), "props": {"language": lang}})
            continue

        if trimmed == "$$":
            i += 1
            buf = []
            while i < len(lines) and lines[i].strip() != "$$":
                buf.append(lines[i])
                i += 1
            if i < len(lines) and lines[i].strip() == "$$":
                i += 1
            blocks.append({"type": "math", "indent": 0, "text": "\n".join(buf), "props": {}})
            continue

        if trimmed.startswith("$$") and trimmed.endswith("$$") and len(trimmed) > 4:
            blocks.append({"type": "math", "indent": 0, "text": trimmed[2:-2].strip(), "props": {}})
            i += 1
            continue

        details = re.match(r"^<details>\s*<summary>([\s\S]*?)</summary>\s*$", trimmed, re.IGNORECASE)
        if details:
            title = details.group(1).strip()
            i += 1
            body_buf: list[str] = []
            while i < len(lines) and not re.search(r"</details>\s*$", lines[i].strip(), re.IGNORECASE):
                body_buf.append(lines[i])
                i += 1
            if i < len(lines) and re.search(r"</details>\s*$", lines[i].strip(), re.IGNORECASE):
                i += 1
            blocks.append({"type": "toggle", "indent": 0, "text": title, "props": {"open": False, "body": "\n".join(body_buf).strip()}})
            continue

        if re.match(r"^(?:---|\*\*\*|___)$", trimmed):
            blocks.append({"type": "divider", "indent": 0, "text": "", "props": {}})
            i += 1
            continue

        hm = re.match(r"^(#{1,3})\s+(.*)$", line)
        if hm:
            blocks.append({"type": f"h{len(hm.group(1))}", "indent": 0, "text": hm.group(2), "props": {}})
            i += 1
            continue

        if "|" in trimmed and i + 1 < len(lines) and _is_table_sep(lines[i + 1]):
            headers = _split_table_row(line)
            i += 2
            rows: list[list[str]] = []
            while i < len(lines) and lines[i].strip() != "" and "|" in lines[i]:
                row = _split_table_row(lines[i])
                while len(row) < len(headers):
                    row.append("")
                rows.append(row[: len(headers)])
                i += 1
            blocks.append({"type": "table", "indent": 0, "text": " | ".join(headers), "props": {"headers": headers, "rows": rows}})
            continue

        callout = re.match(r"^>\s*\[!(INFO|NOTE|TIP|WARN|WARNING)\]\s*(.*)$", line, re.IGNORECASE)
        if callout:
            raw_tone = callout.group(1).lower()
            tone = "warn" if raw_tone == "warning" else raw_tone
            qlines = [callout.group(2)] if callout.group(2) else []
            i += 1
            while i < len(lines) and re.match(r"^>\s?", lines[i]):
                qlines.append(re.sub(r"^>\s?", "", lines[i]))
                i += 1
            blocks.append({"type": "callout", "indent": 0, "text": "\n".join(qlines), "props": {"tone": tone}})
            continue

        if re.match(r"^>\s?", line):
            qlines = []
            while i < len(lines) and re.match(r"^>\s?", lines[i]):
                qlines.append(re.sub(r"^>\s?", "", lines[i]))
                i += 1
            blocks.append({"type": "quote", "indent": 0, "text": "\n".join(qlines), "props": {}})
            continue

        todo = re.match(r"^(\s*)[-*]\s+\[([ xX])\]\s+(.*)$", line)
        if todo:
            indent = len(todo.group(1)) // 2
            blocks.append({"type": "todo", "indent": indent, "text": todo.group(3), "props": {"checked": todo.group(2).lower() == "x"}})
            i += 1
            continue

        bullet = re.match(r"^(\s*)[-*+]\s+(.*)$", line)
        if bullet:
            indent = len(bullet.group(1)) // 2
            blocks.append({"type": "bullet", "indent": indent, "text": bullet.group(2), "props": {}})
            i += 1
            continue

        num = re.match(r"^(\s*)\d+\.\s+(.*)$", line)
        if num:
            indent = len(num.group(1)) // 2
            blocks.append({"type": "number", "indent": indent, "text": num.group(2), "props": {}})
            i += 1
            continue

        img = re.match(r"^!\[(.*?)\]\((.*?)\)$", trimmed)
        if img:
            blocks.append({"type": "image", "indent": 0, "text": img.group(1), "props": {"url": img.group(2)}})
            i += 1
            continue

        spec = re.match(r"^\[(file|bookmark|embed):(.*?)\]\((.*?)\)$", trimmed)
        if spec:
            blocks.append({"type": spec.group(1), "indent": 0, "text": spec.group(2), "props": {"url": spec.group(3)}})
            i += 1
            continue

        plines = [line]
        i += 1
        while (
            i < len(lines)
            and lines[i].strip() != ""
            and not re.match(r"^(?:#{1,3}\s|```|\$\$|>\s?|<details>|(?:---|\*\*\*|___)$|\s*[-*+]\s|\s*\d+\.\s)", lines[i])
        ):
            if "|" in lines[i] and i + 1 < len(lines) and _is_table_sep(lines[i + 1]):
                break
            plines.append(lines[i])
            i += 1
        blocks.append({"type": "paragraph", "indent": 0, "text": "\n".join(plines), "props": {}})

    return blocks


def serialize_markdown(blocks: list[dict[str, Any]]) -> str:
    if not blocks:
        return ""
    list_types = {"todo", "bullet", "number"}
    out: list[str] = []
    num_counters: dict[int, int] = {}

    for i, b in enumerate(blocks):
        b_type = b.get("type", "paragraph")
        indent = max(0, b.get("indent") or 0)
        pad = "  " * indent
        text = b.get("text") or ""
        props = b.get("props") or {}

        if b_type != "number":
            num_counters.clear()

        if b_type == "h1":
            chunk = f"# {text}"
        elif b_type == "h2":
            chunk = f"## {text}"
        elif b_type == "h3":
            chunk = f"### {text}"
        elif b_type == "todo":
            mark = "x" if props.get("checked") else " "
            chunk = f"{pad}- [{mark}] {text}"
        elif b_type == "bullet":
            chunk = f"{pad}- {text}"
        elif b_type == "number":
            cur = num_counters.get(indent, 0) + 1
            num_counters[indent] = cur
            chunk = f"{pad}{cur}. {text}"
        elif b_type == "divider":
            chunk = "---"
        elif b_type == "code":
            lang = props.get("language") or "plaintext"
            chunk = f"```{lang}\n{text}\n```"
        elif b_type == "diagram":
            chunk = f"```mermaid\n{text}\n```"
        elif b_type == "math":
            chunk = f"$$\n{text}\n$$"
        elif b_type == "quote":
            chunk = "\n".join(f"> {l}" for l in text.split("\n"))
        elif b_type == "callout":
            tone = str(props.get("tone") or "info").upper()
            lines = [f"> [!{tone}]"] + [f"> {l}" for l in text.split("\n")]
            chunk = "\n".join(lines)
        elif b_type == "toggle":
            body = props.get("body") or ""
            chunk = f"<details><summary>{text}</summary>\n\n{body}\n</details>"
        elif b_type == "table":
            headers = props.get("headers") or ["Column 1", "Column 2"]
            rows = props.get("rows") or []
            esc = lambda c: str(c or "").replace("|", "\\|")
            h_line = "| " + " | ".join(esc(h) for h in headers) + " |"
            s_line = "| " + " | ".join("---" for _ in headers) + " |"
            r_lines = [
                "| " + " | ".join(esc(r[idx] if idx < len(r) else "") for idx in range(len(headers))) + " |"
                for r in rows
            ]
            chunk = "\n".join([h_line, s_line, *r_lines])
        elif b_type == "image":
            chunk = f"![{text}]({props.get('url') or ''})"
        elif b_type in ("file", "bookmark", "embed"):
            chunk = f"[{b_type}:{text}]({props.get('url') or ''})"
        else:
            chunk = text

        if i > 0:
            prev_type = blocks[i - 1].get("type", "paragraph")
            same_list = prev_type in list_types and b_type in list_types
            out.append("\n" if same_list else "\n\n")
        out.append(chunk)

    return "".join(out)
