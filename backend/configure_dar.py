"""Configure a new local DAR installation or change its password without rotating the data key."""
import getpass
import hashlib
import os
from pathlib import Path

from cryptography.fernet import Fernet


def main():
    path = Path(__file__).with_name(".env")
    original = path.read_text(encoding="utf-8") if path.exists() else ""
    lines = original.splitlines()
    existing = any(line.startswith("DAR_DATA_KEY=") for line in lines)
    if not existing and ("DAR_DATA_KEY" in os.environ or any(line.startswith("DAR_VERIFIER=") for line in lines)):
        raise SystemExit("Restore the existing DAR_DATA_KEY in the local .env before changing the password.")
    password = getpass.getpass("New DAR password: ")
    if not 1 <= len(password) <= 256 or getpass.getpass("Confirm DAR password: ") != password:
        raise SystemExit("Invalid or mismatched password. Nothing changed.")
    salt = os.urandom(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**15, r=8, p=3, maxmem=67108864)
    lines = [line for line in lines if not line.startswith("DAR_VERIFIER=")]
    lines.append("DAR_VERIFIER=" + salt.hex() + ":" + digest.hex())
    if not existing:
        lines.append("DAR_DATA_KEY=" + Fernet.generate_key().decode())
    temp = path.with_name(".env.dar.tmp")
    with os.fdopen(os.open(temp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w", encoding="utf-8") as out:
        out.write("\n".join(lines) + "\n")
    os.replace(temp, path)
    print("DAR configured. Back up the data key securely and restart the backend.")


if __name__ == "__main__":
    main()
