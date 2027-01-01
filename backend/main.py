"""File2DB API — FastAPI application.

Run with:  uvicorn main:app --reload
"""

from __future__ import annotations

import json
import os
import threading
from datetime import datetime

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, HTTPException, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

import import_service as svc
from auth import (
    create_access_token,
    decrypt_secret,
    encrypt_secret,
    get_current_user,
    hash_password,
    verify_password,
)
from database import SessionLocal, get_db, init_db
from models import Connection, ImportJob, User
from sqlite_db import ConnectorError, get_connector, validate_identifier

load_dotenv()

app = FastAPI(title="File2DB API", version="1.0.0")

origins = [o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",")]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup() -> None:
    init_db()


# --------------------------------------------------------------------------- #
# Schemas
# --------------------------------------------------------------------------- #

class RegisterIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class LoginIn(BaseModel):
    email: EmailStr
    password: str


class UserOut(BaseModel):
    id: int
    name: str
    email: EmailStr


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class MySQLCreds(BaseModel):
    """Either send raw credentials, or a saved connection_id."""

    connection_id: int | None = None
    host: str | None = None
    port: int = 3306
    username: str | None = None
    password: str | None = None


class DatabaseCreateIn(MySQLCreds):
    name: str


class ConnectionIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    host: str = Field(min_length=1, max_length=190)
    port: int = 3306
    username: str = Field(min_length=1, max_length=190)
    password: str = ""


class ConnectionOut(BaseModel):
    id: int
    name: str
    engine: str
    host: str
    port: int
    username: str
    created_at: datetime

    model_config = {"from_attributes": True}


class ImportItem(BaseModel):
    file_id: str
    filename: str
    sheet: str | None = None
    table: str
    mode: str = "create"  # create | replace | append


class ImportIn(MySQLCreds):
    database: str
    items: list[ImportItem]


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #

def connector_from(creds: MySQLCreds, user: User, db: Session):
    if creds.connection_id is not None:
        conn = db.get(Connection, creds.connection_id)
        if conn is None or conn.user_id != user.id:
            raise HTTPException(status_code=404, detail="Connection not found")
    return get_connector("sqlite")


def job_row_to_dict(row: ImportJob) -> dict:
    try:
        files = json.loads(row.details_json or "[]")
    except json.JSONDecodeError:
        files = []
    return {
        "id": row.id,
        "database_name": row.database_name,
        "status": row.status,
        "current_file": None,
        "files_total": row.files_total,
        "files_done": row.files_succeeded + row.files_failed,
        "files_succeeded": row.files_succeeded,
        "files_failed": row.files_failed,
        "rows_processed": row.rows_imported + row.rows_failed,
        "rows_imported": row.rows_imported,
        "rows_failed": row.rows_failed,
        "duration_seconds": row.duration_seconds,
        "created_at": svc.iso(row.created_at),
        "files": files,
    }


# --------------------------------------------------------------------------- #
# Auth
# --------------------------------------------------------------------------- #

@app.post("/api/auth/register", response_model=TokenOut, status_code=status.HTTP_201_CREATED)
def register(payload: RegisterIn, db: Session = Depends(get_db)):
    existing = db.scalar(select(User).where(User.email == payload.email.lower()))
    if existing:
        raise HTTPException(status_code=409, detail="An account with this email already exists")
    user = User(
        name=payload.name.strip(),
        email=payload.email.lower(),
        password_hash=hash_password(payload.password),
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return TokenOut(
        access_token=create_access_token(user.id),
        user=UserOut(id=user.id, name=user.name, email=user.email),
    )


@app.post("/api/auth/login", response_model=TokenOut)
def login(payload: LoginIn, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == payload.email.lower()))
    if user is None or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    return TokenOut(
        access_token=create_access_token(user.id),
        user=UserOut(id=user.id, name=user.name, email=user.email),
    )


@app.get("/api/auth/me", response_model=UserOut)
def me(user: User = Depends(get_current_user)):
    return UserOut(id=user.id, name=user.name, email=user.email)


# --------------------------------------------------------------------------- #
# MySQL
# --------------------------------------------------------------------------- #

@app.post("/api/sqlite/test")
@app.post("/api/mysql/test", include_in_schema=False)
def mysql_test(
    creds: MySQLCreds, user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    connector = connector_from(creds, user, db)
    try:
        connector.test()
    except ConnectorError as err:
        raise HTTPException(status_code=400, detail=str(err))
    return {"ok": True, "message": "Connection successful"}


@app.post("/api/sqlite/databases")
@app.post("/api/mysql/databases", include_in_schema=False)
def mysql_databases(
    creds: MySQLCreds, user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    connector = connector_from(creds, user, db)
    try:
        return {"databases": connector.list_databases()}
    except ConnectorError as err:
        raise HTTPException(status_code=400, detail=str(err))


@app.post("/api/sqlite/database/create")
@app.post("/api/mysql/database/create", include_in_schema=False)
def mysql_create_database(
    payload: DatabaseCreateIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    connector = connector_from(payload, user, db)
    try:
        name = validate_identifier(payload.name, "database")
        connector.create_database(name)
    except ConnectorError as err:
        raise HTTPException(status_code=400, detail=str(err))
    return {"ok": True, "database": name}


@app.post("/api/sqlite/tables")
@app.post("/api/mysql/tables", include_in_schema=False)
def mysql_tables(
    creds: MySQLCreds,
    database: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    connector = connector_from(creds, user, db)
    try:
        return {"tables": connector.list_tables(database)}
    except ConnectorError as err:
        raise HTTPException(status_code=400, detail=str(err))


# --------------------------------------------------------------------------- #
# Connections
# --------------------------------------------------------------------------- #

@app.post("/api/connections", response_model=ConnectionOut, status_code=201)
def create_connection(
    payload: ConnectionIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    conn = Connection(
        user_id=user.id,
        name=payload.name.strip(),
        engine="sqlite",
        host=payload.host.strip(),
        port=payload.port,
        username=payload.username,
        password_enc=encrypt_secret(payload.password or ""),
    )
    db.add(conn)
    db.commit()
    db.refresh(conn)
    return conn


@app.get("/api/connections", response_model=list[ConnectionOut])
def list_connections(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(Connection).where(Connection.user_id == user.id).order_by(Connection.id.desc())
    ).all()
    return list(rows)


@app.delete("/api/connections/{connection_id}", status_code=204)
def delete_connection(
    connection_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    conn = db.get(Connection, connection_id)
    if conn is None or conn.user_id != user.id:
        raise HTTPException(status_code=404, detail="Connection not found")
    db.delete(conn)
    db.commit()
    return None


# --------------------------------------------------------------------------- #
# Imports
# --------------------------------------------------------------------------- #

@app.post("/api/import/analyze")
def analyze(files: list[UploadFile] = File(...), user: User = Depends(get_current_user)):
    results = []
    for upload in files:
        raw = upload.file.read()
        try:
            file_id, ext = svc.save_upload(upload.filename or "", raw)
        except ValueError as err:
            results.append({"filename": upload.filename, "error": str(err)})
            continue

        path = svc.file_path(file_id, ext)
        try:
            if ext in svc.EXCEL_EXT:
                sheets = []
                for sheet in svc.excel_sheet_names(path):
                    info = svc.analyze_target(path, ext, sheet)
                    sheets.append(
                        {
                            "name": sheet,
                            "table": svc.suggest_table_name(upload.filename or "", sheet),
                            **info,
                        }
                    )
            else:
                info = svc.analyze_target(path, ext, None)
                sheets = [
                    {
                        "name": None,
                        "table": svc.suggest_table_name(upload.filename or ""),
                        **info,
                    }
                ]
        except Exception:
            svc.delete_temp_file(file_id)
            results.append(
                {
                    "filename": upload.filename,
                    "error": (
                        "This file could not be read. Check that it is a valid CSV or Excel file."
                    ),
                }
            )
            continue

        meta = {"filename": upload.filename, "size": len(raw), "ext": ext, "sheets": sheets}
        svc.store_meta(file_id, meta)
        results.append({"file_id": file_id, **meta})
    return {"files": results}


@app.post("/api/import")
def start_import(
    payload: ImportIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    if not payload.items:
        raise HTTPException(status_code=400, detail="Select at least one file to import")
    connector = connector_from(payload, user, db)
    try:
        database = validate_identifier(payload.database, "database")
        connector.test()
    except ConnectorError as err:
        raise HTTPException(status_code=400, detail=str(err))

    for item in payload.items:
        try:
            validate_identifier(item.table, "table")
        except ConnectorError as err:
            raise HTTPException(status_code=400, detail=str(err))
        if item.mode not in {"create", "replace", "append"}:
            raise HTTPException(status_code=400, detail="Invalid import mode")

    row = ImportJob(
        user_id=user.id,
        database_name=database,
        status="running",
        files_total=len(payload.items),
    )
    db.add(row)
    db.commit()
    db.refresh(row)

    job = svc.Job(
        id=row.id,
        user_id=user.id,
        database=database,
        files=[
            svc.FileProgress(
                file_id=i.file_id,
                filename=i.filename,
                sheet=i.sheet,
                table=i.table,
                mode=i.mode,
            )
            for i in payload.items
        ],
    )
    svc.register_job(job)

    def persist(finished: svc.Job) -> None:
        session = SessionLocal()
        try:
            db_row = session.get(ImportJob, finished.id)
            if db_row is None:
                return
            summary = finished.to_dict()
            db_row.status = summary["status"]
            db_row.files_succeeded = summary["files_succeeded"]
            db_row.files_failed = summary["files_failed"]
            db_row.rows_imported = summary["rows_imported"]
            db_row.rows_failed = summary["rows_failed"]
            db_row.duration_seconds = summary["duration_seconds"]
            db_row.details_json = svc.job_details_json(finished)
            session.commit()
        finally:
            session.close()

    threading.Thread(target=svc.run_job, args=(job, connector, persist), daemon=True).start()
    return {"job_id": job.id}


@app.get("/api/imports")
def list_imports(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(ImportJob)
        .where(ImportJob.user_id == user.id)
        .order_by(ImportJob.id.desc())
        .limit(100)
    ).all()
    out = []
    for row in rows:
        live = svc.get_job(row.id)
        data = live.to_dict() if live and live.status == "running" else job_row_to_dict(row)
        data["created_at"] = svc.iso(row.created_at)
        data["files"] = []  # keep the list response light
        out.append(data)
    return {"imports": out}


@app.get("/api/imports/{job_id}")
def get_import(job_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    row = db.get(ImportJob, job_id)
    if row is None or row.user_id != user.id:
        raise HTTPException(status_code=404, detail="Import not found")
    live = svc.get_job(job_id)
    data = live.to_dict() if live else job_row_to_dict(row)
    data["created_at"] = svc.iso(row.created_at)
    return data


@app.get("/api/health")
def health():
    return {"ok": True}
