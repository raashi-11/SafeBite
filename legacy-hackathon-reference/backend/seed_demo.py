"""Initialize the database and add illustrative sample complaints if it is empty."""
import tracker as t
t.init_db()
samples = [
    ("COMP-20261113-ABC1234", "Glass pieces found inside food", "demo1@example.com"),
    ("COMP-20261113-GHI1234", "Dirty and unhygienic kitchen", "demo2@example.com"),
    ("COMP-20261113-MNO1234", "Diluted milk and chemical adulteration", "demo3@example.com"),
]
with t.connect() as c:
    empty = c.execute("SELECT COUNT(*) FROM complaints").fetchone()[0] == 0
if empty:
    for cid, description, email in samples:
        t.submit_complaint({"complaint_id": cid, "name": "Demo Reporter", "email": email, "phone": "9000000000", "description": description, "urgency": "Normal"})
    print("Demo complaints inserted.")
else:
    print("Existing complaints found; demo records were not duplicated.")
