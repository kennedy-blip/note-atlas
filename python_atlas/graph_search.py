"""NOTE-ATLAS Knowledge Graph, BM25 Search, PageRank, Ego-Network & SM-2 SRS Engine.
Bit-identical parity mirror of `src/lib/engines/graphMirror.js`.
"""

from __future__ import annotations

import math
import re
from typing import Any

BM25_K1 = 1.5
BM25_B = 0.75
PAGERANK_DAMPING = 0.85
PAGERANK_ITERATIONS = 40
MS_PER_DAY = 86_400_000


def round_half_up(x: float) -> int:
    return math.floor(x + 0.5)


def round_fixed(val: float, decimals: int = 8) -> float:
    factor = 10**decimals
    return math.floor(val * factor + 0.5) / factor if val >= 0 else -math.floor(-val * factor + 0.5) / factor


def tokenize(text: str | None) -> list[str]:
    if not text:
        return []
    return re.findall(r"[a-z0-9]+", str(text).lower())


def char_trigrams(text: str | None) -> set[str]:
    clean = re.sub(r"[^a-z0-9]+", " ", str(text or "").lower()).strip()
    if not clean:
        return set()
    padded = f"  {clean}  "
    return {padded[i : i + 3] for i in range(len(padded) - 2)}


def trigram_similarity(a: str, b: str) -> float:
    sa = char_trigrams(a)
    sb = char_trigrams(b)
    if not sa or not sb:
        return 0.0
    inter = len(sa & sb)
    union = len(sa) + len(sb) - inter
    return 0.0 if union == 0 else inter / union


def bm25_search(
    docs: list[dict[str, Any]],
    query: str,
    fuzzy: bool = False,
    limit: int = 50,
) -> list[dict[str, Any]]:
    query_tokens = tokenize(query)
    unique_query: list[str] = []
    seen_q: set[str] = set()
    for t in query_tokens:
        if t not in seen_q:
            seen_q.add(t)
            unique_query.append(t)

    if not docs or not unique_query:
        return []

    n_docs = len(docs)
    tokenized_docs: list[dict[str, Any]] = []
    df: dict[str, int] = {}
    total_len = 0

    for d in docs:
        title_toks = tokenize(d.get("title") or "")
        body_toks = tokenize(d.get("content") or "")
        combined = title_toks + title_toks + body_toks
        tf: dict[str, int] = {}
        for tok in combined:
            tf[tok] = tf.get(tok, 0) + 1
        for term in tf:
            df[term] = df.get(term, 0) + 1
        total_len += len(combined)
        tokenized_docs.append(
            {
                "id": d["id"],
                "title": d.get("title") or "",
                "content": d.get("content") or "",
                "dl": len(combined),
                "tf": tf,
            }
        )

    avgdl = total_len / n_docs if total_len > 0 else 1.0
    results: list[dict[str, Any]] = []

    for doc in tokenized_docs:
        score = 0.0
        matched_terms: list[str] = []

        for term in unique_query:
            tf_val: float = float(doc["tf"].get(term, 0))
            eff_df = df.get(term, 0)

            if tf_val == 0.0 and fuzzy and len(term) >= 2:
                prefix_hits = 0.0
                for doc_term, cnt in doc["tf"].items():
                    if doc_term.startswith(term):
                        prefix_hits += cnt * 0.65
                if prefix_hits > 0:
                    tf_val = prefix_hits
                    eff_df = max(1, eff_df)

            if tf_val > 0.0:
                idf = math.log((n_docs - eff_df + 0.5) / (eff_df + 0.5) + 1.0)
                norm = 1.0 - BM25_B + BM25_B * (doc["dl"] / avgdl)
                tf_score = (tf_val * (BM25_K1 + 1.0)) / (tf_val + BM25_K1 * norm)
                score += idf * tf_score
                matched_terms.append(term)

        if score == 0.0 and fuzzy:
            sim_title = trigram_similarity(query, doc["title"])
            sim_body = trigram_similarity(query, doc["content"][:240])
            fuzz = max(sim_title * 0.9, sim_body * 0.5)
            if fuzz >= 0.14:
                score = fuzz * 0.25

        if score > 0.0:
            results.append(
                {
                    "id": doc["id"],
                    "title": doc["title"],
                    "score": round(score, 8),
                    "matchedTerms": matched_terms,
                }
            )

    results.sort(key=lambda r: (-r["score"], r["id"]))
    return results[:limit]


def extract_wikilinks_and_tags(text: str | None) -> dict[str, Any]:
    s = str(text or "")
    wikilinks: list[dict[str, Any]] = []
    tags: list[str] = []
    seen_tags: set[str] = set()

    for m in re.finditer(r"\[\[([^\]]+)\]\]", s):
        inner = m.group(1).strip()
        parts = [p.strip() for p in inner.split("|")]
        left = parts[0]
        alias = parts[1] if len(parts) > 1 else None
        if "#" in left:
            target_part, ref_part = left.split("#", 1)
            target = target_part.strip()
            block_ref = ref_part.strip() or None
        else:
            target = left.strip()
            block_ref = None
        if target:
            wikilinks.append(
                {
                    "raw": m.group(0),
                    "target": target,
                    "blockRef": block_ref,
                    "alias": alias or None,
                }
            )

    for m in re.finditer(r"(?:^|[\s(])#([a-zA-Z][a-zA-Z0-9_-]{0,48})", s):
        tag = m.group(1).lower()
        if tag not in seen_tags:
            seen_tags.add(tag)
            tags.append(tag)

    return {"wikilinks": wikilinks, "tags": tags}


def compute_pagerank(
    nodes: list[dict[str, Any]],
    edges: list[dict[str, str]],
    damping: float = PAGERANK_DAMPING,
    iterations: int = PAGERANK_ITERATIONS,
) -> dict[str, float]:
    n_nodes = len(nodes)
    if n_nodes == 0:
        return {}

    ids = sorted(n["id"] for n in nodes)
    ranks = {nid: 1.0 / n_nodes for nid in ids}
    out_edges: dict[str, list[str]] = {nid: [] for nid in ids}
    for e in edges:
        if e["source"] in out_edges and e["target"] in ranks:
            out_edges[e["source"]].append(e["target"])

    for _ in range(iterations):
        dangling_sum = 0.0
        nxt = {nid: (1.0 - damping) / n_nodes for nid in ids}
        for nid in ids:
            outs = out_edges[nid]
            if not outs:
                dangling_sum += ranks[nid]
            else:
                share = (damping * ranks[nid]) / len(outs)
                for tgt in outs:
                    nxt[tgt] += share
        dangling_share = (damping * dangling_sum) / n_nodes
        for nid in ids:
            ranks[nid] = nxt[nid] + dangling_share

    return {nid: round(ranks[nid], 8) for nid in ids}


def build_knowledge_graph(pages: list[dict[str, Any]]) -> dict[str, Any]:
    sorted_pages = sorted(pages, key=lambda p: p["id"])
    by_id: dict[str, dict[str, Any]] = {}
    by_lower_title: dict[str, str] = {}

    for p in sorted_pages:
        by_id[p["id"]] = p
        title = p.get("title") or ""
        if title:
            by_lower_title[title.strip().lower()] = p["id"]

    degree: dict[str, int] = {}
    page_tags: dict[str, list[str]] = {}
    for p in sorted_pages:
        pid = p["id"]
        degree[pid] = 0
        parsed = extract_wikilinks_and_tags(f"{p.get('title') or ''}\n{p.get('content') or ''}")
        combined = {t.lower() for t in (p.get("tags") or [])} | set(parsed["tags"])
        page_tags[pid] = sorted(combined)

    edge_set: set[str] = set()
    edges: list[dict[str, str]] = []
    for p in sorted_pages:
        pid = p["id"]
        parsed = extract_wikilinks_and_tags(p.get("content") or "")
        for link in parsed["wikilinks"]:
            tgt_raw = link["target"]
            tgt_id = tgt_raw if tgt_raw in by_id else by_lower_title.get(tgt_raw.lower())
            if tgt_id and tgt_id != pid:
                ekey = f"{pid}->{tgt_id}"
                if ekey not in edge_set:
                    edge_set.add(ekey)
                    edges.append({"source": pid, "target": tgt_id})
                    degree[pid] += 1
                    degree[tgt_id] += 1

    edges.sort(key=lambda e: (e["source"], e["target"]))
    nodes = [
        {
            "id": p["id"],
            "title": p.get("title") or "Untitled",
            "folder": p.get("folder") or "root",
            "tags": page_tags[p["id"]],
            "degree": degree[p["id"]],
            "isOrphan": degree[p["id"]] == 0,
        }
        for p in sorted_pages
    ]

    pageranks = compute_pagerank(nodes, edges)
    for n in nodes:
        n["pagerank"] = pageranks[n["id"]]

    orphans = [n["id"] for n in nodes if n["isOrphan"]]
    return {"nodes": nodes, "edges": edges, "orphans": orphans, "pageranks": pageranks}


def compute_ego_network(
    focus_id: str,
    nodes: list[dict[str, Any]],
    edges: list[dict[str, str]],
    pageranks: dict[str, float] | None = None,
    max_results: int = 6,
) -> dict[str, Any]:
    pr = pageranks if pageranks is not None else compute_pagerank(nodes, edges)
    node_map = {n["id"]: n for n in nodes}
    adj: dict[str, set[str]] = {n["id"]: set() for n in nodes}
    for e in edges:
        if e["source"] in adj and e["target"] in adj:
            adj[e["source"]].add(e["target"])
            adj[e["target"]].add(e["source"])

    if focus_id not in node_map:
        return {"focusId": focus_id, "hop1": [], "hop2": [], "related": []}

    hop1_set = adj[focus_id]
    hop2_set: set[str] = set()
    for n1 in hop1_set:
        for n2 in adj[n1]:
            if n2 != focus_id and n2 not in hop1_set:
                hop2_set.add(n2)

    focus_tags = set(node_map[focus_id].get("tags") or [])
    related: list[dict[str, Any]] = []

    for n in nodes:
        nid = n["id"]
        if nid == focus_id:
            continue
        is_hop1 = nid in hop1_set
        is_hop2 = nid in hop2_set
        shared_neighbors = len(adj[nid] & hop1_set)
        shared_tags = len(set(n.get("tags") or []) & focus_tags)

        score = (
            (0.5 if is_hop1 else 0.0)
            + (0.22 if is_hop2 else 0.0)
            + shared_neighbors * 0.15
            + shared_tags * 0.18
            + pr.get(nid, 0.0) * 0.35
        )
        if score > 0.0001:
            related.append(
                {
                    "id": nid,
                    "title": n.get("title") or "Untitled",
                    "score": round(score, 8),
                    "hop": 1 if is_hop1 else (2 if is_hop2 else 0),
                    "sharedTags": shared_tags,
                }
            )

    related.sort(key=lambda r: (-r["score"], r["id"]))
    return {
        "focusId": focus_id,
        "hop1": sorted(hop1_set),
        "hop2": sorted(hop2_set),
        "related": related[:max_results],
    }


def fruchterman_reingold(
    nodes: list[dict[str, Any]],
    edges: list[dict[str, str]],
    width: float = 900.0,
    height: float = 600.0,
    iterations: int = 60,
) -> dict[str, dict[str, float]]:
    sorted_nodes = sorted(nodes, key=lambda n: n["id"])
    n = len(sorted_nodes)
    pos: dict[str, dict[str, float]] = {}
    if n == 0:
        return pos

    cx = width / 2.0
    cy = height / 2.0
    radius = min(width, height) * 0.36

    for i, node in enumerate(sorted_nodes):
        angle = (2.0 * math.pi * i) / n
        pos[node["id"]] = {
            "x": cx + radius * math.cos(angle),
            "y": cy + radius * math.sin(angle),
        }

    if n == 1:
        pos[sorted_nodes[0]["id"]] = {"x": round(cx, 4), "y": round(cy, 4)}
        return pos

    area = width * height
    k = math.sqrt(area / n)
    k2 = k * k
    t = min(width, height) * 0.12

    for it in range(iterations):
        disp = {node["id"]: {"x": 0.0, "y": 0.0} for node in sorted_nodes}

        for i in range(n):
            u = sorted_nodes[i]["id"]
            for j in range(i + 1, n):
                v = sorted_nodes[j]["id"]
                dx = pos[u]["x"] - pos[v]["x"]
                dy = pos[u]["y"] - pos[v]["y"]
                dist = math.hypot(dx, dy) or 0.01
                rep = k2 / dist
                fx = (dx / dist) * rep
                fy = (dy / dist) * rep
                disp[u]["x"] += fx
                disp[u]["y"] += fy
                disp[v]["x"] -= fx
                disp[v]["y"] -= fy

        for e in edges:
            src = e["source"]
            tgt = e["target"]
            if src not in pos or tgt not in pos:
                continue
            dx = pos[src]["x"] - pos[tgt]["x"]
            dy = pos[src]["y"] - pos[tgt]["y"]
            dist = math.hypot(dx, dy) or 0.01
            attr = (dist * dist) / k
            fx = (dx / dist) * attr
            fy = (dy / dist) * attr
            disp[src]["x"] -= fx
            disp[src]["y"] -= fy
            disp[tgt]["x"] += fx
            disp[tgt]["y"] += fy

        for node in sorted_nodes:
            nid = node["id"]
            disp[nid]["x"] += (cx - pos[nid]["x"]) * 0.05
            disp[nid]["y"] += (cy - pos[nid]["y"]) * 0.05

        temp = t * (1.0 - it / iterations)
        pad = 40.0
        for node in sorted_nodes:
            nid = node["id"]
            d = disp[nid]
            mag = math.hypot(d["x"], d["y"]) or 0.01
            step = min(mag, temp)
            pos[nid]["x"] = min(width - pad, max(pad, pos[nid]["x"] + (d["x"] / mag) * step))
            pos[nid]["y"] = min(height - pad, max(pad, pos[nid]["y"] + (d["y"] / mag) * step))

    for nid in pos:
        pos[nid]["x"] = round(pos[nid]["x"], 4)
        pos[nid]["y"] = round(pos[nid]["y"], 4)
    return pos


_GRADE_MAP = {
    "again": 1,
    "hard": 3,
    "good": 4,
    "easy": 5,
}


def normalize_sm2_grade(grade: int | str) -> int:
    if isinstance(grade, str):
        key = grade.strip().lower()
        if key in _GRADE_MAP:
            return _GRADE_MAP[key]
    try:
        num = float(grade)
    except (TypeError, ValueError):
        return 4
    if not math.isfinite(num):
        return 4
    return max(0, min(5, round_half_up(num)))


def sm2_schedule(card: dict[str, Any] | None, grade: int | str, now_ms: int = 0) -> dict[str, Any]:
    card = card or {}
    q = normalize_sm2_grade(grade)
    prev_ef = float(card["ef"]) if isinstance(card.get("ef"), (int, float)) else 2.5
    prev_interval = float(card["intervalDays"]) if isinstance(card.get("intervalDays"), (int, float)) else 0
    prev_reps = int(card["reps"]) if isinstance(card.get("reps"), (int, float)) else 0
    prev_lapses = int(card["lapses"]) if isinstance(card.get("lapses"), (int, float)) else 0

    diff = 5 - q
    raw_ef = prev_ef + (0.1 - diff * (0.08 + diff * 0.02))
    ef_next = round(max(1.3, raw_ef), 6)

    lapses_next = prev_lapses
    if q < 3:
        reps_next = 0
        interval_days = 1
        lapses_next += 1
    else:
        if prev_reps == 0:
            interval_days = 1
        elif prev_reps == 1:
            interval_days = 6
        else:
            interval_days = max(1, round_half_up(prev_interval * ef_next))
        reps_next = prev_reps + 1

    due_at = now_ms + interval_days * MS_PER_DAY
    return {
        "q": q,
        "ef": ef_next,
        "intervalDays": interval_days,
        "reps": reps_next,
        "lapses": lapses_next,
        "dueAt": due_at,
        "requeueInSession": q < 3,
    }
