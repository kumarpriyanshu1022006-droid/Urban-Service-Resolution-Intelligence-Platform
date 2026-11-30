# Urban Service Resolution Intelligence Platform

**AI-powered civic complaint management, resolution-time prediction,
operational analytics, and service transparency.**

> From reactive complaint handling to predictive urban intelligence.

**Author:** Priyanshu Kumar\
**Program:** B.Tech, Computer Science & Engineering --- Artificial
Intelligence & Machine Learning\
**Institution:** GLA University, Greater Noida

[![Python](https://img.shields.io/badge/Python-FastAPI-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![React](https://img.shields.io/badge/Frontend-React-61DAFB?logo=react&logoColor=222)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Build-Vite-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![ML](https://img.shields.io/badge/ML-LightGBM-2E8B57)](https://lightgbm.readthedocs.io/)

------------------------------------------------------------------------

## 1. Project Overview

The **Urban Service Resolution Intelligence Platform** is a full-stack
prototype for managing civic complaints and supporting more informed
service operations. It combines a React interface, a FastAPI backend, a
local SQLite operational database, historical complaint analytics, and a
machine-learning resolution-time prediction service.

The platform is designed around a complaint lifecycle: a citizen submits
a request, operational staff or a department handles it, progress and
evidence are recorded, and an administrator verifies the reported
resolution.

The repository also contains the historical-data and ML components used
to analyze urban service requests. Historical analytics and live
operational complaints are separate data flows.

**Important scope note:** The current implementation is strongly based
on the NYC 311 dataset and New York City geography, categories,
boroughs, and agency mappings. Adapting it to another city requires
changing the relevant geographic validation, service categories,
department mappings, historical data, and model configuration.

## 2. Main Capabilities

### Citizen experience

-   Register and sign in.
-   Submit civic complaints with category, description, and location
    details.
-   Attach before-resolution photo evidence.
-   Track complaint status and progress history.
-   Receive notifications and provide feedback.
-   View eligible civic reward points, badges, and leaderboard
    information.

### Staff and department operations

-   Role-scoped workspaces and complaint queues.
-   View assigned requests and update progress.
-   Add work notes and resolution details.
-   Submit after-resolution evidence.
-   Capture device GPS metadata where supported.
-   Support resolution verification and rework workflows.

### Administration and governance

-   Admin and platform-owner account provisioning.
-   Role-based access control and granular admin permissions.
-   Department and department-account management.
-   Staff and user access management.
-   Complaint oversight, assignment, review, and verification.
-   Security/audit views and operational analytics.
-   Reward and leaderboard administration.

### Intelligence services

-   ML-based estimated resolution duration.
-   Rule-based priority recommendation for selected urgent patterns.
-   Similar/duplicate complaint candidate detection.
-   Address normalization, geocoding support, and GPS validation.
-   Historical complaint search, filters, summaries, and distributions.
-   Evidence and status audit history.

Predicted resolution time and suggested priority are decision-support
signals. They are not guaranteed deadlines or substitutes for human
review.

## 3. Technology Stack

  -----------------------------------------------------------------------
  Layer                               Technologies
  ----------------------------------- -----------------------------------
  Frontend                            React, JavaScript, Vite, Axios

  UI and charts                       CSS, Tailwind CSS tooling, Lucide
                                      React, Recharts

  Backend                             Python, FastAPI, Uvicorn, Pydantic

  Operational storage                 SQLite (`sqlite3`)

  Historical analytics                DuckDB querying a local CSV file

  Machine learning                    LightGBM, scikit-learn, joblib,
                                      pandas, NumPy

  Image validation                    Pillow

  Authentication                      Signed bearer tokens, password
                                      hashing, role-based authorization

  Geolocation                         Browser GPS, NYC Planning Labs
                                      Geosearch, Nominatim fallback

  Version control                     Git and GitHub
  -----------------------------------------------------------------------

The operational database is SQLite in the current repository
implementation; it is not MongoDB. It is created locally at
`data/operational.db` when the backend initializes.

## 4. Repository Structure

``` text
Urban-Service-Resolution-Intelligence-Platform/
├── api/
│   ├── main.py                  # FastAPI application and ML prediction endpoint
│   ├── auth.py                  # Authentication and role/permission checks
│   ├── operational_db.py        # SQLite schema, migrations, and DB helpers
│   ├── operational_router.py    # Complaint lifecycle and operational APIs
│   ├── historical_router.py     # Historical complaint and analytics APIs
│   ├── data_engine.py           # Read-only historical CSV query engine
│   ├── location_service.py      # Address and GPS utilities
│   ├── duplicate_service.py     # Duplicate complaint candidates
│   ├── email_service.py         # Optional SMTP email delivery
│   ├── rewards_router.py        # Rewards APIs
│   ├── rewards_service.py       # Reward and achievement logic
│   ├── bootstrap_admin.py       # Initial admin provisioning
│   ├── bootstrap_owner.py       # Initial platform-owner provisioning
│   └── recover_admin.py         # Local admin recovery utility
├── frontend/
│   ├── src/
│   │   ├── components/          # Reusable UI components
│   │   ├── context/             # Authentication/application context
│   │   ├── i18n/                # English and Hindi translations
│   │   ├── pages/               # Citizen, staff, admin, owner, department pages
│   │   ├── services/            # API client and service calls
│   │   ├── styles/              # Design tokens and styles
│   │   └── utils/               # Permissions, speech, watermark helpers
│   ├── package.json
│   └── package-lock.json
├── models/                      # Tracked ML artifacts/configuration
├── scripts/                     # Project verification scripts
├── scratch/                     # Development and feature test scripts
├── data/                        # Local database and private runtime data (not committed)
├── requirements-api.txt
├── run.bat                      # Windows launcher
├── start.ps1                    # PowerShell launcher
└── README.md
```

## 5. Requirements

-   Windows, macOS, or Linux
-   Python 3.10 or newer (use a version compatible with the installed ML
    wheels)
-   Node.js and npm (use a Node version supported by the Vite version in
    `frontend/package.json`)
-   Git
-   Local access to the required ML model artifacts and historical CSV
    if you want prediction and historical-data features

## 6. Clone and Install

### 6.1 Clone the repository

``` bash
git clone https://github.com/kumarpriyanshu1022006-droid/Urban-Service-Resolution-Intelligence-Platform.git
cd Urban-Service-Resolution-Intelligence-Platform
```

### 6.2 Create the Python environment

**Windows PowerShell:**

``` powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements-api.txt
pip install duckdb pillow
```

**macOS/Linux:**

``` bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
pip install -r requirements-api.txt
pip install duckdb pillow
```

`duckdb` and `pillow` are required by the current historical-data and
image-validation code paths but are not listed in the repository's
`requirements-api.txt` at the time this README was prepared.

### 6.3 Install frontend dependencies

``` bash
cd frontend
npm ci
```

Return to the repository root before starting the backend:

``` bash
cd ..
```

## 7. Configuration and Local Data

### 7.1 Environment variables

Use the root `.env.example` as a reference for backend environment
variables. **Do not commit your real `.env` file or credentials.**

The backend currently reads configuration from the process environment.
A plain `.env` file is not automatically loaded by the current Python
startup code. In PowerShell, set the required variables in the same
terminal before launching the backend, for example:

``` powershell
$env:CIVIC_SECRET_KEY = "replace-with-a-long-random-secret"
$env:PLATFORM_OWNER_EMAIL = "owner@example.com"
```

Optional SMTP variables enable actual email delivery for OTP and account
emails. Without SMTP configuration, email delivery features cannot send
real messages.

The frontend has its own Vite environment file. Copy
`frontend/.env.example` to `frontend/.env` and set `VITE_API_BASE_URL`
if the API is not running at the default local address. Variables
prefixed with `VITE_` are exposed to browser code; never put secrets in
them.

### 7.2 Operational database

The backend creates the SQLite operational database at:

``` text
data/operational.db
```

The database stores local application records such as accounts,
complaints, department information, status history, audit events,
notifications, and reward data. It is intentionally not included in Git.
A fresh clone starts with a new local database.

### 7.3 Historical CSV dataset

Historical analytics require the source 311 CSV dataset. The large
source dataset is not included in this repository.

**Current code limitation:** `api/data_engine.py` currently contains a
machine-specific CSV path (`C:\Users\kumar\Urban\export.csv`). On
another computer, update `CSV_PATH` and `CSV_SQL_PATH` in that file to
the actual local CSV path before using historical analytics.

### 7.4 ML model artifacts

The prediction API currently expects these files under the model
directory configured in `api/main.py`:

``` text
urban_resolution_final_pipeline.pkl
urban_resolution_final_config.json
```

**Current code limitation:** `api/main.py` currently points to
`C:\Users\kumar\Urban\models`. This is a machine-specific path. Update
`MODEL_DIR` and make sure the expected compatible pipeline and
configuration files are available before starting the API.

The repository's tracked model artifacts must be checked against the
exact filenames and schema expected by the API. Do not simply rename
model files unless you have verified that the model and configuration
formats are compatible. Pickle/joblib model files should only be loaded
from trusted sources.

## 8. Create the First Platform Owner or Admin

After installing dependencies and configuring the local environment, run
one of the provisioning commands from the repository root.

**Create a platform owner (`super_admin`):**

``` powershell
python -m api.bootstrap_owner --email owner@example.com
```

**Or create an initial admin:**

``` powershell
python -m api.bootstrap_admin --email admin@example.com
```

The command prints a one-time temporary password. Store it securely and
change it immediately after the first login. The provisioning scripts
are designed to avoid creating duplicate owner/admin accounts.

Do not publish temporary credentials, passwords, or database files.

## 9. Run the Application

The project provides `run.bat` and `start.ps1` for Windows development.
They start the API and Vite development server in separate terminal
windows.

``` powershell
.\start.ps1
```

Or start each service manually.

**Terminal 1 --- Backend (repository root):**

``` powershell
.\.venv\Scripts\Activate.ps1
python -m uvicorn api.main:app --reload --host 127.0.0.1 --port 8000
```

**Terminal 2 --- Frontend:**

``` powershell
cd frontend
npm run dev
```

Local development addresses:

  Service                URL
  ---------------------- ------------------------------
  Frontend               http://localhost:5173
  API root               http://127.0.0.1:8000
  API health             http://127.0.0.1:8000/health
  Interactive API docs   http://127.0.0.1:8000/docs

The backend will not start successfully until the model path and
expected model files described above are configured. Historical
analytics will remain unavailable until the CSV path and dataset are
configured.

## 10. API Areas

The FastAPI application exposes interactive endpoint documentation at
`/docs`. Main API areas include:

-   Authentication and account management
-   Complaint submission, tracking, assignment, and status transitions
-   Staff and department workspaces
-   Complaint evidence upload and secure evidence retrieval
-   Duplicate-candidate review
-   GPS/location verification and address utilities
-   Historical complaint search and analytics
-   Resolution-time prediction
-   Rewards, points, and achievements
-   Admin, owner, and access-governance operations

For exact request schemas, parameters, and response formats, use the
live OpenAPI documentation generated by the running backend.

## 11. Verification and Build

From the repository root:

``` powershell
python -m compileall -q api scripts scratch
```

For the frontend production build:

``` powershell
cd frontend
npm run build
```

Project-specific checks are kept under `scratch/` and `scripts/`. Review
each script before running it because some checks may expect a local
database or configured data.

## 12. Security and Data Handling

-   Never commit `.env`, passwords, SMTP credentials, tokens, or private
    keys.
-   Keep `data/*.db`, database backups, and `data/evidence/` private and
    out of version control.
-   Use a unique, high-entropy `CIVIC_SECRET_KEY`; do not rely on the
    development fallback secret.
-   Configure SMTP credentials only in the backend environment.
-   Do not expose private evidence storage as a public static directory.
-   Use HTTPS, restrictive CORS origins, secure deployment secrets,
    backups, and production-grade monitoring before any public
    deployment.
-   The current development CORS configuration is permissive and must be
    restricted before production use.
-   Only load model artifacts from trusted sources.

## 13. Known Limitations Before a Fresh Clone Can Run End-to-End

This repository contains the application source, but a fresh clone is
**not yet a zero-configuration deployment**. The following local setup
items must be addressed:

1.  Update the machine-specific model path in `api/main.py` and provide
    the exact model/config filenames expected by that module.
2.  Update the machine-specific historical CSV path in
    `api/data_engine.py` and provide the source dataset locally.
3.  Install `duckdb` and `pillow` in addition to the packages currently
    listed in `requirements-api.txt`.
4.  Configure a strong `CIVIC_SECRET_KEY`; configure SMTP if real
    email/OTP delivery is required.
5.  Review the NYC-specific geography, borough validation, categories,
    and agency mappings before adapting the project to another city.
6.  Restrict CORS and complete a security review before internet-facing
    deployment.

These are documented setup requirements, not a claim that every external
dataset, credential, or private runtime file is bundled with the source
code.

## 14. Responsible Use

-   Resolution-time predictions are estimates and may be wrong.
-   Rule-based priority suggestions should be reviewed by authorized
    staff.
-   GPS comparisons are supporting evidence, not automatic proof of
    misconduct or completion.
-   Historical patterns and model feature importance do not establish
    causation.
-   Protect citizen identity, location, complaint descriptions, and
    uploaded evidence.

## 15. Future Improvements

-   Replace machine-specific paths with portable environment-based
    configuration.
-   Align model artifact names and loading logic with the artifacts
    committed to the repository.
-   Add a reproducible dependency lock for the Python backend.
-   Add automated integration tests and CI checks.
-   Add deployment configuration, monitoring, and database
    backup/restore procedures.
-   Improve multi-city configuration for geography, departments, and
    service categories.
-   Validate ML performance on updated datasets and monitor model drift.

## 16. Author

**Priyanshu Kumar**\
B.Tech --- Computer Science & Engineering (AI & ML)\
GLA University, Greater Noida

**Repository:**\
https://github.com/kumarpriyanshu1022006-droid/Urban-Service-Resolution-Intelligence-Platform

------------------------------------------------------------------------

*Built as an academic full-stack AI/ML project exploring how predictive
analytics and transparent workflows can support urban service
management.*
