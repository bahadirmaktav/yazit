"""One-time migration: adds default_value column to type_fields table."""
import sqlite3
import os

db_path = os.path.join(os.path.dirname(__file__), "..", "idl.db")

conn = sqlite3.connect(db_path)
try:
    conn.execute("ALTER TABLE type_fields ADD COLUMN default_value TEXT")
    conn.commit()
    print("Migration successful: default_value column added to type_fields.")
except sqlite3.OperationalError as e:
    if "duplicate column" in str(e):
        print("Already migrated: column exists.")
    else:
        raise
finally:
    conn.close()
