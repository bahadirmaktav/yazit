"""
User creation script.
Usage (from backend/):
    py -m scripts.create_user <username> <password> [--sample]

--sample also gives the user the sample project (the same one new registrations get).
Username/password rules of /auth/register are not enforced here.
"""
import argparse

from app.auth.jwt import hash_password
from app.database import Base, SessionLocal, engine
from app.models.models import User
from app.samples.autonomous_robot import PROJECT_NAME, create_sample_project

Base.metadata.create_all(bind=engine)

ap = argparse.ArgumentParser(description="Create a Yazit user")
ap.add_argument("username")
ap.add_argument("password")
ap.add_argument("--sample", action="store_true", help=f"also create the '{PROJECT_NAME}' sample project")
args = ap.parse_args()

db = SessionLocal()
user = db.query(User).filter(User.username == args.username).first()
if user:
    print(f"User already exists: {args.username}")
else:
    user = User(username=args.username, hashed_password=hash_password(args.password))
    db.add(user)
    db.flush()
    print(f"User created: {args.username}")

if args.sample:
    if any(m.project.name == PROJECT_NAME for m in user.memberships):
        print(f"'{PROJECT_NAME}' already exists for {args.username}, skipped")
    else:
        project = create_sample_project(db, user)
        print(f"Sample project created: {PROJECT_NAME} (id={project.id})")
db.commit()
db.close()
