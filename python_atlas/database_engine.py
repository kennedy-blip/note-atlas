"""
NOTE-ATLAS Python 3.12 Database Formula, Query, Rollup & CSV Mirror
Matches `src/lib/engines/formulaEval.js` and `src/lib/engines/databaseEngine.js`
so server-side database queries, rollups, and CSV exports share identical semantics.
"""

from __future__ import annotations

import csv
from datetime import datetime, timezone
import io
import math
import re
import time
from typing import Any


class DateValue:
    __slots__ = ("ms",)

    def __init__(self, ms: float) -> None:
        self.ms = float(ms)

    def __float__(self) -> float:
        return self.ms


def _parse_date_ms(val: Any) -> float | None:
    if isinstance(val, DateValue):
        return val.ms
    if isinstance(val, (int, float)) and not isinstance(val, bool):
        return float(val)
    if isinstance(val, str) and re.match(r"^\d{4}-\d{2}-\d{2}", val.strip()):
        txt = val.strip()
        try:
            if len(txt) == 10:
                dt = datetime.strptime(txt, "%Y-%m-%d").replace(tzinfo=timezone.utc)
            else:
                dt = datetime.fromisoformat(txt.replace("Z", "+00:00"))
            return dt.timestamp() * 1000.0
        except ValueError:
            return None
    return None


def _tokenize_formula(expr: str) -> list[tuple[str, Any]]:
    tokens: list[tuple[str, Any]] = []
    i = 0
    n = len(expr)
    while i < n:
        ch = expr[i]
        if ch.isspace():
            i += 1
            continue
        two = expr[i : i + 2]
        if two in ("==", "!=", ">=", "<=", "&&", "||"):
            tokens.append(("OP", two))
            i += 2
            continue
        if ch in "+-*/%><!(),":
            kind = "PAREN" if ch in "()" else ("COMMA" if ch == "," else "OP")
            tokens.append((kind, ch))
            i += 1
            continue
        if ch in ('"', "'"):
            quote = ch
            i += 1
            buf = []
            while i < n and expr[i] != quote:
                if expr[i] == "\\" and i + 1 < n:
                    i += 1
                buf.append(expr[i])
                i += 1
            i += 1
            tokens.append(("STR", "".join(buf)))
            continue
        if ch.isdigit() or (ch == "." and i + 1 < n and expr[i + 1].isdigit()):
            j = i
            while j < n and (expr[j].isdigit() or expr[j] == "."):
                j += 1
            tokens.append(("NUM", float(expr[i:j])))
            i = j
            continue
        if ch.isalpha() or ch == "_":
            j = i
            while j < n and (expr[j].isalnum() or expr[j] == "_"):
                j += 1
            word = expr[i:j]
            if word == "true":
                tokens.append(("BOOL", True))
            elif word == "false":
                tokens.append(("BOOL", False))
            else:
                tokens.append(("ID", word))
            i = j
            continue
        raise ValueError(f"Unexpected token {ch!r} in formula")
    return tokens


def evaluate_formula(expr: str, row: dict[str, Any] | None = None, schema: list[dict[str, Any]] | None = None, now_ms: float | None = None) -> Any:
    text = str(expr or "").strip()
    if not text:
        return ""
    tokens = _tokenize_formula(text)
    if not tokens:
        return ""
    pos = [0]
    row_obj = row or {}
    schema_list = schema or []
    schema_by_name = {p.get("name"): p for p in schema_list if p.get("name")}
    schema_by_id = {p.get("id"): p for p in schema_list if p.get("id")}
    cur_now = float(now_ms if now_ms is not None else time.time() * 1000.0)

    def peek() -> tuple[str, Any] | None:
        return tokens[pos[0]] if pos[0] < len(tokens) else None

    def consume() -> tuple[str, Any]:
        tok = tokens[pos[0]]
        pos[0] += 1
        return tok

    def to_num(val: Any) -> float:
        if isinstance(val, DateValue):
            return val.ms
        if isinstance(val, bool):
            return 1.0 if val else 0.0
        try:
            return float(val)
        except (TypeError, ValueError):
            return 0.0

    def parse_expr() -> Any:
        return parse_or()

    def parse_or() -> Any:
        left = parse_and()
        while (t := peek()) and t == ("OP", "||"):
            consume()
            right = parse_and()
            left = bool(left) or bool(right)
        return left

    def parse_and() -> Any:
        left = parse_eq()
        while (t := peek()) and t == ("OP", "&&"):
            consume()
            right = parse_eq()
            left = bool(left) and bool(right)
        return left

    def parse_eq() -> Any:
        left = parse_rel()
        while (t := peek()) and t[0] == "OP" and t[1] in ("==", "!="):
            op = consume()[1]
            right = parse_rel()
            if isinstance(left, DateValue):
                left_v = left.ms
            else:
                left_v = left
            right_v = right.ms if isinstance(right, DateValue) else right
            left = (left_v == right_v) if op == "==" else (left_v != right_v)
        return left

    def parse_rel() -> Any:
        left = parse_add()
        while (t := peek()) and t[0] == "OP" and t[1] in (">", "<", ">=", "<="):
            op = consume()[1]
            right = parse_add()
            a = to_num(left)
            b = to_num(right)
            if op == ">":
                left = a > b
            elif op == "<":
                left = a < b
            elif op == ">=":
                left = a >= b
            else:
                left = a <= b
        return left

    def parse_add() -> Any:
        left = parse_mul()
        while (t := peek()) and t[0] == "OP" and t[1] in ("+", "-"):
            op = consume()[1]
            right = parse_mul()
            if op == "-":
                if isinstance(left, DateValue) and isinstance(right, DateValue):
                    left = round((left.ms - right.ms) / 86_400_000.0, 1)
                else:
                    left = to_num(left) - to_num(right)
            else:
                if isinstance(left, str) or isinstance(right, str):
                    left = f"{left}{right}"
                else:
                    left = to_num(left) + to_num(right)
        return left

    def parse_mul() -> Any:
        left = parse_unary()
        while (t := peek()) and t[0] == "OP" and t[1] in ("*", "/", "%"):
            op = consume()[1]
            right = parse_unary()
            a = to_num(left)
            b = to_num(right)
            if op == "*":
                left = a * b
            elif op == "/":
                left = (a / b) if b != 0 else 0.0
            else:
                left = (a % b) if b != 0 else 0.0
        return left

    def parse_unary() -> Any:
        if (t := peek()) and t[0] == "OP" and t[1] in ("!", "-"):
            op = consume()[1]
            v = parse_unary()
            return (not bool(v)) if op == "!" else (-to_num(v))
        return parse_primary()

    def call_builtin(name: str, args: list[Any]) -> Any:
        if name == "prop":
            key = str(args[0]) if args else ""
            prop_def = schema_by_name.get(key) or schema_by_id.get(key)
            vals = row_obj.get("cells") or row_obj.get("values") or row_obj
            raw = vals.get(prop_def["id"]) if prop_def else vals.get(key)
            if raw is None and prop_def:
                raw = vals.get(prop_def.get("name"))
            if (prop_def and prop_def.get("type") == "date") or isinstance(raw, str) and re.match(r"^\d{4}-\d{2}-\d{2}", raw):
                ms = _parse_date_ms(raw)
                return DateValue(ms) if ms is not None else 0
            if isinstance(raw, list):
                return len(raw)
            return 0 if raw is None else raw
        if name == "now":
            return DateValue(cur_now)
        if name == "today":
            dt = datetime.fromtimestamp(cur_now / 1000.0, tz=timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
            return DateValue(dt.timestamp() * 1000.0)
        if name == "if":
            return args[1] if (args and args[0]) else (args[2] if len(args) > 2 else "")
        if name == "round":
            val = to_num(args[0] if args else 0)
            prec = int(to_num(args[1])) if len(args) > 1 else 0
            return round(val, prec) if prec > 0 else round(val)
        if name == "floor":
            return math.floor(to_num(args[0] if args else 0))
        if name == "ceil":
            return math.ceil(to_num(args[0] if args else 0))
        if name == "abs":
            return abs(to_num(args[0] if args else 0))
        if name == "min":
            return min((to_num(a) for a in args), default=0.0)
        if name == "max":
            return max((to_num(a) for a in args), default=0.0)
        if name == "len":
            first = args[0] if args else ""
            return len(first) if isinstance(first, (str, list, dict)) else len(str(first))
        if name == "concat":
            return "".join(str(a) for a in args)
        raise ValueError(f"Unknown formula function: {name}")

    def parse_primary() -> Any:
        tok = peek()
        if not tok:
            return ""
        kind, val = tok
        if kind in ("NUM", "STR", "BOOL"):
            consume()
            return val
        if kind == "PAREN" and val == "(":
            consume()
            inner = parse_expr()
            if peek() == ("PAREN", ")"):
                consume()
            return inner
        if kind == "ID":
            consume()
            if peek() == ("PAREN", "("):
                consume()
                args = []
                while peek() and peek() != ("PAREN", ")"):
                    args.append(parse_expr())
                    if peek() == ("COMMA", ","):
                        consume()
                if peek() == ("PAREN", ")"):
                    consume()
                return call_builtin(val, args)
            return row_obj.get(val, "")
        raise ValueError(f"Unexpected token {tok}")

    result = parse_expr()
    if isinstance(result, DateValue):
        return datetime.fromtimestamp(result.ms / 1000.0, tz=timezone.utc).strftime("%Y-%m-%d")
    return result


def compute_rollup(source_rows: list[dict[str, Any]], prop_id: str, agg: str = "count") -> Any:
    if not source_rows:
        return 0
    if agg == "count":
        return len(source_rows)
    vals = [(r.get("cells") or r.get("values") or {}).get(prop_id) for r in source_rows]
    if agg == "checked_pct":
        checked = sum(1 for v in vals if bool(v))
        return round((checked / len(source_rows)) * 100)
    nums = [float(v) for v in vals if isinstance(v, (int, float)) and not isinstance(v, bool)]
    if agg == "sum":
        return round(sum(nums), 2)
    if agg == "avg":
        return round(sum(nums) / len(nums), 2) if nums else 0
    return len(source_rows)


def query_database(db: dict[str, Any], db_map: dict[str, dict[str, Any]] | None = None, now_ms: float | None = None) -> dict[str, Any]:
    schema = db.get("properties") or db.get("schema") or []
    rows = list(db.get("rows") or [])
    filters = db.get("filters") or []
    sorts = db.get("sorts") or []
    group_by = db.get("groupBy")
    lookup = db_map or {}

    computed_rows = []
    for row in rows:
        vals = dict(row.get("cells") or row.get("values") or {})
        for prop in schema:
            ptype = prop.get("type")
            pid = prop.get("id")
            if ptype == "formula":
                try:
                    vals[pid] = evaluate_formula(prop.get("formula", ""), {"cells": vals}, schema, now_ms=now_ms)
                except Exception as exc:
                    vals[pid] = f"ERR: {exc}"
            elif ptype == "rollup":
                rel_prop_id = prop.get("relationPropId")
                rel_prop = next((p for p in schema if p.get("id") == rel_prop_id), None)
                target_db_id = prop.get("targetDbId") or (rel_prop.get("targetDbId") if rel_prop else "")
                target_db = lookup.get(target_db_id or "")
                linked_ids = vals.get(rel_prop_id) or []
                if target_db and isinstance(linked_ids, list):
                    matched = [r for r in (target_db.get("rows") or []) if r.get("id") in linked_ids]
                    vals[pid] = compute_rollup(matched, prop.get("targetPropId", ""), prop.get("aggregation") or prop.get("agg", "count"))
                else:
                    vals[pid] = 0
        computed_rows.append({**row, "cells": vals, "values": vals})

    def matches_filter(row: dict[str, Any], f: dict[str, Any]) -> bool:
        val = (row.get("values") or {}).get(f.get("propId"))
        op = f.get("op", "contains")
        target = f.get("value")
        if op == "is_empty":
            return val in (None, "", [])
        if op == "equals":
            return str(val or "").lower() == str(target or "").lower()
        if op == "contains":
            return str(target or "").lower() in str(val or "").lower()
        if op == "gt":
            return float(val or 0) > float(target or 0)
        if op == "lt":
            return float(val or 0) < float(target or 0)
        if op == "checked":
            return bool(val) is True
        return True

    filtered = [r for r in computed_rows if all(matches_filter(r, f) for f in filters)]

    for sort in reversed(sorts):
        pid = sort.get("propId")
        desc = sort.get("dir") == "desc"
        filtered.sort(key=lambda r: (0 if (r.get("values") or {}).get(pid) is None else 1, str((r.get("values") or {}).get(pid) or "").lower()), reverse=desc)

    groups: dict[str, list[dict[str, Any]]] = {}
    if group_by:
        for r in filtered:
            key = str((r.get("values") or {}).get(group_by) or "Uncategorized")
            groups.setdefault(key, []).append(r)

    return {"rows": filtered, "groups": groups, "totalCount": len(rows), "filteredCount": len(filtered)}


def export_database_csv(db: dict[str, Any], db_map: dict[str, dict[str, Any]] | None = None) -> str:
    schema = db.get("properties") or db.get("schema") or []
    result = query_database(db, db_map=db_map)
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([p.get("name", p.get("id", "")) for p in schema])
    for row in result["rows"]:
        vals = row.get("values") or {}
        line = []
        for p in schema:
            v = vals.get(p.get("id"))
            if isinstance(v, list):
                line.append("; ".join(str(x) for x in v))
            elif v is None:
                line.append("")
            else:
                line.append(str(v))
        writer.writerow(line)
    return buf.getvalue()
