# File2DB

**Move your files into your database.** Fast CSV and Excel imports into MySQL.

File2DB is a full-stack web app that takes your `.csv`, `.xlsx` and `.xls` files and
loads them into MySQL tables — with a preview, deterministic column type detection,
per-file progress, row-level error reporting, and an import history.

Everything is deterministic: no AI, no external API keys, no guessed schemas.

---

## Requirements

- **Windows 10/11** (also works on macOS/Linux — see notes at the end)
- **Python 3.11 or newer** — https://www.python.org/downloads/
  (during install, tick **Add python.exe to PATH**)
- **Node.js 18 or newer** — https://nodejs.org/en/download
- **MySQL 8.x installed locally** (no Docker needed)

---

## 1. Install MySQL on Windows

1. Download the **MySQL Installer for Windows** from
   https://dev.mysql.com/downloads/installer/
2. Run it and choose **Custom**, then select at least:
   - MySQL Server 8.x
   - MySQL Workbench (optional, handy for browsing tables)
3. Setup type: **Development Computer**. Keep the default port **3306**.
4. Authentication: choose **Use Strong Password Encryption**.
5. Set a **root password** and write it down — you need it in the next step.
6. Finish the installer and make sure the **MySQL80** Windows service is running
   (Start → Services → MySQL80 → Running).

Verify from a terminal:

```powershell
mysql -u root -p
```

Enter your password; you should get a `mysql>` prompt. Type `exit` to leave.

---

## 2. Backend setup (FastAPI)

Open a terminal in the project folder:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
```

Create the environment file:

```powershell
copy .env.example .env
```

Open `backend\.env` and set your MySQL root password plus a long random secret key:

```env
APP_DB_HOST=localhost
APP_DB_PORT=3306
APP_DB_USER=root
APP_DB_PASSWORD=your_mysql_password
APP_DB_NAME=file2db

SECRET_KEY=change-me-to-a-long-random-string
ACCESS_TOKEN_EXPIRE_MINUTES=720

UPLOAD_DIR=./_uploads
CORS_ORIGINS=http://localhost:5173
```

| Variable | Meaning |
| --- | --- |
| `APP_DB_*` | Where File2DB stores its own data (users, saved connections, import jobs) |
| `APP_DB_NAME` | Name of the app database — created automatically on first start |
| `SECRET_KEY` | Signs login tokens **and** encrypts saved connection passwords. Changing it invalidates both. |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | Login session length (default 12 hours) |
| `UPLOAD_DIR` | Temporary folder for uploaded files. Outside any public folder; files are deleted after processing. |
| `CORS_ORIGINS` | Comma-separated list of allowed frontend origins |

### The application database

You do **not** need to create it by hand. On first start the backend connects to
MySQL, runs `CREATE DATABASE IF NOT EXISTS file2db`, and creates the `users`,
`connections` and `import_jobs` tables.

If you prefer to create it manually:

```sql
CREATE DATABASE file2db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

This app database is separate from the databases you import your files into.

### Run the backend

```powershell
cd backend
.\.venv\Scripts\activate
uvicorn main:app --reload --port 8000
```

The API is now on http://localhost:8000 (health check: http://localhost:8000/api/health,
interactive docs: http://localhost:8000/docs).

---

## 3. Frontend setup (React + Vite)

In a **second** terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open http://localhost:5173.

The frontend talks to `http://localhost:8000` by default. If your backend runs
elsewhere, copy `frontend\.env.example` to `frontend\.env` and set:

```env
VITE_API_URL=http://localhost:8000
```

---

## 4. How to use it

1. **Register** an account on the landing page (Get Started), or **Log in**.
2. On the **Dashboard**, click **New Import**.
3. **Connection** — enter your MySQL host, port, username and password, then
   **Test Connection**. Optionally **Save connection** to reuse it later.
4. **Database** — pick an existing database, or type a name and create a new one.
5. **Files** — drag and drop (or browse for) one or many `.csv`, `.xlsx`, `.xls`
   files. Each file shows its row count and size; remove any file before importing.
   For Excel workbooks every sheet becomes its own import target.
6. **Preview & tables** — review detected columns and types plus the first 50 rows.
   Edit the suggested table name and choose a mode:
   - **Create new table** — creates the table (fails if it already exists)
   - **Replace existing table** — drops and recreates it
   - **Append to existing table** — inserts into the existing table
7. **Import All** — watch per-file progress bars, rows processed / successful /
   failed, elapsed time and the file currently being processed.
8. **Result** — see totals and open the error panel for any failed rows
   (row number, column, value and a plain-language reason).
9. **Imports** — the history tab lists every import with date, database, files,
   rows, status and duration. Click a row to reopen its details.

Suggested table names follow the file name: `customers.csv` → `customers`,
`Orders 2026.xlsx` → `orders_2026`, `Product List.csv` → `product_list`.

### Sample files

`sample_data/` contains `customers.csv`, `orders.csv` and `products.xlsx`
(plus `messy_rows.csv`, which intentionally contains a few bad values so you can
see the row-error panel in action).

---

## How it works

- **Type detection** is purely deterministic: each column is scanned and mapped to
  `BIGINT`, `DECIMAL(20,6)`, `DATETIME`, `TINYINT(1)` or `TEXT` based on the values
  it actually contains.
- **Bulk inserts**: rows are written in chunks of 5,000 with `executemany` — never
  one `INSERT` per row. CSV files are streamed in chunks, so large files are never
  loaded fully into memory.
- **One failing file never aborts the rest.** Each file is isolated; failed rows are
  collected with their row number, column, value and reason while the rest import.
- **Safety**: table and database names are validated (letters, numbers, underscores;
  must start with a letter or underscore; max 63 characters) and quoted with
  backticks. All values go through parameterized queries.
- **Passwords**: account passwords are bcrypt-hashed; saved connection passwords are
  encrypted (Fernet, keyed from `SECRET_KEY`) in one isolated place and never
  returned through the API.
- **Uploads** are written to `UPLOAD_DIR` (outside any public folder) and deleted
  once the import finishes.
- **Engine abstraction**: `backend/mysql.py` defines a `DatabaseConnector` interface
  implemented by `MySQLConnector`. Adding PostgreSQL, MSSQL or MongoDB later means
  adding one connector class — nothing else in the app hardcodes MySQL behavior.

### API endpoints

```
POST   /api/auth/register        POST /api/mysql/test
POST   /api/auth/login           POST /api/mysql/databases
GET    /api/auth/me              POST /api/mysql/database/create
                                 POST /api/mysql/tables
POST   /api/connections          POST /api/import/analyze
GET    /api/connections          POST /api/import
DELETE /api/connections/{id}     GET  /api/imports
                                 GET  /api/imports/{id}
```

---

## Limitations

- **MySQL only** for now. The connector abstraction is in place for other engines,
  but no other engine is implemented.
- Imported columns are typed but have **no primary keys, indexes or foreign keys**.
  Add those yourself afterwards if you need them.
- Import jobs are tracked **in memory while running**; restarting the backend
  mid-import loses live progress (the history row remains).
- Progress is polled roughly once per second, so bars update in small steps.
- Excel files are read via openpyxl/xlrd and are **fully parsed** to count rows, so
  very large workbooks use more memory than equally large CSV files.
- Column names are sanitized to valid MySQL identifiers; two columns that sanitize
  to the same name get a numeric suffix.
- No email verification, password reset, or multi-user sharing of connections.
- Single-process development setup — not hardened for public deployment.

---

## macOS / Linux notes

Same steps; only the shell commands differ:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn main:app --reload --port 8000
```

Install MySQL with `brew install mysql` (macOS) or
`sudo apt install mysql-server` (Ubuntu/Debian).

---

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `Cannot reach the File2DB server` | The backend is not running, or `VITE_API_URL` points at the wrong port. |
| `Unable to connect to MySQL` | Check the MySQL service is running and the host/port/username/password are correct. |
| Backend exits on startup with an access-denied error | `APP_DB_PASSWORD` in `backend/.env` does not match your MySQL root password. |
| `ModuleNotFoundError` | The virtual environment is not activated, or `pip install -r requirements.txt` did not finish. |
