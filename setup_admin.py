#!/usr/bin/env python3
"""Securely create the first local Samadhan Setu administrator."""

import getpass
import sys

from server import connect_db, hash_password, initialize_database, utc_now


def main():
    initialize_database()
    admin_id = input("Choose an administrator ID: ").strip()
    if not admin_id or len(admin_id) > 100:
        print("Administrator ID must be between 1 and 100 characters.", file=sys.stderr)
        return 1
    password = getpass.getpass("Choose a password (at least 14 characters): ")
    confirmation = getpass.getpass("Enter the password again: ")
    if len(password) < 14:
        print("Password must be at least 14 characters.", file=sys.stderr)
        return 1
    if password != confirmation:
        print("Passwords did not match.", file=sys.stderr)
        return 1

    salt, password_hash = hash_password(password)
    with connect_db() as db:
        db.execute("BEGIN IMMEDIATE")
        if db.execute("SELECT 1 FROM administrators LIMIT 1").fetchone():
            print("An administrator is already configured. No changes were made.", file=sys.stderr)
            return 1
        db.execute("INSERT INTO administrators (admin_id, password_salt, password_hash, updated_at) VALUES (?, ?, ?, ?)",
                   (admin_id, salt, password_hash, utc_now()))
    print("Administrator created. Sign in at http://127.0.0.1:8000/admin.html")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
