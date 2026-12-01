"""
scripts/upload_evidence_to_supabase.py

One-time upload of existing local evidence files (data/evidence/complaints/...)
into the private Supabase Storage bucket.

Does NOT modify or delete local evidence files or data/operational.db.
Usage:
    SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... python -m scripts.upload_evidence_to_supabase [--dry-run] [--sync-pg]
"""

import argparse
import mimetypes
import sys
from pathlib import Path

from api import operational_db as db
from api import storage_service as storage_svc

LOCAL_EVIDENCE_ROOT = Path(__file__).resolve().parent.parent / "data" / "evidence" / "complaints"

CONTENT_TYPE_BY_EXT = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}


def upload_all(dry_run: bool = False, sync_pg: bool = False) -> None:
    if not dry_run and not storage_svc.is_object_storage_enabled():
        print("ERROR: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.")
        sys.exit(1)

    if not LOCAL_EVIDENCE_ROOT.is_dir():
        print(f"ERROR: Local evidence directory not found: {LOCAL_EVIDENCE_ROOT}")
        sys.exit(1)

    files = sorted(p for p in LOCAL_EVIDENCE_ROOT.rglob("*") if p.is_file())
    print(f"Found {len(files)} local evidence file(s) under {LOCAL_EVIDENCE_ROOT}.")

    uploaded = 0
    for path in files:
        rel = path.relative_to(LOCAL_EVIDENCE_ROOT)
        if len(rel.parts) != 2:
            print(f"  SKIP unexpected path layout: {rel}")
            continue
        reference_no, filename = rel.parts
        object_key = storage_svc.build_evidence_object_key(reference_no, filename)
        ext = path.suffix.lower()
        content_type = CONTENT_TYPE_BY_EXT.get(ext) or mimetypes.guess_type(filename)[0] or "application/octet-stream"

        if dry_run:
            print(f"  [DRY-RUN] {path.name} -> {object_key} ({content_type}, {path.stat().st_size} bytes)")
            continue

        data = path.read_bytes()
        storage_svc.upload_evidence_object(object_key, data, content_type)
        uploaded += 1
        print(f"  UPLOADED: {object_key} ({len(data)} bytes)")

    if sync_pg:
        if not db.is_postgres():
            print("ERROR: --sync-pg requires DATABASE_URL to target PostgreSQL.")
            sys.exit(1)
        conn = db.get_db_connection()
        try:
            with conn:
                rows = conn.execute(
                    """
                    SELECT e.id, e.file_path, e.stored_filename, c.reference_no
                    FROM complaint_evidence e
                    JOIN complaints c ON e.complaint_id = c.id;
                    """
                ).fetchall()
                updated = 0
                for r in rows:
                    obj_key = storage_svc.derive_object_key_from_row(dict(r))
                    if obj_key and r["file_path"] != obj_key:
                        if not dry_run:
                            conn.execute(
                                "UPDATE complaint_evidence SET file_path = ? WHERE id = ?;",
                                (obj_key, r["id"]),
                            )
                        updated += 1
                print(f"{'[DRY-RUN] Would normalize' if dry_run else 'Normalized'} {updated} PostgreSQL complaint_evidence rows.")
        finally:
            conn.close()

    print(f"Done. Uploaded={uploaded}, DryRun={dry_run}")


def main():
    parser = argparse.ArgumentParser(description="Upload local evidence files to Supabase Storage.")
    parser.add_argument("--dry-run", action="store_true", help="List planned uploads without writing.")
    parser.add_argument("--sync-pg", action="store_true", help="Normalize PostgreSQL complaint_evidence.file_path to relative keys.")
    args = parser.parse_args()
    upload_all(dry_run=args.dry_run, sync_pg=args.sync_pg)


if __name__ == "__main__":
    main()
