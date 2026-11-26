"""
User creation script.
Usage: py scripts/create_user.py <username> <password>
Run from the backend/ directory.
"""
import sys

from app.auth.jwt import hash_password
from app.database import Base, SessionLocal, engine
from app.models.models import User

Base.metadata.create_all(bind=engine)

if len(sys.argv) != 3:
    print("Usage: py scripts/create_user.py <username> <password>")
    sys.exit(1)

username, password = sys.argv[1], sys.argv[2]

db = SessionLocal()
if db.query(User).filter(User.username == username).first():
    print(f"User already exists: {username}")
    db.close()
    sys.exit(0)

user = User(username=username, hashed_password=hash_password(password))
db.add(user)
db.commit()
print(f"User created: {username}")
db.close()
