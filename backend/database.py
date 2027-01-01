"""File2DB application database stored in SQLite."""

import os

from dotenv import load_dotenv
from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

load_dotenv()

APP_DB_PATH = os.path.abspath(os.getenv("APP_DB_PATH", "./file2db.sqlite3"))


class Base(DeclarativeBase):
    pass


engine = create_engine(
    f"sqlite:///{APP_DB_PATH.replace(os.sep, '/')}",
    connect_args={"check_same_thread": False},
    future=True,
)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)


def ensure_app_database() -> None:
    os.makedirs(os.path.dirname(APP_DB_PATH), exist_ok=True)


def init_db() -> None:
    from models import Connection, ImportJob, User  # noqa: F401

    ensure_app_database()
    Base.metadata.create_all(bind=engine)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
