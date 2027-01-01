"""File analysis and chunked bulk import.

Design rules:
- Files are read in chunks; whole large files are never held in memory.
- Rows are inserted in batches (never one INSERT per row).
- A failing file never aborts the other files.
- Row-level failures are collected and reported, the rest of the rows continue.
"""

from __future__ import annotations

import json
import math
import os
import re
import threading
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Iterator

import pandas as pd
from dotenv import load_dotenv

from sqlite_db import ConnectorError, DatabaseConnector, validate_identifier

load_dotenv()

UPLOAD_DIR = os.path.abspath(os.getenv("UPLOAD_DIR", "./_uploads"))
os.makedirs(UPLOAD_DIR, exist_ok=True)

CSV_EXT = {".csv"}
EXCEL_EXT = {".xlsx", ".xls"}
ALLOWED_EXT = CSV_EXT | EXCEL_EXT
MAX_PREVIEW_ROWS = 50
CHUNK_SIZE = 5000
MAX_ROW_ERRORS = 200


# --------------------------------------------------------------------------- #
# Temp file handling
# --------------------------------------------------------------------------- #

def file_path(file_id: str, ext: str) -> str:
    return os.path.join(UPLOAD_DIR, f"{file_id}{ext}")


def meta_path(file_id: str) -> str:
    return os.path.join(UPLOAD_DIR, f"{file_id}.meta.json")


def save_upload(filename: str, data: bytes) -> tuple[str, str]:
    ext = os.path.splitext(filename or "")[1].lower()
    if ext not in ALLOWED_EXT:
        raise ValueError("Only .csv, .xlsx and .xls files are supported.")
    file_id = uuid.uuid4().hex
    path = file_path(file_id, ext)
    with open(path, "wb") as fh:
        fh.write(data)
    return file_id, ext


def load_meta(file_id: str) -> dict | None:
    try:
        with open(meta_path(file_id), "r", encoding="utf-8") as fh:
            return json.load(fh)
    except OSError:
        return None


def store_meta(file_id: str, meta: dict) -> None:
    with open(meta_path(file_id), "w", encoding="utf-8") as fh:
        json.dump(meta, fh)


def delete_temp_file(file_id: str) -> None:
    try:
        names = os.listdir(UPLOAD_DIR)
    except OSError:
        return
    for name in names:
        if name.startswith(file_id):
            try:
                os.remove(os.path.join(UPLOAD_DIR, name))
            except OSError:
                pass


# --------------------------------------------------------------------------- #
# Naming + type detection
# --------------------------------------------------------------------------- #

def suggest_table_name(filename: str, sheet: str | None = None) -> str:
    base = os.path.splitext(os.path.basename(filename or "table"))[0]
    if sheet:
        base = sheet
    name = re.sub(r"[^A-Za-z0-9]+", "_", base).strip("_").lower()
    name = re.sub(r"_+", "_", name)
    if not name:
        return "imported_table"
    if not re.match(r"^[a-z_]", name):
        name = f"t_{name}"
    return name[:63]


def normalize_column(name: Any, index: int) -> str:
    raw = "" if name is None else str(name)
    col = re.sub(r"[^A-Za-z0-9]+", "_", raw).strip("_").lower()
    col = re.sub(r"_+", "_", col)
    if not col:
        return f"col_{index + 1}"
    if not re.match(r"^[a-z_]", col):
        col = f"c_{col}"
    return col[:63]


def unique_columns(names: list[str]) -> list[str]:
    out: list[str] = []
    seen: dict[str, int] = {}
    for n in names:
        if n in seen:
            seen[n] += 1
            n = f"{n}_{seen[n]}"[:63]
        else:
            seen[n] = 0
        out.append(n)
    return out


_INT_RE = re.compile(r"^[+-]?\d{1,18}$")
_DEC_RE = re.compile(r"^[+-]?(\d+\.\d*|\.\d+|\d+)$")
_BOOL_VALUES = {"true", "false", "yes", "no"}
_BLANKS = {"nan", "nat", "none", "null", ""}


def _clean_samples(values: list[Any]) -> list[str]:
    out = []
    for v in values:
        if v is None:
            continue
        s = str(v).strip()
        if s.lower() in _BLANKS:
            continue
        out.append(s)
    return out


def detect_type(values: list[Any]) -> str:
    samples = _clean_samples(values)
    if not samples:
        return "TEXT"
    if all(_INT_RE.match(s) for s in samples):
        return "INTEGER"
    if all(_DEC_RE.match(s.replace(",", "")) for s in samples):
        return "DECIMAL"
    if all(s.lower() in _BOOL_VALUES for s in samples):
        return "BOOLEAN"
    try:
        parsed = pd.to_datetime(pd.Series(samples), errors="coerce")
        if bool(parsed.notna().all()):
            return "DATETIME"
    except Exception:
        pass
    return "TEXT"


# --------------------------------------------------------------------------- #
# Reading
# --------------------------------------------------------------------------- #

def excel_sheet_names(path: str) -> list[str]:
    xls = pd.ExcelFile(path)
    try:
        return [str(s) for s in xls.sheet_names]
    finally:
        xls.close()


def read_chunks(path: str, ext: str, sheet: str | None) -> Iterator[pd.DataFrame]:
    """Yield dataframes of at most CHUNK_SIZE rows."""
    if ext in CSV_EXT:
        reader = pd.read_csv(
            path,
            chunksize=CHUNK_SIZE,
            dtype=str,
            encoding_errors="replace",
        )
        for chunk in reader:
            yield chunk
    else:
        # pandas has no streaming Excel reader; read the sheet then slice it.
        df = pd.read_excel(path, sheet_name=sheet or 0, dtype=str)
        total = len(df)
        if total == 0:
            yield df
            return
        for start in range(0, total, CHUNK_SIZE):
            yield df.iloc[start : start + CHUNK_SIZE]


def count_rows(path: str, ext: str, sheet: str | None) -> int:
    if ext in CSV_EXT:
        total = 0
        for chunk in pd.read_csv(
            path, chunksize=CHUNK_SIZE, dtype=str, usecols=[0], encoding_errors="replace"
        ):
            total += len(chunk)
        return total
    df = pd.read_excel(path, sheet_name=sheet or 0, dtype=str)
    return len(df)


def analyze_target(path: str, ext: str, sheet: str | None) -> dict:
    """Column names, detected types and a 50-row preview for one sheet/file."""
    if ext in CSV_EXT:
        head = pd.read_csv(path, nrows=500, dtype=str, encoding_errors="replace")
    else:
        head = pd.read_excel(path, sheet_name=sheet or 0, dtype=str, nrows=500)

    raw_cols = list(head.columns)
    columns = unique_columns([normalize_column(c, i) for i, c in enumerate(raw_cols)])
    types = [detect_type(head[c].tolist()) for c in raw_cols]

    preview_df = head.head(MAX_PREVIEW_ROWS).fillna("")
    preview = [
        [("" if v is None else str(v)) for v in row]
        for row in preview_df.itertuples(index=False, name=None)
    ]
    return {
        "columns": [
            {"name": columns[i], "source": str(raw_cols[i]), "type": types[i]}
            for i in range(len(columns))
        ],
        "preview": preview,
        "row_count": count_rows(path, ext, sheet),
    }


# --------------------------------------------------------------------------- #
# Value coercion
# --------------------------------------------------------------------------- #

class RowValueError(Exception):
    def __init__(self, column: str, value: Any, message: str):
        super().__init__(message)
        self.column = column
        self.value = value
        self.message = message


def coerce(value: Any, ctype: str, column: str) -> Any:
    if value is None:
        return None
    if isinstance(value, float) and math.isnan(value):
        return None
    text = str(value).strip()
    if text.lower() in _BLANKS:
        return None
    try:
        if ctype == "INTEGER":
            if not _INT_RE.match(text):
                raise ValueError
            return int(text)
        if ctype == "DECIMAL":
            return float(text.replace(",", ""))
        if ctype == "BOOLEAN":
            low = text.lower()
            if low in {"true", "yes", "1"}:
                return 1
            if low in {"false", "no", "0"}:
                return 0
            raise ValueError
        if ctype == "DATETIME":
            ts = pd.to_datetime(text, errors="coerce")
            if pd.isna(ts):
                raise ValueError
            return ts.to_pydatetime()
        return text
    except (ValueError, TypeError, OverflowError):
        friendly = {
            "INTEGER": "Invalid integer value",
            "DECIMAL": "Invalid decimal value",
            "BOOLEAN": "Invalid true/false value",
            "DATETIME": "Invalid date value",
        }.get(ctype, "Invalid value")
        raise RowValueError(column, text, friendly)


# --------------------------------------------------------------------------- #
# Job tracking (live progress) + runner
# --------------------------------------------------------------------------- #

@dataclass
class FileProgress:
    file_id: str
    filename: str
    sheet: str | None
    table: str
    mode: str
    total_rows: int = 0
    rows_processed: int = 0
    rows_imported: int = 0
    rows_failed: int = 0
    status: str = "pending"  # pending | running | completed | failed
    error: str | None = None
    row_errors: list[dict] = field(default_factory=list)

    @property
    def percent(self) -> int:
        if self.status == "completed":
            return 100
        if not self.total_rows:
            return 0
        return min(99, int(self.rows_processed * 100 / self.total_rows))

    def to_dict(self) -> dict:
        return {
            "file_id": self.file_id,
            "filename": self.filename,
            "sheet": self.sheet,
            "table": self.table,
            "mode": self.mode,
            "total_rows": self.total_rows,
            "rows_processed": self.rows_processed,
            "rows_imported": self.rows_imported,
            "rows_failed": self.rows_failed,
            "status": self.status,
            "error": self.error,
            "row_errors": self.row_errors,
            "percent": self.percent,
        }


@dataclass
class Job:
    id: int
    user_id: int
    database: str
    files: list[FileProgress]
    status: str = "running"
    started_at: float = field(default_factory=time.time)
    finished_at: float | None = None
    current_file: str | None = None

    @property
    def elapsed(self) -> int:
        end = self.finished_at or time.time()
        return int(end - self.started_at)

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "database_name": self.database,
            "status": self.status,
            "current_file": self.current_file,
            "files_total": len(self.files),
            "files_done": sum(1 for f in self.files if f.status in ("completed", "failed")),
            "files_succeeded": sum(1 for f in self.files if f.status == "completed"),
            "files_failed": sum(1 for f in self.files if f.status == "failed"),
            "rows_processed": sum(f.rows_processed for f in self.files),
            "rows_imported": sum(f.rows_imported for f in self.files),
            "rows_failed": sum(f.rows_failed for f in self.files),
            "duration_seconds": self.elapsed,
            "files": [f.to_dict() for f in self.files],
        }


_JOBS: dict[int, Job] = {}
_LOCK = threading.Lock()


def register_job(job: Job) -> None:
    with _LOCK:
        _JOBS[job.id] = job


def get_job(job_id: int) -> Job | None:
    with _LOCK:
        return _JOBS.get(job_id)


def _import_one(
    connector: DatabaseConnector, database: str, fp: FileProgress, path: str, ext: str
) -> None:
    meta = analyze_target(path, ext, fp.sheet)
    columns = [c["name"] for c in meta["columns"]]
    types = [c["type"] for c in meta["columns"]]
    fp.total_rows = meta["row_count"]

    if fp.mode == "append":
        if not connector.table_exists(database, fp.table):
            connector.create_table(database, fp.table, list(zip(columns, types)), replace=False)
    else:
        connector.create_table(
            database, fp.table, list(zip(columns, types)), replace=(fp.mode == "replace")
        )

    row_number = 1  # header is row 1 for the user's mental model
    for chunk in read_chunks(path, ext, fp.sheet):
        batch: list[list[Any]] = []
        for record in chunk.itertuples(index=False, name=None):
            row_number += 1
            try:
                batch.append(
                    [coerce(record[i], types[i], columns[i]) for i in range(len(columns))]
                )
            except RowValueError as err:
                fp.rows_failed += 1
                if len(fp.row_errors) < MAX_ROW_ERRORS:
                    fp.row_errors.append(
                        {
                            "row": row_number,
                            "column": err.column,
                            "value": str(err.value)[:80],
                            "error": err.message,
                        }
                    )
            finally:
                fp.rows_processed += 1
        if batch:
            fp.rows_imported += connector.insert_rows(database, fp.table, columns, batch)


def run_job(job: Job, connector: DatabaseConnector, on_finish) -> None:
    """Runs in a background thread. Never raises."""
    for fp in job.files:
        job.current_file = fp.filename if not fp.sheet else f"{fp.filename} · {fp.sheet}"
        fp.status = "running"
        ext = os.path.splitext(fp.filename)[1].lower()
        path = file_path(fp.file_id, ext)
        try:
            validate_identifier(fp.table, "table")
            if not os.path.exists(path):
                raise ConnectorError("The uploaded file is no longer available. Upload it again.")
            _import_one(connector, job.database, fp, path, ext)
            fp.status = "completed"
        except ConnectorError as err:
            fp.status = "failed"
            fp.error = str(err)
        except Exception:
            fp.status = "failed"
            fp.error = "Import failed while reading or writing this file."
        finally:
            delete_temp_file(fp.file_id)

    job.current_file = None
    job.finished_at = time.time()
    failed = sum(1 for f in job.files if f.status == "failed")
    if failed == 0:
        job.status = "completed"
    elif failed == len(job.files):
        job.status = "failed"
    else:
        job.status = "partial"
    try:
        on_finish(job)
    except Exception:
        pass


def job_details_json(job: Job) -> str:
    """Serialize per-file results, trimming row errors so the JSON stays valid."""
    files = [f.to_dict() for f in job.files]
    payload = json.dumps(files)
    limit = 60000
    for keep in (200, 50, 10, 0):
        if len(payload) <= limit:
            return payload
        for item in files:
            item["row_errors"] = item["row_errors"][:keep]
        payload = json.dumps(files)
    return payload if len(payload) <= 65000 else "[]"


def iso(dt: datetime | None) -> str | None:
    return dt.replace(microsecond=0).isoformat() if dt else None
