"""Restaurant Complaint Tracker: DFA/regex, classification, routing and priority dispatch."""
import os, re, sqlite3
from datetime import datetime, timedelta

DB_PATH = os.environ.get("TRACKER_DB", os.path.join(os.path.dirname(os.path.abspath(__file__)), "tracker.db"))
AGING_HOURS = 24
SLA_HOURS = 48
CENTRAL = "FSO-CEN"
CATEGORIES = ["Hygiene", "Adulteration", "Mislabeling", "Foreign-Object", "Service"]
PRIORITY = {"Adulteration": 1, "Foreign-Object": 1, "Hygiene": 2, "Mislabeling": 3, "Service": 4, "Unclassified": 4}
PLABEL = {1: "P1 Critical", 2: "P2 High", 3: "P3 Medium", 4: "P4 Low"}
CONFLICT_ORDER = ["Adulteration", "Foreign-Object", "Hygiene", "Mislabeling", "Service"]
KEYWORDS = {
    "Adulteration": [r"\bdilut\w*", r"\badulterat\w*", r"\bchemical\w*", r"\bfake\b", r"\bsynthetic\b", r"\bspurious\b", r"\bcolou?ring agent\b"],
    "Foreign-Object": [r"\bglass\b", r"\bhairs?\b", r"\bstones?\b", r"\bpebbles?\b", r"\bmetal\b", r"\bplastic\b", r"\bnails?\b", r"\bwires?\b", r"\bforeign object\b", r"\binsect\w*\b"],
    "Hygiene": [r"\bdirt\w*", r"\bunhygien\w*", r"\bhygien\w*", r"\bfilth\w*", r"\bcockroach\w*", r"\brats?\b", r"\bpests?\b", r"\bflies\b", r"\bunclean\b", r"\bmou?ld\w*", r"\bsanitation\b"],
    "Mislabeling": [r"\bexpir\w*", r"\bmislabel\w*", r"\blabel\w*", r"\bmrp\b", r"\bbest before\b", r"\bfalse (claim|advertis)\w*", r"\bmanufactur\w*"],
    "Service": [r"\brude\b", r"\bslow\b", r"\bdelay\w*", r"\bservice\b", r"\bstaff\b", r"\bwaiter\b", r"\bovercharg\w*", r"\bbill\b", r"\bbehaviou?r\b", r"\brefus\w*", r"\bwait\w*"],
}
ID_REGEX = re.compile(r"^COMP-[0-9]{8}-[A-Z]{3}[0-9]{4}$")

# DFA: fixed prefix, 8 date digits, hyphen, 3 uppercase letters, 4 digits.
_SEQ = list("COMP-") + ["D"] * 8 + ["-"] + ["A"] * 3 + ["D"] * 4
ACCEPT = len(_SEQ)
def _match(sym, ch):
    if sym == "D": return ch in "0123456789"
    if sym == "A": return "A" <= ch <= "Z"
    return ch == sym
def dfa_delta(state, ch):
    if state < 0 or state >= ACCEPT: return -1
    return state + 1 if _match(_SEQ[state], ch) else -1
def dfa_validate(s):
    st, trace = 0, [0]
    for ch in s:
        st = dfa_delta(st, ch); trace.append(st)
        if st == -1: break
    return st == ACCEPT, trace
def validate_id(cid):
    cid = "" if cid is None else str(cid).strip()
    d_ok, trace = dfa_validate(cid); r_ok = bool(ID_REGEX.fullmatch(cid))
    res = {"complaint_id": cid, "dfa": d_ok, "regex": r_ok, "agree": d_ok == r_ok, "dfa_trace": trace, "date_ok": False, "valid": False, "reason": "", "resto_code": None, "date": None}
    if not d_ok or not r_ok:
        res["reason"] = "Malformed ID: expected COMP-YYYYMMDD-AAA1234 (3 capital letters + 4 digits)."; return res
    ds, code = cid[5:13], cid[14:]
    try: dt = datetime.strptime(ds, "%Y%m%d")
    except ValueError:
        res["reason"] = f"Impossible date '{ds}' in complaint ID."; return res
    res.update(date_ok=True, valid=True, resto_code=code, date=dt.date().isoformat(), reason="Valid complaint ID.")
    return res

def classify(desc):
    text = (desc or "").lower(); hits = {}
    for cat in CONFLICT_ORDER:
        found = [m.group(0) for pattern in KEYWORDS[cat] for m in [re.search(pattern, text)] if m]
        if found: hits[cat] = found
    if not hits:
        return {"category": "Unclassified", "manual_review": True, "matched": {}, "conflict": False, "note": "No supported keyword matched. Sent for manual review; no category assigned."}
    cat = next(c for c in CONFLICT_ORDER if c in hits)
    return {"category": cat, "manual_review": False, "matched": hits, "conflict": len(hits) > 1, "note": f"Matched {list(hits)}; deterministic risk order selected {cat}" if len(hits) > 1 else f"Matched {cat}"}

SCHEMA = """
CREATE TABLE IF NOT EXISTS reporters(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, email TEXT UNIQUE, phone TEXT);
CREATE TABLE IF NOT EXISTS handlers(id TEXT PRIMARY KEY, name TEXT, zone TEXT, role TEXT, available INTEGER DEFAULT 1, capacity INTEGER DEFAULT 3);
CREATE TABLE IF NOT EXISTS routing_config(prefix TEXT PRIMARY KEY, zone TEXT, primary_handler TEXT, backup_handler TEXT);
CREATE TABLE IF NOT EXISTS complaints(id INTEGER PRIMARY KEY AUTOINCREMENT, complaint_id TEXT UNIQUE, reporter_id INTEGER, resto_code TEXT, description TEXT, urgency TEXT, category TEXT, manual_review INTEGER DEFAULT 0, priority INTEGER, sla_deadline TEXT, zone TEXT, status TEXT DEFAULT 'Pending', handler_id TEXT, dfa_ok INTEGER, regex_ok INTEGER, validation_msg TEXT, created_at TEXT, updated_at TEXT, resolved_at TEXT);
CREATE TABLE IF NOT EXISTS assignments(id INTEGER PRIMARY KEY AUTOINCREMENT, complaint_id TEXT, handler_id TEXT, decision TEXT, note TEXT, ts TEXT, active INTEGER DEFAULT 0);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_assignment ON assignments(complaint_id) WHERE active=1;
CREATE TABLE IF NOT EXISTS status_history(id INTEGER PRIMARY KEY AUTOINCREMENT, complaint_id TEXT, status TEXT, note TEXT, ts TEXT);
CREATE TABLE IF NOT EXISTS rejections(id INTEGER PRIMARY KEY AUTOINCREMENT, complaint_id TEXT, reason TEXT, ts TEXT);
"""
# Demonstration data only. Replace with the department's verified prefix-to-district register.
SAMPLE_ROUTES = {
    "AAA": "Zone 1", "ABC": "Zone 1", "DEF": "Zone 1",
    "GHI": "Zone 2", "JKL": "Zone 2",
    "MNO": "Zone 3", "PQR": "Zone 3",
    "STU": "Zone 4", "VWX": "Zone 4",
}
class ClosingConnection(sqlite3.Connection):
    def __exit__(self, exc_type, exc, tb):
        try:
            return super().__exit__(exc_type, exc, tb)
        finally:
            self.close()

def connect():
    c = sqlite3.connect(DB_PATH, timeout=15, factory=ClosingConnection); c.row_factory = sqlite3.Row; c.execute("PRAGMA foreign_keys=ON"); return c
def _ts(now=None): return (now or datetime.now()).isoformat(timespec="seconds")
def init_db():
    with connect() as c:
        c.executescript(SCHEMA)
        if c.execute("SELECT COUNT(*) FROM handlers").fetchone()[0] == 0:
            for i in range(1, 5):
                c.execute("INSERT INTO handlers VALUES(?,?,?,?,1,3)", (f"FSO-0{i}", f"Sample Officer {i}", f"Zone {i}", "Primary"))
                c.execute("INSERT INTO handlers VALUES(?,?,?,?,1,3)", (f"FSO-0{i+4}", f"Sample Backup Officer {i}", f"Zone {i}", "Backup"))
            c.execute("INSERT INTO handlers VALUES(?,?,?,?,1,10)", (CENTRAL, "Central Fallback Desk (sample)", "Central", "Fallback"))
        # Enforce the current routing-key contract on every startup:
        # only exactly three uppercase ASCII letters are valid restaurant prefixes.
        # This removes legacy A-Z rows from older project versions while preserving
        # valid three-letter mappings already configured by the department.
        c.execute("""
            DELETE FROM routing_config
            WHERE length(prefix) != 3
               OR prefix GLOB '*[^A-Z]*'
               OR zone NOT IN ('Zone 1','Zone 2','Zone 3','Zone 4')
        """)
        if c.execute("SELECT COUNT(*) FROM routing_config").fetchone()[0] == 0:
            for prefix, zone in SAMPLE_ROUTES.items():
                n = int(zone[-1])
                c.execute(
                    "INSERT OR IGNORE INTO routing_config VALUES(?,?,?,?)",
                    (prefix, zone, f"FSO-0{n}", f"FSO-0{n+4}")
                )

def load(c, hid):
    return c.execute("SELECT COUNT(*) FROM complaints WHERE handler_id=? AND status IN('Assigned','In Progress')", (hid,)).fetchone()[0]
def eligible(c, hid):
    h = c.execute("SELECT * FROM handlers WHERE id=?", (hid,)).fetchone()
    return bool(h and h["available"] and load(c, hid) < h["capacity"])
def effective_priority(p, created, now):
    waited = max(0, (now - datetime.fromisoformat(created)).total_seconds() / 3600)
    return max(1, p - int(waited // AGING_HOURS))
def try_route(c, cp):
    # Unclassified complaints are not assigned to a guessed category; send to central review.
    if cp["manual_review"]:
        if eligible(c, CENTRAL): return "Central", CENTRAL, "MANUAL_REVIEW", "Unclassified report routed to central manual-review desk"
        return "Central", None, "QUEUED", "Manual-review desk unavailable/full; queued for review"
    prefix = cp["resto_code"][:3]
    rc = c.execute("SELECT * FROM routing_config WHERE prefix=?", (prefix,)).fetchone()
    if rc is None:
        if eligible(c, CENTRAL): return "Central", CENTRAL, "FALLBACK", f"Unknown registered prefix {prefix}; central fallback"
        return "Central", None, "QUEUED", f"Unknown prefix {prefix}; central fallback unavailable/full"
    zone = rc["zone"]
    if eligible(c, rc["primary_handler"]): return zone, rc["primary_handler"], "PRIMARY", "Primary zone officer available"
    if eligible(c, rc["backup_handler"]): return zone, rc["backup_handler"], "BACKUP", "Primary unavailable/at capacity; assigned to configured zone backup"
    if eligible(c, CENTRAL):
        if cp["priority"] == 1: return zone, CENTRAL, "ESCALATION", "Critical P1 report escalated to central desk; zone officers unavailable/full"
        return zone, CENTRAL, "FALLBACK", "Zone officers unavailable/full; central fallback used"
    return zone, None, "QUEUED", "Primary, backup and central fallback unavailable/full; waiting queue"
def _log(c, cid, hid, decision, note, now, active=0):
    c.execute("INSERT INTO assignments(complaint_id,handler_id,decision,note,ts,active) VALUES(?,?,?,?,?,?)", (cid, hid, decision, note, _ts(now), active))
def _hist(c, cid, status, note, now): c.execute("INSERT INTO status_history(complaint_id,status,note,ts) VALUES(?,?,?,?)", (cid, status, note, _ts(now)))
def assign(c, cp, now):
    if cp["handler_id"] or cp["status"] != "Pending": return False
    zone, handler, decision, note = try_route(c, cp)
    c.execute("UPDATE complaints SET zone=? WHERE complaint_id=?", (zone, cp["complaint_id"]))
    if handler:
        c.execute("UPDATE complaints SET handler_id=?,status='Assigned',updated_at=? WHERE complaint_id=?", (handler, _ts(now), cp["complaint_id"]))
        _log(c, cp["complaint_id"], handler, decision, note, now, active=1); _hist(c, cp["complaint_id"], "Assigned", f"{decision}: {handler}", now); return True
    if not c.execute("SELECT 1 FROM assignments WHERE complaint_id=? AND decision='QUEUED'", (cp["complaint_id"],)).fetchone(): _log(c, cp["complaint_id"], None, "QUEUED", note, now)
    return False
def process_queue(c, now=None):
    """Non-preemptive multilevel priority queue; aging promotes one level per 24h; FIFO ties."""
    now = now or datetime.now(); done = []
    rows = c.execute("SELECT * FROM complaints WHERE status='Pending' AND handler_id IS NULL").fetchall()
    rows = sorted(rows, key=lambda r: (effective_priority(r["priority"], r["created_at"], now), r["created_at"], r["id"]))
    for r in rows:
        ep = effective_priority(r["priority"], r["created_at"], now)
        if ep < r["priority"]:
            note = f"Aging: {PLABEL[r['priority']]} -> effective {PLABEL[ep]}"
            if not c.execute("SELECT 1 FROM assignments WHERE complaint_id=? AND decision='AGING' AND note=?", (r["complaint_id"], note)).fetchone(): _log(c, r["complaint_id"], None, "AGING", note, now)
        if assign(c, r, now): done.append(r["complaint_id"])
    return done
def queue_order(c, now=None):
    now = now or datetime.now(); rows = c.execute("SELECT * FROM complaints WHERE status='Pending' AND handler_id IS NULL").fetchall()
    out = [dict(r, effective_priority=effective_priority(r["priority"], r["created_at"], now)) for r in rows]
    return sorted(out, key=lambda r: (r["effective_priority"], r["created_at"], r["id"]))
def submit_complaint(data, now=None):
    now = now or datetime.now(); v = validate_id(data.get("complaint_id"))
    with connect() as c:
        if not v["valid"]:
            c.execute("INSERT INTO rejections(complaint_id,reason,ts) VALUES(?,?,?)", (v["complaint_id"], v["reason"], _ts(now)))
            return {"ok": False, "status_code": 422, "error": v["reason"], "validation": v}
        if c.execute("SELECT 1 FROM complaints WHERE complaint_id=?", (v["complaint_id"],)).fetchone(): return {"ok": False, "status_code": 409, "error": "Duplicate complaint ID; already submitted.", "validation": v}
        email = (data.get("email") or "").strip().lower() or f"anon-{v['complaint_id']}"
        c.execute("INSERT OR IGNORE INTO reporters(name,email,phone) VALUES(?,?,?)", (data.get("name") or "Anonymous", email, data.get("phone")))
        rid = c.execute("SELECT id FROM reporters WHERE email=?", (email,)).fetchone()[0]
        cl = classify(data.get("description")); p = PRIORITY[cl["category"]]; override = False
        if data.get("urgency") == "Emergency" and p > 1: p, override = 1, True
        sla = _ts(now + timedelta(hours=SLA_HOURS)) if p == 1 else None
        prefix = v["resto_code"][:3]
        zr = c.execute("SELECT zone FROM routing_config WHERE prefix=?", (prefix,)).fetchone()
        c.execute("""INSERT INTO complaints(complaint_id,reporter_id,resto_code,description,urgency,category,manual_review,priority,sla_deadline,zone,status,dfa_ok,regex_ok,validation_msg,created_at,updated_at)
                     VALUES(?,?,?,?,?,?,?,?,?,?,'Pending',1,1,?,?,?)""", (v["complaint_id"], rid, v["resto_code"], data.get("description", ""), data.get("urgency") or "Normal", cl["category"], int(cl["manual_review"]), p, sla, zr["zone"] if zr else "Central", cl["note"], _ts(now), _ts(now)))
        _hist(c, v["complaint_id"], "Pending", "Submitted, validated and classified" if not cl["manual_review"] else "Submitted; awaiting central manual review", now)
        if override: _log(c, v["complaint_id"], None, "OVERRIDE", "Urgency=Emergency: priority overridden to P1", now)
        process_queue(c, now); row = get_complaint(c, v["complaint_id"])
    return {"ok": True, "status_code": 201, "complaint": row, "validation": v, "classification": cl}
def get_complaint(c, cid):
    r = c.execute("SELECT c.*, h.name handler_name, p.name reporter_name FROM complaints c LEFT JOIN handlers h ON h.id=c.handler_id LEFT JOIN reporters p ON p.id=c.reporter_id WHERE complaint_id=?", (cid,)).fetchone()
    if not r: return None
    d = dict(r); d["priority_label"] = PLABEL[d["priority"]]
    d["history"] = [dict(x) for x in c.execute("SELECT status,note,ts FROM status_history WHERE complaint_id=? ORDER BY id", (cid,))]
    d["routing"] = [dict(x) for x in c.execute("SELECT handler_id,decision,note,ts FROM assignments WHERE complaint_id=? ORDER BY id", (cid,))]
    return d
NEXT = {"Assigned": "In Progress", "In Progress": "Resolved"}
def update_status(cid, new, now=None):
    now = now or datetime.now()
    with connect() as c:
        r = c.execute("SELECT * FROM complaints WHERE complaint_id=?", (cid,)).fetchone()
        if not r: return False, "Complaint not found"
        if NEXT.get(r["status"]) != new: return False, f"Invalid transition {r['status']} -> {new}"
        c.execute("UPDATE complaints SET status=?,updated_at=?,resolved_at=? WHERE complaint_id=?", (new, _ts(now), _ts(now) if new == "Resolved" else None, cid))
        _hist(c, cid, new, "Status updated by handler", now)
        if new == "Resolved": c.execute("UPDATE assignments SET active=0 WHERE complaint_id=? AND active=1", (cid,)); process_queue(c, now)
    return True, "ok"
def set_handler(hid, available=None, capacity=None, now=None):
    now = now or datetime.now()
    with connect() as c:
        h = c.execute("SELECT * FROM handlers WHERE id=?", (hid,)).fetchone()
        if not h: return False
        if capacity is not None and int(capacity) < load(c, hid): return False
        if available is not None: c.execute("UPDATE handlers SET available=? WHERE id=?", (int(bool(available)), hid))
        if capacity is not None: c.execute("UPDATE handlers SET capacity=? WHERE id=?", (int(capacity), hid))
        if available is not None and not available:
            for r in c.execute("SELECT complaint_id FROM complaints WHERE handler_id=? AND status='Assigned'", (hid,)).fetchall():
                c.execute("UPDATE complaints SET handler_id=NULL,status='Pending' WHERE complaint_id=?", (r[0],)); c.execute("UPDATE assignments SET active=0 WHERE complaint_id=? AND active=1", (r[0],)); _hist(c, r[0], "Pending", f"{hid} unavailable; re-queued", now)
        process_queue(c, now)
    return True
def handlers_with_load(c): return [dict(h, load=load(c, h["id"])) for h in c.execute("SELECT * FROM handlers ORDER BY id")]
def routing_overview(c, now=None):
    return {"routing_table": [dict(r) for r in c.execute("SELECT * FROM routing_config ORDER BY prefix")], "handlers": handlers_with_load(c), "queue": queue_order(c, now),
            "backup_assignments": [dict(r) for r in c.execute("SELECT * FROM assignments WHERE decision IN('BACKUP','FALLBACK','ESCALATION','MANUAL_REVIEW') ORDER BY id DESC")],
            "escalations": [dict(r) for r in c.execute("SELECT * FROM assignments WHERE decision IN('ESCALATION','OVERRIDE','AGING','MANUAL_REVIEW') ORDER BY id DESC")]}
def stats(c):
    g = lambda q: {r[0]: r[1] for r in c.execute(q)}
    st = g("SELECT status,COUNT(*) FROM complaints GROUP BY status"); total = sum(st.values()); res = st.get("Resolved", 0); now = _ts()
    one = lambda q, a=(): c.execute(q, a).fetchone()[0]
    return {"total": total, "pending": st.get("Pending", 0), "assigned": st.get("Assigned", 0), "in_progress": st.get("In Progress", 0), "resolved": res, "unresolved": total-res,
            "rejected": one("SELECT COUNT(*) FROM rejections"), "by_zone": g("SELECT zone,COUNT(*) FROM complaints GROUP BY zone"), "by_category": g("SELECT category,COUNT(*) FROM complaints GROUP BY category"),
            "by_priority": g("SELECT 'P'||priority,COUNT(*) FROM complaints GROUP BY priority"), "priority_resolved": g("SELECT 'P'||priority,COUNT(*) FROM complaints WHERE status='Resolved' GROUP BY priority"),
            "sla": {"p1_total": one("SELECT COUNT(*) FROM complaints WHERE priority=1"), "p1_open": one("SELECT COUNT(*) FROM complaints WHERE priority=1 AND status!='Resolved'"),
                    "p1_breached": one("SELECT COUNT(*) FROM complaints WHERE priority=1 AND ((status!='Resolved' AND sla_deadline<?) OR (status='Resolved' AND resolved_at>sla_deadline))", (now,))}}
