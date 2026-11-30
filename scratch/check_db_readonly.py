import hashlib
import os
import shutil
import sqlite3
import tempfile

db_path = os.path.join("data", "operational.db")
stat = os.stat(db_path)
with open(db_path, "rb") as f:
    sha256 = hashlib.sha256(f.read()).hexdigest()

tmp = os.path.join(tempfile.gettempdir(), "op_copy_check.db")
shutil.copy2(db_path, tmp)
try:
    conn = sqlite3.connect(tmp)
    integrity = conn.execute("PRAGMA integrity_check").fetchone()[0]
    tables = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")]
    counts = {t: conn.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0] for t in tables}
    conn.close()
finally:
    if os.path.exists(tmp):
        os.remove(tmp)

print(f"DB_SIZE={stat.st_size}")
print(f"DB_MTIME={stat.st_mtime}")
print(f"DB_SHA256={sha256}")
print(f"PRAGMA_INTEGRITY_CHECK={integrity}")
for k, v in counts.items():
    print(f"ROW_COUNT {k}={v}")
