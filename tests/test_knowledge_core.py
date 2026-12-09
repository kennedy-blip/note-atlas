import unittest
from api.note_atlas import handle_get_route, handle_post_route
from python_atlas import (
    bm25_search,
    build_knowledge_graph,
    canonical_hash,
    compute_ego_network,
    create_document,
    insert_block,
    insert_text_at,
    merge_ops,
    move_block,
    parse_markdown,
    serialize_markdown,
    set_block_prop,
    sm2_schedule,
)
from python_atlas.database_engine import evaluate_formula, query_database, export_database_csv


class KnowledgeCoreTests(unittest.TestCase):
    def test_crdt_convergence(self):
        base = create_document("d1", "genesis")
        b1 = insert_block(base, "b1", block_type="h1", initial_text="Hello World")
        base_ops = list(base["ops"])

        r1 = create_document("d1", "alpha")
        merge_ops(r1, base_ops)
        insert_text_at(r1, "b1", 6, "CRDT ")
        set_block_prop(r1, "b1", "checked", True)

        r2 = create_document("d1", "beta")
        merge_ops(r2, base_ops)
        insert_text_at(r2, "b1", 6, "Sync ")
        insert_block(r2, "b2", block_type="paragraph", origin_left=b1["placementKey"], initial_text="Note")
        move_block(r2, "b1", None)

        m1 = create_document("d1", "m1")
        merge_ops(m1, r1["ops"] + r2["ops"])

        m2 = create_document("d1", "m2")
        merge_ops(m2, list(reversed(r2["ops"])) + list(reversed(r1["ops"])))

        self.assertEqual(canonical_hash(m1)["hash"], canonical_hash(m2)["hash"])

    def test_bm25_and_sm2(self):
        docs = [
            {"id": "a", "title": "Offline CRDT", "content": "CRDT merge offline"},
            {"id": "b", "title": "Cooking", "content": "Pasta recipe"},
        ]
        hits = bm25_search(docs, "offline crdt")
        self.assertEqual(hits[0]["id"], "a")

        s1 = sm2_schedule({"ef": 2.5, "intervalDays": 0, "reps": 0}, "good", 0)
        s2 = sm2_schedule(s1, "good", s1["dueAt"])
        self.assertEqual(s1["intervalDays"], 1)
        self.assertEqual(s2["intervalDays"], 6)

    def test_markdown_and_graph(self):
        md = "# Note\n\n- [ ] Task\n\n| A | B |\n| --- | --- |\n| 1 | 2 |"
        blocks = parse_markdown(md)
        self.assertEqual(serialize_markdown(blocks), md)

        pages = [
            {"id": "p1", "title": "Alpha", "content": "See [[Beta]] #core"},
            {"id": "p2", "title": "Beta", "content": "Back to [[Alpha]] #core"},
            {"id": "p3", "title": "Orphan", "content": "Alone"},
        ]
        g = build_knowledge_graph(pages)
        self.assertEqual(g["orphans"], ["p3"])
        ego = compute_ego_network("p1", g["nodes"], g["edges"], g["pageranks"])
        self.assertEqual(ego["hop1"], ["p2"])

    def test_database_formulas_and_api_routes(self):
        schema = [
            {"id": "title", "name": "Task", "type": "text"},
            {"id": "due", "name": "Due", "type": "date"},
            {"id": "days_left", "name": "DaysLeft", "type": "formula", "formula": 'prop("Due") - now()'},
        ]
        # 2026-12-12 00:00 UTC vs 2026-12-09 00:00 UTC = +3.0 days
        now_ms = 1797033600000 - 3 * 86400000
        days = evaluate_formula('prop("Due") - now()', {"values": {"due": "2026-12-12"}}, schema, now_ms=now_ms)
        self.assertEqual(days, 3.0)

        db = {
            "schema": schema,
            "rows": [
                {"id": "r1", "values": {"title": "Ship APK", "due": "2026-12-12"}},
                {"id": "r2", "values": {"title": "Draft", "due": "2026-12-10"}},
            ],
            "filters": [],
            "sorts": [{"propId": "title", "dir": "asc"}],
            "groupBy": None,
        }
        q = query_database(db, now_ms=now_ms)
        self.assertEqual(q["rows"][0]["id"], "r2")
        self.assertIn("Ship APK", export_database_csv(db))

        status, h = handle_get_route("/api/health")
        self.assertEqual(status, 200)
        self.assertTrue(h["ok"])

        st2, dq = handle_post_route("/api/database/query", {"database": db, "nowMs": now_ms, "includeCsv": True})
        self.assertEqual(st2, 200)
        self.assertEqual(dq["filteredCount"], 2)

        st3, syn = handle_post_route("/api/sync", {"clientId": "test-dev", "deltas": [{"id": "d-1", "type": "page"}]})
        self.assertEqual(st3, 200)
        self.assertIn("d-1", syn["ackIds"])


if __name__ == "__main__":
    unittest.main()
