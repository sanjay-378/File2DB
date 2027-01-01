"""SQLite database connector and file-based database management."""

from __future__ import annotations

import os
import re
import sqlite3
from contextlib import contextmanager
from typing import Any, Iterable, Sequence

IDENTIFIER_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,62}$")


class ConnectorError(Exception):
    """Safe, user-facing connector failure."""


def validate_identifier(name: str, kind: str = "identifier") -> str:
    name = (name or "").strip()
    if not IDENTIFIER_RE.match(name):
        raise ConnectorError(
            f"Invalid {kind} name. Use letters, numbers and underscores, "
            "starting with a letter or underscore (max 63 characters)."
        )
    return name


def quote_identifier(name: str) -> str:
    return '"' + validate_identifier(name).replace('"', '""') + '"'


class DatabaseConnector:
    engine = "unknown"

    def test(self) -> None:
        raise NotImplementedError

    def list_databases(self) -> list[str]:
        raise NotImplementedError

    def create_database(self, name: str) -> None:
        raise NotImplementedError

    def list_tables(self, database: str) -> list[str]:
        raise NotImplementedError

    def table_exists(self, database: str, table: str) -> bool:
        raise NotImplementedError

    def create_table(self, database: str, table: str, columns: Sequence[tuple[str, str]], replace: bool) -> None:
        raise NotImplementedError

    def insert_rows(self, database: str, table: str, columns: Sequence[str], rows: Iterable[Sequence[Any]]) -> int:
        raise NotImplementedError


class SQLiteConnector(DatabaseConnector):
    engine = "sqlite"

    TYPE_MAP = {
        "INTEGER": "INTEGER",
        "DECIMAL": "REAL",
        "DATETIME": "TEXT",
        "BOOLEAN": "INTEGER",
        "TEXT": "TEXT",
    }

    def __init__(self, **kwargs):
        base_dir = os.path.abspath(os.getenv("SQLITE_DATABASE_DIR", "./_sqlite_databases"))
        os.makedirs(base_dir, exist_ok=True)
        self.base_dir = base_dir

    def _path(self, database: str) -> str:
        safe = validate_identifier(database, "database")
        return os.path.join(self.base_dir, f"{safe}.sqlite3")

    @contextmanager
    def _connect(self, database: str | None = None):
        if database:
            path = self._path(database)
        else:
            path = os.path.abspath(os.getenv("SQLITE_TEST_PATH", os.path.join(self.base_dir, "file2db.sqlite3")))
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            conn = sqlite3.connect(path, timeout=30)
            conn.execute("PRAGMA foreign_keys = ON")
            yield conn
        except sqlite3.Error as err:
            raise ConnectorError("Unable to access the SQLite database.") from err
        finally:
            if "conn" in locals():
                conn.close()

    def test(self) -> None:
        with self._connect("file2db") as conn:
            conn.execute("SELECT 1").fetchone()

    def list_databases(self) -> list[str]:
        names = []
        if os.path.isdir(self.base_dir):
            for filename in os.listdir(self.base_dir):
                if filename.lower().endswith(".sqlite3"):
                    name = filename[:-8]
                    try:
                        names.append(validate_identifier(name, "database"))
                    except ConnectorError:
                        continue
        if "file2db" not in names:
            names.append("file2db")
        return sorted(names)

    def create_database(self, name: str) -> None:
        safe = validate_identifier(name, "database")
        path = self._path(safe)
        try:
            conn = sqlite3.connect(path)
            conn.execute("SELECT 1")
            conn.close()
        except sqlite3.Error as err:
            raise ConnectorError("Unable to create the SQLite database.") from err

    def list_tables(self, database: str) -> list[str]:
        with self._connect(database) as conn:
            rows = conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
            ).fetchall()
            return [row[0] for row in rows]

    def table_exists(self, database: str, table: str) -> bool:
        safe_table = validate_identifier(table, "table")
        with self._connect(database) as conn:
            row = conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
                (safe_table,),
            ).fetchone()
            return row is not None

    def create_table(self, database: str, table: str, columns: Sequence[tuple[str, str]], replace: bool) -> None:
        safe_table = quote_identifier(table)
        if not columns:
            raise ConnectorError("The file has no usable columns.")
        cols_sql = ", ".join(
            f"{quote_identifier(col)} {self.TYPE_MAP.get(ctype, 'TEXT')}"
            for col, ctype in columns
        )
        with self._connect(database) as conn:
            if replace:
                conn.execute(f"DROP TABLE IF EXISTS {safe_table}")
            conn.execute(f"CREATE TABLE IF NOT EXISTS {safe_table} ({cols_sql})")
            conn.commit()

    def insert_rows(self, database: str, table: str, columns: Sequence[str], rows: Iterable[Sequence[Any]]) -> int:
        rows = list(rows)
        if not rows:
            return 0
        safe_table = quote_identifier(table)
        col_sql = ", ".join(quote_identifier(column) for column in columns)
        placeholders = ", ".join(["?"] * len(columns))
        sql = f"INSERT INTO {safe_table} ({col_sql}) VALUES ({placeholders})"
        with self._connect(database) as conn:
            conn.executemany(sql, rows)
            conn.commit()
        return len(rows)


def get_connector(engine: str, **kwargs) -> DatabaseConnector:
    if engine == "sqlite":
        return SQLiteConnector(**kwargs)
    raise ConnectorError(f"Database engine '{engine}' is not supported yet.")
