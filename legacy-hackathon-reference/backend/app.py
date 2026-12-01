from flask import Flask, jsonify, request
import tracker as t
app = Flask(__name__)
t.init_db()

@app.get('/api/health')
def health(): return jsonify(ok=True, service='Restaurant Complaint Tracker API')
@app.post('/api/validate')
def validate(): return jsonify(t.validate_id((request.json or {}).get('complaint_id', '')))
@app.post('/api/classify')
def classify():
    cl=t.classify((request.json or {}).get('description','')); cl['priority']=t.PLABEL[t.PRIORITY[cl['category']]]; return jsonify(cl)
@app.post('/api/complaints')
def submit():
    r=t.submit_complaint(request.json or {}); return jsonify(r),r['status_code']
@app.get('/api/complaints')
def complaints():
    q="SELECT c.*,h.name handler_name FROM complaints c LEFT JOIN handlers h ON h.id=c.handler_id WHERE 1=1"; args=[]
    for key in ('status','zone','category'):
        if request.args.get(key): q+=f' AND c.{key}=?'; args.append(request.args[key])
    if request.args.get('handler'): q+=' AND c.handler_id=?'; args.append(request.args['handler'])
    if request.args.get('search'):
        q+=' AND (c.complaint_id LIKE ? OR c.description LIKE ?)'; args += [f"%{request.args['search']}%"]*2
    with t.connect() as c: rows=[dict(r,priority_label=t.PLABEL[r['priority']]) for r in c.execute(q+' ORDER BY c.created_at DESC,c.id DESC',args)]
    return jsonify(rows)
@app.get('/api/complaints/<path:cid>')
def one(cid):
    with t.connect() as c: r=t.get_complaint(c,cid)
    return (jsonify(r),200) if r else (jsonify(error='Report not found'),404)
@app.patch('/api/complaints/<path:cid>/status')
def status(cid):
    ok,msg=t.update_status(cid,(request.json or {}).get('status')); return jsonify(ok=ok,message=msg),200 if ok else 400
@app.get('/api/handlers')
def handlers():
    with t.connect() as c: return jsonify(t.handlers_with_load(c))
@app.patch('/api/handlers/<hid>')
def handler(hid):
    b=request.json or {}; ok=t.set_handler(hid,b.get('available'),b.get('capacity')); return jsonify(ok=ok,message='Updated' if ok else 'Unknown handler or capacity is below current active workload'),200 if ok else 400
@app.get('/api/routing')
def routing():
    # Defensive cleanup also runs here so an already-running development server
    # cannot keep exposing legacy one-letter rows after a code update.
    with t.connect() as c:
        c.execute("DELETE FROM routing_config WHERE length(prefix)!=3 OR prefix GLOB '*[^A-Z]*'")
        if c.execute("SELECT COUNT(*) FROM routing_config").fetchone()[0] == 0:
            for prefix, zone in t.SAMPLE_ROUTES.items():
                n = int(zone[-1])
                c.execute("INSERT OR IGNORE INTO routing_config VALUES(?,?,?,?)",
                          (prefix, zone, f"FSO-0{n}", f"FSO-0{n+4}"))
        return jsonify(t.routing_overview(c))
@app.put('/api/routing/<prefix>')
def edit_route(prefix):
    b=request.json or {}; p=prefix.upper(); zone=b.get('zone'); primary=b.get('primary_handler'); backup=b.get('backup_handler')
    if len(p)!=3 or not p.isalpha() or not p.isascii() or not p.isupper(): return jsonify(error='Prefix must be exactly three uppercase letters (A-Z).'),400
    if zone not in [f'Zone {i}' for i in range(1,5)]: return jsonify(error='Zone must be Zone 1, Zone 2, Zone 3 or Zone 4.'),400
    with t.connect() as c:
        for hid,role in ((primary,'Primary'),(backup,'Backup')):
            h=c.execute('SELECT * FROM handlers WHERE id=?',(hid,)).fetchone()
            if not h: return jsonify(error=f'Unknown {role.lower()} handler.'),400
            if h['zone']!=zone or h['role']!=role: return jsonify(error=f'{role} handler must be a {role.lower()} officer registered for {zone}.'),400
        if primary==backup: return jsonify(error='Primary and backup handlers must be different.'),400
        c.execute('INSERT INTO routing_config(prefix,zone,primary_handler,backup_handler) VALUES(?,?,?,?) ON CONFLICT(prefix) DO UPDATE SET zone=excluded.zone,primary_handler=excluded.primary_handler,backup_handler=excluded.backup_handler',(p,zone,primary,backup))
        saved = c.execute('SELECT * FROM routing_config WHERE prefix=?',(p,)).fetchone()
    return jsonify(ok=True,message=f'{p} mapped to {zone}.',mapping=dict(saved))
@app.delete('/api/routing/<prefix>')
def delete_route(prefix):
    p=prefix.upper()
    with t.connect() as c: cur=c.execute('DELETE FROM routing_config WHERE prefix=?',(p,))
    return jsonify(ok=cur.rowcount>0),200 if cur.rowcount else 404
@app.post('/api/queue/dispatch')
def dispatch():
    with t.connect() as c: return jsonify(assigned=t.process_queue(c))
@app.get('/api/stats')
def stats():
    with t.connect() as c: return jsonify(t.stats(c))
if __name__=='__main__': app.run(host='127.0.0.1',port=5000,debug=True)
