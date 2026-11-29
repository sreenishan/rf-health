# RF Health on a hospital server (works without internet)

This folder lets the hospital run RF Health on its **own computer inside the
hospital**. Doctors, nurses and the front desk open it in a browser over the
hospital's network (LAN/Wi-Fi). **When the internet goes down, nothing stops**:
the app, the database, the scheduled jobs and the nightly backups are all on
that one machine. When the internet is up, a copy of the backups can
optionally go to the cloud.

Written for the hospital's IT person. Two ways to install:

- **A. With Docker** (recommended; Linux server, or Windows with Docker Desktop): section 2.
- **B. Windows without Docker** (Node.js + PostgreSQL for Windows + Task Scheduler): section 3.

> **One system of record.** Once the hospital server is live, *it* is where the
> data lives. There is **no two-way sync** with the cloud (Vercel + Supabase)
> version. Do not let staff keep entering data in both places: whatever is
> typed into the cloud after the move is not copied to the hospital, and the
> other way round. The cloud only ever receives *backup files*.

---

## Contents

1. [What you need](#1-what-you-need)
2. [Install with Docker](#2-install-with-docker)
3. [Install on Windows without Docker](#3-install-on-windows-without-docker)
4. [Load the data: from the cloud, or a fresh start](#4-load-the-data)
5. [HTTPS on the LAN (trusting the certificate)](#5-https-on-the-lan)
6. [Backups, restore and the off-site copy](#6-backups-restore-and-the-off-site-copy)
7. [Updating to a new version](#7-updating-to-a-new-version)
8. [Network and security checklist](#8-network-and-security-checklist)
9. [Hardware sizing](#9-hardware-sizing)
10. [Optional local-AI PC](#10-optional-local-ai-pc)
11. [Settings reference (environment variables)](#11-settings-reference)
12. [Everyday checks and troubleshooting](#12-everyday-checks-and-troubleshooting)

What could stop the app working offline, and how each was handled, is listed
in [OFFLINE-AUDIT.md](OFFLINE-AUDIT.md).

---

## 1. What you need

- **The server**: one PC or small server that stays on all the time
  (sizes in section 9), with an SSD, a **fixed LAN IP address**, and a
  **second disk** (internal or USB) for backups.
- **A UPS** for the server and the network switch/router (section 8).
- **Internet only for installing and updating** (downloading the code, the
  packages and the Docker images). Day-to-day use needs no internet.
- A **name** for the app on the LAN, such as `rfhealth.lan`, which the router
  or the hospital's DNS server points at the server's fixed IP. (Staff can
  also type the IP address; see section 5.)
- From the RF Health team, if you are moving existing data: a **backup
  folder** of the cloud database and the **Aadhaar key** (section 4).

Folder layout used below: the code is checked out at, for example,
`/opt/rf-health` (Linux) or `C:\RFHealth\app` (Windows), and this guide lives
in `deploy/hospital-server/` inside it.

---

## 2. Install with Docker

Install Docker Engine with the Compose plugin (Linux) or Docker Desktop
(Windows 11/Server). Then, in a terminal:

```bash
cd /opt/rf-health/deploy/hospital-server

# 1. Settings. Fill in POSTGRES_PASSWORD (letters and digits only),
#    AADHAAR_ENCRYPTION_KEY, HMS_HOSTNAME and BACKUP_DIR. Never commit .env.
cp .env.example .env
nano .env            # or: notepad .env

# 2. Build the app image (needs internet, takes a few minutes).
docker compose build

# 3. Start the database alone and create the tables.
docker compose up -d db
docker compose run --rm app npx tsx --conditions=react-server scripts/db.ts migrate

# 4. Load the data (section 4) BEFORE staff start using it.

# 5. Start everything: app, jobs runner, nightly backup, HTTPS proxy.
docker compose up -d
docker compose ps
```

What runs (all restart by themselves after a power cut or reboot):

| Service | What it does |
|---|---|
| `db` | PostgreSQL 16. Data in the Docker volume `rf-health_pgdata`. Not reachable from the network. |
| `app` | RF Health itself (`next start`). Only reachable through `proxy`. |
| `jobs` | Runs `npm run jobs` (the scheduled-jobs program) every `JOBS_INTERVAL_MINUTES`. If this version of the app has no jobs program yet, it just logs "nothing to run". |
| `backup` | Every night at `BACKUP_AT`, a full database backup into `BACKUP_DIR`, with rotation (section 6). |
| `proxy` | Caddy: `https://<HMS_HOSTNAME>` for the LAN with its own certificate (no internet needed). |
| `offsite` | *Optional, off by default.* Copies backups to cloud storage when online (section 6). |

**A server that will never be online:** build on a connected machine, then
`docker save rf-health-app:local postgres:16-bookworm caddy:2.8-alpine -o rf-health-images.tar`,
copy the file across, and on the server `docker load -i rf-health-images.tar`.
Copy the code folder too (compose needs this folder and the scripts in it).

---

## 3. Install on Windows without Docker

For a Windows 10/11 Pro or Windows Server machine. Everything runs as Windows
**scheduled tasks** under the built-in `NETWORK SERVICE` account, so it starts
at boot with nobody logged in.

1. While online, install: **Node.js 24 LTS** (`winget install OpenJS.NodeJS.LTS`),
   **PostgreSQL 16** for Windows (the EDB installer from postgresql.org;
   write down the `postgres` password you choose, keep it sealed), **Git**
   (`winget install Git.Git`), and **Caddy** (one file, `caddy.exe`, from
   caddyserver.com, Windows amd64) saved as `C:\RFHealth\caddy\caddy.exe`.
2. `git clone <repository URL> C:\RFHealth\app`
3. Open **PowerShell as administrator** and run:

   ```powershell
   Set-ExecutionPolicy -Scope Process Bypass
   C:\RFHealth\app\deploy\hospital-server\windows\install.ps1 -HostName rfhealth.lan -BackupDir D:\RFHealthBackups
   ```

   It asks for the `postgres` password and the Aadhaar key (hidden), creates
   the database `rfhealth` and its own login with a generated password, writes
   `C:\RFHealth\app\.env.local` (readable only by administrators and the
   service), runs `npm ci`, `npm run build` and `npm run db:migrate`, opens
   ports 80/443 on the **Private** firewall profile for the local subnet, and
   registers four tasks in Task Scheduler under **RF Health**:

   | Task | When | Script |
   |---|---|---|
   | App | at startup | `windows/start-app.ps1` (`next start` on 127.0.0.1:3000) |
   | HTTPS | at startup | `windows/start-caddy.ps1` (Caddy on 80/443) |
   | Jobs | every 15 minutes | `windows/run-jobs.ps1` (`npm run jobs`, if present) |
   | Backup | daily 02:00 | `windows/backup.ps1` (pg_dump with rotation) |

   `install.ps1` is an **outline**: it has been checked for syntax but not run
   on a real hospital machine. Read it first and watch each step.
4. In `C:\Program Files\PostgreSQL\16\data\postgresql.conf` set
   `listen_addresses = 'localhost'` and restart the "postgresql-x64-16"
   service, so the database is never reachable from the network.
5. Set the server's time zone to **(UTC+05:30) Chennai, Kolkata, Mumbai, New Delhi**.
6. Load the data (section 4). The commands there run from `C:\RFHealth\app`
   in PowerShell; use the "Windows" lines.

Logs are in `C:\RFHealth\logs` (`app.log`, `caddy.log`, `jobs.log`, `backup.log`).

Prefer a real Windows service over Task Scheduler? Wrap the same
`start-app.ps1` / `start-caddy.ps1` with WinSW or NSSM; not needed otherwise.

---

## 4. Load the data

Do this once, right after the tables are created and **before** staff use the
server. Choose **one**:

### 4a. Moving the data from the cloud (recommended for a live hospital)

The cloud copy is backed up with the project's own backup program
(`scripts/backup.ts`): a folder with one file per table, made on the RF Health
team's computer with:

```bash
npm run db:backup:prod      # writes backups/prod-<date-time>/ (manifest.json + one .json per table)
```

Plan a short **cut-over** so no data is lost between the two systems:

1. Agree a time. Tell staff to **stop entering data in the cloud version**
   from that moment.
2. Make the backup above (after the stop). Check the code version: the
   hospital server must run the **same version (git commit) as the cloud** at
   the moment of the backup, so the tables match. Check out that commit and
   build it (section 2/3) before restoring.
3. Copy the backup folder to the server, into `deploy/hospital-server/import/`
   (Docker) or anywhere (Windows), over USB or a secure transfer. It holds
   patient data: delete stray copies afterwards.
4. Restore it into the **freshly migrated, empty** database. The restore
   refuses to run if any table already has data, so it can never overwrite
   anything:

   ```bash
   # Docker (folder name as copied into ./import):
   docker compose run --rm app npx tsx --conditions=react-server scripts/backup.ts restore /import/prod-2026-12-01T10-00-00

   # Windows (PowerShell, in C:\RFHealth\app; reads .env.local):
   npm run db:restore -- D:\transfer\prod-2026-12-01T10-00-00
   ```

5. Set `AADHAAR_ENCRYPTION_KEY` to **the same key the cloud uses** (the RF
   Health team gives it to you in person, never by chat or email). With a
   different key the stored Aadhaar numbers cannot be opened.
6. Start everything, sign in, check a few patients, then tell staff to use
   `https://rfhealth.lan` from now on. Ask the RF Health team to switch the
   cloud version off (or keep it only as the demo). From here on **the hospital
   server is the system of record**.

What comes across: every table, including logins and their password hashes,
so everyone signs in with the password they already have. What does not:
active sessions, recent failed-sign-in counters and used form tokens (they
are short-lived on purpose); everyone simply signs in again.

### 4b. A fresh start (no cloud data)

The project's only first-time setup loads the **demo data** (sample hospital
profile, staff logins, departments, drugs and sample patients):

```bash
# Docker
docker compose run --rm app npx tsx --conditions=react-server scripts/db.ts seed
# Windows (in C:\RFHealth\app)
npm run db:seed
```

Because the server is marked `HMS_ENV=production`, the seeded logins get
**no password** and the app starts in **demo mode** (one-click sign-in on the
login page). So, **before connecting the server to the hospital network** (or
with the network cable out):

1. Open `https://localhost` on the server, click the **Administrator** profile.
2. **Masters, Users & Roles**: set a strong password for `admin` and for every
   login that will be used; deactivate the rest. Each person must change the
   password at their first sign-in.
3. **Masters, Hospital Profile**: the hospital's real details.
4. **Masters, Security**: switch **demo mode off** (it refuses until an
   administrator login has a password). From then on everyone signs in with
   username and password, and each role sees only its own screens.

The sample patients stay in the database. There is no "empty hospital"
setup in the app today; if the hospital wants to start with no sample
patients, that is a decision for the owner (it needs a small new feature).
**No password is ever written in these files**: passwords are set in the app.

### Locked out?

If demo mode is off and nobody can sign in as administrator, turn demo mode
back on from the server, sign in, fix the password, and **turn it off again at
once** (while it is on, anyone on the LAN can sign in with one click):

```bash
docker compose exec db psql -U rfhealth -d rfhealth -c "update hospital_profile set demo_mode = true;"
# Windows: "C:\Program Files\PostgreSQL\16\bin\psql.exe" -h localhost -U rfhealth -d rfhealth -c "update hospital_profile set demo_mode = true;"
```

---

## 5. HTTPS on the LAN

The app only lets people sign in over **HTTPS** (its sign-in cookie is marked
secure). Caddy provides HTTPS with its **own small certificate authority**
on the server; it never needs the internet. Each PC, laptop and tablet must
trust that authority **once**, otherwise browsers show a warning.

1. Get the root certificate from the server:
   - Docker: `docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt ./rfhealth-root.crt`
   - Windows: `C:\RFHealth\caddy\data\caddy\pki\authorities\local\root.crt`
2. Install it on each device as a **trusted root certificate**:
   - Windows PCs: double-click, *Install Certificate*, *Local Machine*,
     *Trusted Root Certification Authorities*. With a domain, push it by Group
     Policy instead.
   - Android: Settings, Security, Encryption & credentials, Install a
     certificate, CA certificate. iPad/iPhone: open the file, install the
     profile, then Settings, General, About, Certificate Trust Settings, turn it on.
3. Open `https://rfhealth.lan` (or the name you chose). No warning = done.

The root certificate is valid for 10 years; Caddy renews the server
certificate itself. Keep the `caddy_data` volume (Docker) or
`C:\RFHealth\caddy\data` (Windows) in your server backups: losing it means
installing a new root on every device.

- Staff type the IP instead of a name? Add the IP to the site line in
  `Caddyfile` (`{$HMS_HOSTNAME:rfhealth.lan}, localhost, 192.168.1.10`).
- The hospital already has an internal CA (Active Directory Certificate
  Services)? Issue a certificate for the name and use it instead of
  `tls internal` (instructions at the top of `Caddyfile`).
- mkcert works too (`mkcert rfhealth.lan 192.168.1.10`, same `tls <crt> <key>`
  change); its root must then be installed on each device the same way.

---

## 6. Backups, restore and the off-site copy

### Nightly backup (automatic)

Every night at `BACKUP_AT` (02:00 by default) a full PostgreSQL backup is
written to `BACKUP_DIR`:

- `rfhealth-YYYY-MM-DD_HHMM.dump`: daily, kept `BACKUP_KEEP_DAYS` days (14);
- `monthly/rfhealth-YYYY-MM.dump`: first backup of each month, kept
  `BACKUP_KEEP_MONTHS` months (12);
- `LAST_SUCCESS`: when the last good backup finished. **Check it every
  morning** (or have a monitor do it). `LAST_FAILURE` appears if one failed.

Each dump is read back before it counts, and old files are deleted **only after
a good backup**, so failed nights never empty the folder.

Run one now (do this before every update):

```bash
docker compose exec backup bash /scripts/backup.sh now
# Windows (PowerShell as administrator):
C:\RFHealth\app\deploy\hospital-server\windows\backup.ps1
```

Put `BACKUP_DIR` on a **second disk**. Once a week, also copy the latest dump
to an **encrypted USB drive** kept outside the server room (fire, theft,
ransomware). The dumps contain patient data: treat them like medical records.

### Restoring a nightly backup (disaster recovery)

This **replaces** the database with the backup's contents. Stop the app first:

```bash
docker compose stop app jobs
docker compose exec backup pg_restore --clean --if-exists --no-owner -d rfhealth /backups/rfhealth-2026-12-01_0200.dump
docker compose start app jobs
```

Windows: stop the **App** and **Jobs** tasks in Task Scheduler (and make sure
port 3000 is free: `Get-NetTCPConnection -LocalPort 3000`), then
`"C:\Program Files\PostgreSQL\16\bin\pg_restore.exe" -h localhost -U rfhealth --clean --if-exists --no-owner -d rfhealth D:\RFHealthBackups\rfhealth-2026-12-01_0200.dump`,
then start the tasks again.

**Practise once a month** on a scratch database, so you know it works:

```bash
docker compose exec backup createdb restore_test
docker compose exec backup pg_restore --no-owner -d restore_test /backups/<latest>.dump
docker compose exec backup psql -d restore_test -c "select count(*) from patient;"
docker compose exec backup dropdb restore_test
```

A second, portable kind of backup (the same JSON format the cloud uses, handy
to hand a copy back to the RF Health team) can be made on demand:

```bash
docker compose run --rm --user root -v "$(pwd)/data/json-backups:/app/backups" app npx tsx --conditions=react-server scripts/backup.ts backup hospital
# Windows: npm run db:backup   (writes C:\RFHealth\app\backups\dev-<time>; "dev" is only the label)
```

### Off-site copy (optional, only when online)

The `offsite` service copies new backup files to cloud storage every
`OFFSITE_INTERVAL_HOURS` with **rclone**. With the internet down it fails
quietly and tries again later; nothing in the hospital depends on it.

1. Choose storage (an S3-compatible bucket, Backblaze B2, Google Drive,
   OneDrive...). **Owner decision**: prefer a provider region **in India**.
2. On the server, create the rclone settings in `deploy/hospital-server/rclone/rclone.conf`:
   `docker run --rm -it -v "$(pwd)/rclone:/config/rclone" rclone/rclone:1.68 config`
   - first a remote for the storage (e.g. `rfhealth-s3`);
   - then a **crypt** remote on top of it (e.g. `rfhealth-crypt`, pointing at
     `rfhealth-s3:bucket/rfhealth`), so the provider only sees encrypted files.
     Keep the crypt passwords sealed with the owner: without them the
     off-site copies cannot be read.
3. In `.env`: `OFFSITE_REMOTE=rfhealth-crypt:`, then
   `docker compose --profile offsite up -d`.
4. Set a lifecycle rule on the bucket (e.g. delete after 90 days). The copy is
   add-only: it never deletes or brings files back.

Windows without Docker: install rclone.exe and add a scheduled task running
`rclone copy D:\RFHealthBackups rfhealth-crypt: --include "rfhealth-*.dump" --include "monthly/rfhealth-*.dump"`.

The credentials live only in `rclone.conf` on the server (git-ignored),
never in this repository.

**Not provided:** two-way sync with the cloud. The cloud receives backup
files only. If the hospital server is lost, a new server is installed and the
latest backup restored (above).

---

## 7. Updating to a new version

Always **back up first**. Plan 15 minutes out of hours.

**Docker:**

```bash
cd /opt/rf-health/deploy/hospital-server
docker compose exec backup bash /scripts/backup.sh now        # 1. backup
git -C ../.. pull                                              # 2. new code (or: git checkout <release>)
docker tag rf-health-app:local rf-health-app:previous          # 3. keep the old image for rollback
docker compose build app                                       # 4. build (needs internet)
docker compose stop app jobs                                   # 5. stop
docker compose run --rm app npx tsx --conditions=react-server scripts/db.ts migrate   # 6. migrate
docker compose up -d                                           # 7. start
```

**Windows:** run `backup.ps1`; stop the **App** and **Jobs** tasks; in
`C:\RFHealth\app`: `git pull`, `npm ci`, `npm run build`, `npm run db:migrate`;
start the tasks again.

Then sign in and open a few screens. **If something is wrong:** database
changes only go forward, so going back means: stop app and jobs, restore the
backup from step 1 (section 6), `docker tag rf-health-app:previous rf-health-app:local`
(Windows: `git checkout` the previous commit and rebuild), start again. Call
the RF Health team before retrying.

Also keep the base system updated monthly: the OS (Windows Update / `apt
upgrade`), Docker, and the base images (`docker compose pull db proxy backup`,
then `docker compose up -d`). Stay on PostgreSQL **16**: a jump to a new major
version needs a dump and restore, plan it with the RF Health team.

---

## 8. Network and security checklist

**Network**
- [ ] Server has a **fixed IP** (DHCP reservation in the router) and the name
      (`rfhealth.lan`) points to it in the router/DNS.
- [ ] Only ports **443** (and 80, which just redirects to 443) are reachable
      from the LAN. Database 5432 and app 3000 are **not** published
      (Docker: no `ports:` on db/app; Windows: app on 127.0.0.1, PostgreSQL
      `listen_addresses = 'localhost'`).
- [ ] **No port forwarding** from the internet to the server. Remote support
      only via a VPN you control, switched on when needed.
- [ ] Guest/patient Wi-Fi is a **separate network** that cannot reach the server.
- [ ] Every device has the Caddy root certificate trusted (section 5); nobody
      clicks through browser certificate warnings.

**Power**
- [ ] **UPS** on the server, the network switch, the router and the Wi-Fi
      access points, giving at least 15–30 minutes. Connect the UPS's USB
      cable and its shutdown software so the server shuts down cleanly
      before the battery runs out.
- [ ] BIOS set to "power on after AC loss", so the server comes back by
      itself; all services restart automatically.

**Accounts and access**
- [ ] Each staff member has **their own login**; no shared logins. Demo mode
      is **off** (Masters, Security).
- [ ] Leavers are deactivated the same day (Masters, Users & Roles).
- [ ] The server's own OS accounts: one administrator for IT, strong password,
      not used for daily work; the server is not used as a desk PC.
- [ ] `.env` / `.env.local`, the `postgres` password, the Aadhaar key and the
      rclone crypt passwords are written down, sealed, and kept by the owner.
      Not in email, chat or the git repository.
- [ ] Disk encryption on the server and the backup disk (BitLocker on
      Windows, LUKS on Linux), with the recovery key sealed with the owner.

**Updates and monitoring**
- [ ] Monthly OS and Docker updates (section 7), backup first.
- [ ] Every morning: `LAST_SUCCESS` in the backup folder is from last night.
- [ ] Monthly: practise a restore (section 6).
- [ ] Antivirus on Windows: exclude the PostgreSQL data folder and the backup
      folder from real-time scanning (scan them on schedule instead).

---

## 9. Hardware sizing

RF Health stores text records (no scans or images), so the database stays
small; the numbers below leave room for growth, the nightly backups and
updates. "Users" means people using it at the same time.

| Hospital | Users at once | CPU | RAM | System disk (SSD) | Backup disk |
|---|---|---|---|---|---|
| Clinic / up to 30 beds | up to 15 | 4 cores (e.g. Core i5 / Ryzen 5) | 8 GB | 256 GB | 1 TB HDD/USB |
| 30–100 beds | up to 50 | 4–6 cores | 16 GB | 512 GB NVMe | 2 TB |
| 100–300 beds | up to 150 | 8 cores (Xeon E / Ryzen 7) | 32 GB | 1 TB NVMe, **RAID 1** (two mirrored disks) | 4 TB |
| 300+ beds | 150+ | 12–16 cores | 64 GB | 2 TB NVMe RAID 1 | 8 TB; discuss a standby server with the RF Health team |

- A business-grade mini-PC or tower server is fine for the first two rows;
  choose one with two disk slots so the backup disk can be internal.
- RAM matters more than CPU: PostgreSQL uses spare memory as a cache.
- UPS: 1 kVA line-interactive for a mini-PC plus switch; 1.5–2 kVA for a tower
  server plus network gear.
- Docker Desktop on Windows adds about 2–4 GB RAM overhead; on the smallest
  machines prefer Linux with Docker, or the Windows-without-Docker install.

---

## 10. Optional local-AI PC

Another part of the project documents optional AI features that can run on a
**separate PC with a graphics card (GPU)** inside the hospital, so patient
data never leaves the building: see `docs/AI.md` for models, setup and what it
is used for. Notes for the server side:

- Keep it a **separate machine**, not the database server: GPU drivers, large
  model downloads and heavy load should never put the hospital records at
  risk. RF Health keeps working if the AI PC is off.
- Give it a fixed IP on the same LAN, and allow connections to it **only from
  the RF Health server** (firewall rule on the AI PC).
- Typical size (confirm against `docs/AI.md`): a desktop with an NVIDIA GPU
  with 16–24 GB of video memory, 32–64 GB RAM, 1 TB NVMe for models, on the UPS.
- Models are downloaded while online during setup; after that it works offline.

---

## 11. Settings reference

**Set in `.env` (Docker) / written by install.ps1 into `.env.local` (Windows):**

| Name | What |
|---|---|
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | The local database and its login (Docker). Password letters and digits only. |
| `AADHAAR_ENCRYPTION_KEY` | 32-byte key (base64) sealing Aadhaar numbers. **Same as the cloud's** when data is moved. |
| `HMS_HOSTNAME` | The LAN name for HTTPS (Caddy). |
| `BACKUP_DIR`, `BACKUP_AT`, `BACKUP_KEEP_DAYS`, `BACKUP_KEEP_MONTHS` | Nightly backup location, time, rotation. |
| `JOBS_INTERVAL_MINUTES`, `JOBS_ARGS` | How often `npm run jobs` runs, extra arguments. |
| `OFFSITE_REMOTE`, `OFFSITE_INTERVAL_HOURS` | Optional off-site copy (rclone remote name). |

**Set for you** (docker-compose.yml / install.ps1): `DATABASE_URL` (local
PostgreSQL, `?sslmode=disable`), `HMS_ENV=production`, `TZ=Asia/Kolkata`,
`NEXT_TELEMETRY_DISABLED=1`, and for Caddy on Windows `HMS_UPSTREAM`.

**Leave unset on the hospital server** (cloud demo, laptops and tests only):
`HMS_ALLOW_RESET`, `HMS_ALLOW_SEED`, `HMS_PUBLIC_DEMO`, `CRON_SECRET`,
`HMS_SEED_PASSWORD`, `HMS_INSECURE_COOKIES`, `HMS_SKIP_MIGRATE`,
`DATABASE_CA_CERT`, `VERCEL`, `VERCEL_ENV`, `HMS_URL`, `HMS_TEST_PASSWORD`,
`HMS_TEST_ALLOW_PASSWORD_WRITES`, `HMS_CHECK_PASSWORD`, `CI`,
`PLAYWRIGHT_BROWSERS_PATH`, `PW_CHROMIUM_PATH`.

---

## 12. Everyday checks and troubleshooting

```bash
docker compose ps                    # everything "running"/"healthy"?
docker compose logs --tail 100 app   # app errors
docker compose logs --tail 50 backup # last night's backup
cat data/backups/LAST_SUCCESS        # (or your BACKUP_DIR)
docker compose restart app           # restart just the app
```

| Symptom | Likely cause |
|---|---|
| Browser warns "not secure"/"certificate" | Root certificate not installed on that device (section 5). |
| Sign-in page reloads, never signs in | Opened over `http://` or via a name/IP not in the Caddyfile: use `https://rfhealth.lan`. |
| "RF Health is not set up yet" | Tables exist but no data loaded: section 4. |
| App log: "The server does not support SSL connections" | `DATABASE_URL` is missing `?sslmode=disable` (local database without TLS). |
| App log: "relation ... does not exist" | Migrations not applied: run the migrate command (section 2/3). |
| Aadhaar cannot be saved/opened | `AADHAAR_ENCRYPTION_KEY` empty or not the cloud's key. |
| `LAST_FAILURE` in the backup folder | Backup disk full or unplugged: `docker compose logs backup`. |
