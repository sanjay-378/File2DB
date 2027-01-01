"""Database connector layer.

Only MySQL is implemented. Everything MySQL-specific lives here so that a
PostgreSQLConnector / MSSQLConnector / MongoConnector can be added later by
implementing the same DatabaseConnector interface, without touching the API
routes, the import service, or the frontend.
"""

from __future__ import annotations

import re
from contextlib import contextmanager
from typing import Any, Iterable, Sequence

import pymysql

IDENTIFIER_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,62}$")

# MySQL system schemas we never offer as import targets.
SYSTEM_SCHEMAS = {"information_schema", "performance_schema", "mysql", "sys"}


class ConnectorError(Exception):
    """Safe, user-facing connector failure (never contains server internals)."""


def validate_identifier(name: str, kind: str = "identifier") -> str:
    """Allow only simple identifiers; used for database/table/column names."""
    name = (name or "").strip()
    if not IDENTIFIER_RE.match(name):
        raise ConnectorError(
            f"Invalid {kind} name. Use letters, numbers and underscores, "
            "starting with a letter or underscore (max 63 characters)."
        )
    return name


def quote_identifier(name: str) -> str:
    return "`" + validate_identifier(name).replace("`", "") + "`"


class DatabaseConnector:
    """Interface every database connector must implement."""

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

    def create_table(
        self, database: str, table: str, columns: Sequence[tuple[str, str]], replace: bool
    ) -> None:
        raise NotImplementedError

    def insert_rows(
        self,
        database: str,
        table: str,
        columns: Sequence[str],
        rows: Iterable[Sequence[Any]],
    ) -> int:
        raise NotImplementedError


class MySQLConnector(DatabaseConnector):
    engine = "mysql"

    # Logical type -> MySQL column type.
    TYPE_MAP = {
        "INTEGER": "BIGINT NULL",
        "DECIMAL": "DECIMAL(20,6) NULL",
        "DATETIME": "DATETIME NULL",
        "BOOLEAN": "TINYINT(1) NULL",
        "TEXT": "TEXT NULL",
    }

    def __init__(self, host: str, port: int, username: str, password: str):
        self.host = (host or "").strip()
        self.port = int(port or 3306)
        self.username = username or ""
        self.password = password or ""

    # --- low level ---------------------------------------------------------

    @contextmanager
    def _connect(self, database: str | None = None):
        try:
            conn = pymysql.connect(
                host=self.host,
                port=self.port,
                user=self.username,
                password=self.password,
                database=validate_identifier(database, "database") if database else None,
                connect_timeout=8,
                read_timeout=120,
                write_timeout=300,
                charset="utf8mb4",
                autocommit=False,
            )
        except pymysql.err.OperationalError:
            raise ConnectorError(
                "Unable to connect to MySQL. Check host, port, username and password."
            )
        except pymysql.MySQLError:
            raise ConnectorError("Unable to connect to MySQL.")
        try:
            yield conn
        finally:
            try:
                conn.close()
            except Exception:
                pass

    # --- interface ---------------------------------------------------------

    def test(self) -> None:
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT 1")
                cur.fetchone()

    def list_databases(self) -> list[str]:
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute("SHOW DATABASES")
                names = [row[0] for row in cur.fetchall()]
        return sorted(n for n in names if n.lower() not in SYSTEM_SCHEMAS)

    def create_database(self, name: str) -> None:
        safe = quote_identifier(name)
        with self._connect() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    f"CREATE DATABASE {safe} "
                    "CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
                )
            conn.commit()

    def list_tables(self, database: str) -> list[str]:
        with self._connect(database) as conn:
            with conn.cursor() as cur:
                cur.execute("SHOW TABLES")
                return sorted(row[0] for row in cur.fetchall())

    def table_exists(self, database: str, table: str) -> bool:
        validate_identifier(table, "table")
        with self._connect(database) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT COUNT(*) FROM information_schema.tables "
                    "WHERE table_schema = %s AND table_name = %s",
                    (database, table),
                )
                return bool(cur.fetchone()[0])

    def create_table(
        self, database: str, table: str, columns: Sequence[tuple[str, str]], replace: bool
    ) -> None:
        safe_table = quote_identifier(table)
        cols_sql = ", ".join(
            f"{quote_identifier(col)} {self.TYPE_MAP.get(ctype, 'TEXT NULL')}"
            for col, ctype in columns
        )
        if not cols_sql:
            raise ConnectorError("The file has no usable columns.")
        with self._connect(database) as conn:
            with conn.cursor() as cur:
                if replace:
                    cur.execute(f"DROP TABLE IF EXISTS {safe_table}")
                cur.execute(
                    f"CREATE TABLE IF NOT EXISTS {safe_table} ({cols_sql}) "
                    "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"
                )
            conn.commit()

    def insert_rows(
        self,
        database: str,
        table: str,
        columns: Sequence[str],
        rows: Iterable[Sequence[Any]],
    ) -> int:
        """Bulk insert one chunk with a single batched statement."""
        rows = list(rows)
        if not rows:
            return 0
        safe_table = quote_identifier(table)
        col_sql = ", ".join(quote_identifier(c) for c in columns)
        placeholders = ", ".join(["%s"] * len(columns))
        sql = f"INSERT INTO {safe_table} ({col_sql}) VALUES ({placeholders})"
        with self._connect(database) as conn:
            with conn.cursor() as cur:
                cur.executemany(sql, rows)  # one batched statement, never row-by-row
            conn.commit()
        return len(rows)


def get_connector(engine: str, **kwargs) -> DatabaseConnector:
    """Connector factory. Add new engines here when they are implemented."""
    if engine == "mysql":
        return MySQLConnector(**kwargs)
    raise ConnectorError(f"Database engine '{engine}' is not supported yet.")
