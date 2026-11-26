"""One-time migration: add base_type column to custom_types table."""
import sqlite3
import os

db_path = os.path.join(os.path.dirname(__file__), "..", "idl.db")

conn = sqlite3.connect(db_path)
try:
    conn.execute("ALTER TABLE custom_types ADD COLUMN base_type TEXT DEFAULT 'uint8'")
    conn.commit()
    print("Migration successful: added base_type column to custom_types.")
except sqlite3.OperationalError as e:
    if "duplicate column" in str(e):
        print("Column already exists, skipping.")
    else:
        raise
finally:
    conn.close()
