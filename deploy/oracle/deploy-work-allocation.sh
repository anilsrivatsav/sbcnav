#!/bin/bash
# Run as root from the reviewed repository root on the existing Oracle host.
set -euo pipefail
umask 077
root=$(pwd)
test -f backend/allocations.py
unit=/etc/systemd/system/sbcnav-backend.service
test -f "$unit"
stamp=$(date -u +%Y%m%d%H%M%S)
work=/opt/sbcnav/backups/work-allocation-$stamp
mkdir -p "$work/backend/alembic/versions"
old_image=$(docker inspect sbcnav-backend --format '{{.Config.Image}}')
old_id=$(docker inspect sbcnav-backend --format '{{.Image}}')
base=sbcnav-backend:before-allocation-$stamp
image=sbcnav-backend:work-allocation-$stamp
docker tag "$old_id" "$base"
cp -p "$unit" "$work/backend.service.before"
docker exec sbcnav-postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$work/database-before.dump"
test -s "$work/database-before.dump"
# Overlay the register onto the running release, preserving live API fixes.
docker cp sbcnav-backend:/app/app.py "$work/backend/app.py"
docker cp sbcnav-backend:/app/models.py "$work/backend/models.py"
cp backend/allocations.py backend/test_allocations.py "$work/backend/"
cp backend/alembic/versions/0038_work_allocations.py backend/alembic/versions/0039_allocation_source.py "$work/backend/alembic/versions/"
python3 - "$root" "$work" <<'PY'
import pathlib, sys
root, work = map(pathlib.Path, sys.argv[1:])
app = work / 'backend/app.py'
text = app.read_text()
if 'from allocations import router as allocation_router' not in text:
    anchor = 'from database import SessionLocal, engine, is_sqlite_fallback'
    assert text.count(anchor) == 1
    text = text.replace(anchor, anchor + '\nfrom allocations import router as allocation_router')
if 'app.include_router(allocation_router)' not in text:
    anchor = 'app.include_router(inspection_router)'
    assert text.count(anchor) == 1
    text = text.replace(anchor, anchor + '\napp.include_router(allocation_router)')
app.write_text(text)
models = work / 'backend/models.py'
text = models.read_text()
if 'class WorkAllocation(Base):' not in text:
    source = (root / 'backend/models.py').read_text()
    text += '\n\nfrom sqlalchemy import Index, Integer, JSON, String\n\nclass WorkAllocation(Base):' + source.split('class WorkAllocation(Base):', 1)[1]
    models.write_text(text)
PY
cat > "$work/Dockerfile" <<DOCKER
FROM $base
COPY backend/app.py backend/models.py backend/allocations.py backend/test_allocations.py /app/
COPY backend/alembic/versions/ /app/alembic/versions/
DOCKER
printf '%s\n' database-before.dump backend.service.before > "$work/.dockerignore"
docker build --network=none -t "$image" "$work"
docker run --rm --memory=512m --entrypoint python -e DATABASE_URL=sqlite:///:memory: "$image" -m unittest test_allocations -q
# Apply additive migrations before restarting the existing service.
docker run --rm --network sbcnav --env-file /opt/sbcnav/backend.env --volume /opt/sbcnav/secrets:/run/secrets:ro --entrypoint alembic "$image" upgrade head
changed=0
rollback() {
    result=$?
    if [ "$result" -ne 0 ] && [ "$changed" -eq 1 ]; then
        cp -p "$work/backend.service.before" "$unit"
        systemctl daemon-reload
        systemctl restart sbcnav-backend
        echo 'Previous API restored; additive register tables retained.' >&2
    fi
}
trap rollback EXIT
python3 - "$unit" "$old_image" "$image" <<'PY'
import pathlib, sys
p = pathlib.Path(sys.argv[1])
text = p.read_text()
assert text.count(sys.argv[2]) == 1, 'Unexpected service image reference.'
p.write_text(text.replace(sys.argv[2], sys.argv[3]))
PY
changed=1
systemctl daemon-reload
systemctl restart sbcnav-backend
for attempt in $(seq 1 30); do
    if curl --fail --silent --max-time 3 http://127.0.0.1:8000/api/work-allocation > "$work/register-health.json"; then
        python3 - "$work/register-health.json" <<'PY'
import json, sys
assert isinstance(json.load(open(sys.argv[1])), list)
print('Work allocation register verified without credentials.')
PY
        systemctl is-active sbcnav-backend
        exit 0
    fi
    sleep 2
done
echo 'Register health check failed; restoring previous API.' >&2
exit 1
