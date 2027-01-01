"""Fetch stage: CORI mirror (v1 source) plus the FCC API token design.

V1 source, labeled everywhere it is used: the Center on Rural Innovation
(CORI) republishes FCC Broadband Data Collection releases as parquet in
the public read-only bucket ``cori.data.fcc``, with a credential vending
endpoint for read-only access. This module vends short-lived read-only
credentials, signs S3 GET requests with SigV4 (standard library only),
and lands the Virginia partitions under ``data/raw/`` with a sha256
manifest. Credentials are never printed, logged, or written to disk.

FCC direct API design (not yet wired): the BDC public data API takes a
username plus hash token from a free FCC account, sent as request
headers, with a 10 requests per minute limit and a three-call flow
(list as-of dates, list files for a date, download a file). The token
belongs in the ``FCC_BDC_USERNAME`` and ``FCC_BDC_HASH_VALUE``
environment variables locally and in GitHub Actions secrets in CI,
never in the repo. ``fcc_token_configured`` reports whether both are
present; ``fetch_fcc`` fails loud until a token exists and the endpoint
shapes are verified against the live API with it. Creating the token
is a Justin-side step named in the README refresh section.

Usage:
    python -m etl.fetch --dest data/raw
    python -m etl.fetch --check-fcc-token
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import hmac
import json
import os
import sys
import urllib.parse
import urllib.request
from pathlib import Path

BUCKET = "cori.data.fcc"
REGION = "us-east-1"
CREDENTIALS_URL = "https://data.ruralinnovation.us/credentials"
TIGER_URL = (
    "https://www2.census.gov/geo/tiger/TIGER2020/TABBLOCK20/tl_2020_51_tabblock20.zip"
)
# Chunk counts probed 2026-12-28 for the June 2026 release layout.
# A new vintage must re-probe: keys are data_N.parquet from N=0 until 404.
RAW_CHUNKS = {10: 2, 40: 4, 50: 4, 60: 1, 61: 6, 70: 2, 71: 3, 72: 1}
RELEASE_PARTITION = "2026-06-01"
BLOCK_TAG = "J26"


def fcc_token_configured(env: dict[str, str] | None = None) -> bool:
    env = os.environ if env is None else env
    return bool(env.get("FCC_BDC_USERNAME")) and bool(env.get("FCC_BDC_HASH_VALUE"))


def fetch_fcc() -> None:
    if not fcc_token_configured():
        raise RuntimeError(
            "FCC BDC API token not configured: set FCC_BDC_USERNAME and "
            "FCC_BDC_HASH_VALUE (Actions secrets in CI). Until then the "
            "CORI mirror is the labeled v1 fetch source."
        )
    raise RuntimeError(
        "FCC token is configured but the direct API client is not wired "
        "yet: verify the list-dates, list-files, and download endpoint "
        "shapes against the live API before enabling this path."
    )


def _sign(key: bytes, message: str) -> bytes:
    return hmac.new(key, message.encode(), hashlib.sha256).digest()


def presigned_get_url(
    key: str,
    access_key: str,
    secret_key: str,
    session_token: str,
    now: dt.datetime | None = None,
    expires: int = 3600,
) -> str:
    """SigV4 presigned GET URL for one object (path-style addressing)."""
    now = now or dt.datetime.now(dt.UTC)
    stamp = now.strftime("%Y%m%dT%H%M%SZ")
    date = now.strftime("%Y%m%d")
    scope = f"{date}/{REGION}/s3/aws4_request"
    host = f"s3.{REGION}.amazonaws.com"
    path = f"/{BUCKET}/{urllib.parse.quote(key, safe='/=')}"
    params = {
        "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
        "X-Amz-Credential": f"{access_key}/{scope}",
        "X-Amz-Date": stamp,
        "X-Amz-Expires": str(expires),
        "X-Amz-Security-Token": session_token,
        "X-Amz-SignedHeaders": "host",
    }
    query = urllib.parse.urlencode(sorted(params.items()), quote_via=urllib.parse.quote)
    canonical = "\n".join(
        ["GET", path, query, f"host:{host}\n", "host", "UNSIGNED-PAYLOAD"]
    )
    to_sign = "\n".join(
        [
            "AWS4-HMAC-SHA256",
            stamp,
            scope,
            hashlib.sha256(canonical.encode()).hexdigest(),
        ]
    )
    signing_key = _sign(
        _sign(_sign(_sign(f"AWS4{secret_key}".encode(), date), REGION), "s3"),
        "aws4_request",
    )
    signature = hmac.new(signing_key, to_sign.encode(), hashlib.sha256).hexdigest()
    return f"https://{host}{path}?{query}&X-Amz-Signature={signature}"


def vend_credentials() -> dict[str, str]:
    url = f"{CREDENTIALS_URL}?bucket={BUCKET}&caller=virginia-broadband-map"
    with urllib.request.urlopen(url, timeout=60) as response:
        creds = json.load(response)
    return {
        "access_key": creds["access_key_id"],
        "secret_key": creds["secret_access_key"],
        "session_token": creds["session_token"],
    }


def cori_keys() -> list[str]:
    keys = [f"nbm_block-{BLOCK_TAG}/state_abbr=VA/data_0.parquet"]
    for tech, chunks in sorted(RAW_CHUNKS.items()):
        for index in range(chunks):
            keys.append(
                f"nbm_raw/release={RELEASE_PARTITION}/state_usps=VA/"
                f"technology={tech}/data_{index}.parquet"
            )
    return keys


def download(url: str, dest: Path) -> dict[str, object]:
    dest.parent.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256()
    size = 0
    with urllib.request.urlopen(url, timeout=600) as response, dest.open("wb") as out:
        while chunk := response.read(1024 * 1024):
            out.write(chunk)
            digest.update(chunk)
            size += len(chunk)
    return {"path": str(dest), "bytes": size, "sha256": digest.hexdigest()}


def latest_cori_tag() -> str:
    """Read the CORI mirror _LATEST release tag (signed GET)."""
    creds = vend_credentials()
    url = presigned_get_url("_LATEST", **creds)
    with urllib.request.urlopen(url, timeout=60) as response:
        return response.read().decode().strip()


def fetch_cori(dest: Path) -> dict[str, object]:
    creds = vend_credentials()
    entries = []
    for key in cori_keys():
        target = dest / key
        if target.exists():
            print(f"skip existing {key}", flush=True)
            data = target.read_bytes()
            entries.append(
                {
                    "key": key,
                    "bytes": len(data),
                    "sha256": hashlib.sha256(data).hexdigest(),
                }
            )
            continue
        print(f"downloading {key}", flush=True)
        entry = download(presigned_get_url(key, **creds), target)
        entries.append({"key": key, "bytes": entry["bytes"], "sha256": entry["sha256"]})
        print(f"  {entry['bytes']:,} bytes", flush=True)
    manifest = {
        "source": "FCC Broadband Data Collection via the CORI mirror",
        "bucket": BUCKET,
        "release_partition": RELEASE_PARTITION,
        "block_tag": BLOCK_TAG,
        "files": entries,
    }
    (dest / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    return manifest


def fetch_tiger(dest: Path) -> dict[str, object]:
    target = dest / "tl_2020_51_tabblock20.zip"
    if target.exists():
        print(f"skip existing {target}", flush=True)
        data = target.read_bytes()
        return {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
    print(f"downloading {TIGER_URL}", flush=True)
    return download(TIGER_URL, target)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dest", type=Path, default=Path("data/raw"))
    parser.add_argument("--check-fcc-token", action="store_true")
    parser.add_argument("--check-vintage", action="store_true")
    parser.add_argument("--tiger-only", action="store_true")
    args = parser.parse_args(argv)
    if args.check_fcc_token:
        print("configured" if fcc_token_configured() else "not configured")
        return 0
    if args.check_vintage:
        print(latest_cori_tag())
        return 0
    args.dest.mkdir(parents=True, exist_ok=True)
    if not args.tiger_only:
        fetch_cori(args.dest)
    fetch_tiger(args.dest)
    print("fetch done", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
