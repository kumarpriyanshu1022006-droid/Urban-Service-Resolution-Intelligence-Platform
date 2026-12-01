"""
scripts/export_historical_sample.py

One-time read-only export of the first 50,000 rows and 12 required columns
from the 14.48 GB NYC 311 CSV into a compact ZSTD-compressed Parquet snapshot
at data/historical_sample.parquet.

Does NOT modify, move, or delete the original CSV file.
Usage:
    python -m scripts.export_historical_sample
"""

import os
import sys
from pathlib import Path
import duckdb

DEFAULT_SOURCE_CSV = Path(r"C:\Users\kumar\Urban\export.csv")
TARGET_PARQUET = Path(__file__).resolve().parent.parent / "data" / "historical_sample.parquet"
SAMPLE_ROW_LIMIT = 50000

REQUIRED_COLUMNS = [
    "Unique Key",
    "Agency",
    "Agency Name",
    "Problem (formerly Complaint Type)",
    "Problem Detail (formerly Descriptor)",
    "Location Type",
    "Incident Zip",
    "Incident Address",
    "City",
    "Borough",
    "Open Data Channel Type",
    "Created Date",
    "Closed Date",
    "Status",
    "Community Board",
    "Council District",
    "Police Precinct",
    "Latitude",
    "Longitude",
]


def export_sample() -> None:
    raw_src = os.environ.get("HISTORICAL_CSV_PATH", "").strip()
    source_csv = Path(raw_src) if raw_src else DEFAULT_SOURCE_CSV
    if not source_csv.is_file():
        print(f"ERROR: Source CSV not found: {source_csv}")
        sys.exit(1)

    TARGET_PARQUET.parent.mkdir(parents=True, exist_ok=True)
    src_sql = str(source_csv).replace("\\", "/").replace("'", "''")
    dst_sql = str(TARGET_PARQUET).replace("\\", "/").replace("'", "''")
    cols_sql = ", ".join(f'"{c}"' for c in REQUIRED_COLUMNS)

    con = duckdb.connect(":memory:")
    con.execute("PRAGMA max_memory='512MB'")
    con.execute("PRAGMA threads=2")
    try:
        query = f"""
        COPY (
            SELECT {cols_sql}
            FROM read_csv('{src_sql}', header=true, sample_size=200, all_varchar=true)
            LIMIT {SAMPLE_ROW_LIMIT}
        ) TO '{dst_sql}' (FORMAT PARQUET, COMPRESSION ZSTD);
        """
        con.execute(query)
        row_count = con.execute(f"SELECT COUNT(*) FROM read_parquet('{dst_sql}')").fetchone()[0]
        schema_cols = [r[0] for r in con.execute(f"DESCRIBE SELECT * FROM read_parquet('{dst_sql}')").fetchall()]
        size_bytes = TARGET_PARQUET.stat().st_size
        print(f"Exported: {TARGET_PARQUET}")
        print(f"Rows: {row_count}, Columns ({len(schema_cols)}): {schema_cols}")
        print(f"Size: {size_bytes} bytes ({round(size_bytes / (1024 * 1024), 2)} MB)")
    finally:
        con.close()


if __name__ == "__main__":
    export_sample()
