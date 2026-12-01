"""Part D - 25 documented tests (unittest). Run from project root:  python -m unittest discover -s tests -v"""
import os, sys, tempfile, unittest
from datetime import datetime, timedelta
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "backend"))
import tracker as t

def sub(cid, desc, **kw): return t.submit_complaint({"complaint_id": cid, "description": desc, **kw})
def mk(n, desc="Dirty kitchen", **kw): return sub(f"COMP-20261113-AAA{1000+n}", desc, **kw)
def off(*hs):
    for h in hs: t.set_handler(h, available=False)

class T(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.TemporaryDirectory(); t.DB_PATH = os.path.join(self.d.name, "test.db"); t.init_db()
    def tearDown(self): self.d.cleanup()

    def test_01_valid_id_dfa_regex_agree(self):  # Part A: valid format, DFA == Regex
        v = t.validate_id("COMP-20261113-ABC1234"); self.assertTrue(v["valid"] and v["dfa"] and v["regex"]); self.assertEqual(v["resto_code"], "ABC1234")
    def test_02_invalid_ids_rejected_and_agree(self):  # malformed IDs rejected; DFA and Regex agree on every input
        for bad in ["COMP-20261113-AB1234", "COMP-20261113-ABC123", "comp-20261113-ABC1234", "COMP-2026113-ABC1234", "COMP-20261113-ABC12345", "", "COMP-20261113-A1C1234"]:
            with self.subTest(bad=bad):
                v = t.validate_id(bad); self.assertFalse(v["valid"]); self.assertEqual(v["dfa"], v["regex"])
    def test_03_impossible_dates_rejected(self):
        for d in ("20261340", "20260230", "20250229", "20261100"): self.assertFalse(t.validate_id(f"COMP-{d}-ABC1234")["valid"], d)
        self.assertTrue(t.validate_id("COMP-20240229-ABC1234")["valid"])
    def test_04_all_five_categories(self):
        for cat, d in {"Hygiene": "Dirty and unhygienic kitchen", "Adulteration": "Diluted milk and chemical adulteration", "Mislabeling": "Expired product wrong label",
                       "Foreign-Object": "Glass pieces found inside food", "Service": "Rude staff and slow service"}.items():
            self.assertEqual(t.classify(d)["category"], cat)
    def test_05_conflicting_keywords_deterministic(self):
        self.assertEqual(t.classify("Hair found in dirty kitchen")["category"], "Foreign-Object")
        self.assertEqual(t.classify("Dirty kitchen and rude staff")["category"], "Hygiene")
        self.assertEqual(t.classify("Chemical smell, glass in food")["category"], "Adulteration"); self.assertTrue(t.classify("Hair found in dirty kitchen")["conflict"])
    def test_06_unknown_description_manual_review(self):
        c = t.classify("The thing was weird"); self.assertTrue(c["manual_review"]); self.assertNotIn(c["category"], t.CATEGORIES)
    def test_07_invalid_submission_not_classified_or_dispatched(self):
        self.assertFalse(sub("COMP-20261113-AB1234", "Dirty")["ok"])
        with t.connect() as c:
            self.assertEqual(c.execute("SELECT COUNT(*) FROM complaints").fetchone()[0], 0); self.assertEqual(c.execute("SELECT COUNT(*) FROM assignments").fetchone()[0], 0)
            self.assertEqual(c.execute("SELECT COUNT(*) FROM rejections").fetchone()[0], 1)
    def test_08_demo_foreign_object_zone1_fso01(self):
        c = sub("COMP-20261113-ABC1234", "Glass pieces found inside food")["complaint"]
        self.assertEqual((c["category"], c["priority"], c["zone"], c["handler_id"], c["status"]), ("Foreign-Object", 1, "Zone 1", "FSO-01", "Assigned")); self.assertTrue(c["sla_deadline"])
    def test_09_demo_hygiene_zone2_p2(self):
        c = sub("COMP-20261113-GHI1234", "Dirty and unhygienic kitchen")["complaint"]; self.assertEqual((c["category"], c["priority_label"], c["zone"]), ("Hygiene", "P2 High", "Zone 2"))
    def test_10_demo_adulteration_zone3_48h_sla(self):
        c = t.submit_complaint({"complaint_id": "COMP-20261113-MNO1234", "description": "Diluted milk and chemical adulteration"}, now=datetime(2026, 11, 13, 10))["complaint"]
        self.assertEqual((c["category"], c["priority"], c["zone"], c["sla_deadline"]), ("Adulteration", 1, "Zone 3", "2026-11-15T10:00:00"))
    def test_11_unknown_prefix_central_fallback(self):
        with t.connect() as c: c.execute("DELETE FROM routing_config WHERE prefix='QRS'")
        r = sub("COMP-20261113-QRS1234", "Rude staff")["complaint"]; self.assertEqual((r["handler_id"], r["zone"]), (t.CENTRAL, "Central"))
    def test_12_unavailable_primary_uses_backup(self):
        off("FSO-01"); c = sub("COMP-20261113-ABC1234", "Dirty kitchen")["complaint"]; self.assertEqual((c["handler_id"], c["routing"][-1]["decision"]), ("FSO-05", "BACKUP"))
    def test_13_capacity_overflow_backup_fallback_queue(self):
        for h in ("FSO-01", "FSO-05", t.CENTRAL): t.set_handler(h, capacity=1)
        self.assertEqual([mk(i)["complaint"]["handler_id"] for i in range(4)], ["FSO-01", "FSO-05", t.CENTRAL, None])
        with t.connect() as c: self.assertEqual(c.execute("SELECT status FROM complaints WHERE handler_id IS NULL").fetchone()[0], "Pending")
    def test_14_p1_escalation_logged(self):
        off("FSO-01", "FSO-05"); c = sub("COMP-20261113-ABC1234", "Glass found in food")["complaint"]
        self.assertEqual((c["handler_id"], c["routing"][-1]["decision"]), (t.CENTRAL, "ESCALATION"))
    def test_15_priority_order_and_fifo_in_queue(self):
        off("FSO-01", "FSO-05", t.CENTRAL); n = datetime.now()
        for i, (d, m) in enumerate([("Rude staff", 0), ("Glass found in food", 1), ("Glass found in food", 2)], 1):
            t.submit_complaint({"complaint_id": f"COMP-20261113-AAA000{i}", "description": d}, now=n + timedelta(minutes=m))
        with t.connect() as c: self.assertEqual([x["complaint_id"][-1] for x in t.queue_order(c, n + timedelta(minutes=3))], ["2", "3", "1"])
    def test_16_aging_prevents_starvation(self):
        off("FSO-01", "FSO-05", t.CENTRAL)
        t.submit_complaint({"complaint_id": "COMP-20261113-AAA0001", "description": "Rude staff"}, now=datetime.now() - timedelta(hours=t.AGING_HOURS * 3))
        t.submit_complaint({"complaint_id": "COMP-20261113-AAA0002", "description": "Glass found in food"})
        with t.connect() as c:
            q = t.queue_order(c); self.assertEqual([x["complaint_id"][-1] for x in q], ["1", "2"]); self.assertEqual(q[0]["effective_priority"], 1)
            self.assertGreaterEqual(c.execute("SELECT COUNT(*) FROM assignments WHERE decision='AGING'").fetchone()[0], 1)
    def test_17_queue_drains_in_priority_order_on_resolve(self):
        off("FSO-05", t.CENTRAL); t.set_handler("FSO-01", capacity=1)
        a, b, c2 = mk(0, "Rude staff")["complaint"], mk(1, "Rude staff")["complaint"], mk(2, "Glass found in food")["complaint"]
        self.assertEqual((a["handler_id"], b["handler_id"], c2["handler_id"]), ("FSO-01", None, None))
        self.assertTrue(t.update_status(a["complaint_id"], "In Progress")[0] and t.update_status(a["complaint_id"], "Resolved")[0])
        with t.connect() as c: self.assertEqual(t.get_complaint(c, c2["complaint_id"])["handler_id"], "FSO-01"); self.assertIsNone(t.get_complaint(c, b["complaint_id"])["handler_id"])
    def test_18_duplicate_submission_and_assignment_prevented(self):
        self.assertTrue(sub("COMP-20261113-ABC1234", "Dirty")["ok"]); r = sub("COMP-20261113-ABC1234", "Dirty"); self.assertEqual((r["ok"], r["status_code"]), (False, 409))
        with t.connect() as c:
            self.assertFalse(t.assign(c, c.execute("SELECT * FROM complaints").fetchone(), datetime.now()))
            self.assertEqual(c.execute("SELECT COUNT(*) FROM assignments WHERE active=1").fetchone()[0], 1)
    def test_19_status_flow_and_invalid_transitions(self):
        cid = sub("COMP-20261113-ABC1234", "Dirty")["complaint"]["complaint_id"]
        self.assertFalse(t.update_status(cid, "Resolved")[0]); self.assertTrue(t.update_status(cid, "In Progress")[0] and t.update_status(cid, "Resolved")[0]); self.assertFalse(t.update_status(cid, "In Progress")[0])
        with t.connect() as c: self.assertEqual([h["status"] for h in t.get_complaint(c, cid)["history"]], ["Pending", "Assigned", "In Progress", "Resolved"])

    def test_21_routing_uses_complete_three_letter_prefix(self):
        # AAA and ABC share the first letter but have explicit three-letter mappings.
        a = sub("COMP-20261113-ABC1234", "Dirty kitchen")["complaint"]
        b = sub("COMP-20261113-AAB1234", "Dirty kitchen")["complaint"]
        self.assertEqual(a["zone"], "Zone 1")
        self.assertEqual(b["zone"], "Central")
        self.assertEqual(b["handler_id"], t.CENTRAL)

    def test_22_unclassified_report_goes_to_manual_review_desk(self):
        c = sub("COMP-20261113-ABC1234", "Something unusual happened")["complaint"]
        self.assertEqual(c["category"], "Unclassified")
        self.assertEqual(c["manual_review"], 1)
        self.assertEqual(c["handler_id"], t.CENTRAL)
        with t.connect() as db:
            decision = db.execute("SELECT decision FROM assignments WHERE complaint_id=? AND active=1", (c["complaint_id"],)).fetchone()[0]
        self.assertEqual(decision, "MANUAL_REVIEW")

    def test_20_persistence_priority_override_stats(self):
        self.assertEqual(sub("COMP-20261113-ABC1234", "Rude staff", urgency="Emergency")["complaint"]["priority"], 1)
        t.init_db()  # simulated restart: same file, fresh connection
        with t.connect() as c:
            self.assertEqual(t.get_complaint(c, "COMP-20261113-ABC1234")["handler_id"], "FSO-01"); s = t.stats(c)
            self.assertEqual((s["total"], s["assigned"], s["by_priority"]), (1, 1, {"P1": 1})); self.assertTrue(any(e["decision"] == "OVERRIDE" for e in t.routing_overview(c)["escalations"]))

    def test_23_legacy_single_letter_routes_are_migrated(self):
        # Simulate the old A-Z routing register left by the previous build.
        with t.connect() as db:
            db.execute("DELETE FROM routing_config")
            for ch in "ABCDEFGHIJKLMNOPQRSTUVWXYZ":
                zone_num = min((ord(ch)-65)//6+1, 4)
                db.execute("INSERT INTO routing_config VALUES(?,?,?,?)",
                           (ch, f"Zone {zone_num}", f"FSO-0{zone_num}", f"FSO-0{zone_num+4}"))
        t.init_db()
        with t.connect() as db:
            prefixes = [r["prefix"] for r in db.execute("SELECT prefix FROM routing_config")]
        self.assertTrue(prefixes)
        self.assertTrue(all(len(p) == 3 and p.isalpha() and p.isupper() for p in prefixes))
        self.assertIn("ABC", prefixes)

    def test_24_added_mapping_controls_future_complaint_dispatch(self):
        # Adding a prefix to the routing register must affect subsequent submissions.
        with t.connect() as db:
            db.execute("INSERT INTO routing_config VALUES(?,?,?,?)",
                       ("QWE", "Zone 2", "FSO-02", "FSO-06"))
        report = sub("COMP-20261113-QWE1234", "Dirty kitchen")["complaint"]
        self.assertEqual((report["zone"], report["handler_id"]), ("Zone 2", "FSO-02"))

    def test_25_removed_mapping_uses_central_fallback(self):
        with t.connect() as db:
            db.execute("DELETE FROM routing_config WHERE prefix='ABC'")
        report = sub("COMP-20261113-ABC1234", "Dirty kitchen")["complaint"]
        self.assertEqual((report["zone"], report["handler_id"]), ("Central", t.CENTRAL))

if __name__ == "__main__": unittest.main()
