"""Apply scoped Corporate license decisions with the client's Cloud Run identity."""
import datetime as dt
import hmac
import json
import os
import re
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

CONTROL = "https://controlde.nixinx.org/api/internal/entitlement-decision"
METADATA = "http://metadata.google.internal/computeMetadata/v1"
VERSION = re.compile(r"[0-9]{12}:[0-9]{9}\Z")
MAX_COMMIT_ATTEMPTS = 3


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


opener = urllib.request.build_opener(NoRedirect())


def request(url, headers, payload=None):
    data = None if payload is None else json.dumps(payload).encode()
    req = urllib.request.Request(url, data=data, headers=headers)
    with opener.open(req, timeout=5) as response:
        return json.load(response)


def utcnow():
    return dt.datetime.now(dt.timezone.utc)


def timestamp(value):
    if not isinstance(value, str) or len(value) > 64:
        raise ValueError("Invalid expiry")
    parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("Expiry must include a time zone")
    return parsed


def version(value):
    if not isinstance(value, str) or not VERSION.fullmatch(value):
        raise ValueError("Invalid decision version")
    return value


def current_decision(fields, decision_version, now):
    """Return the stored result, never revive an expired or malformed lease."""
    try:
        expiry = timestamp(fields.get("expiresAt", {}).get("timestampValue"))
    except (TypeError, ValueError):
        expiry = now
    allowed = (
        fields.get("active", {}).get("booleanValue") is True
        and fields.get("appId", {}).get("stringValue") == "corporate"
        and fields.get("environment", {}).get("stringValue") == "production"
        and now < expiry <= now + dt.timedelta(seconds=30)
    )
    return {"allowed": allowed, "decisionVersion": decision_version}


def contention(error):
    """Retry only compare-and-set conflicts, not authentication or other failures."""
    if error.code in (409, 412):
        return True
    if error.code not in (400, 404):
        return False
    try:
        status = json.loads(error.read(16_384)).get("error", {}).get("status")
    except (ValueError, AttributeError):
        return False
    return status in ("ABORTED", "FAILED_PRECONDITION", "ALREADY_EXISTS", "NOT_FOUND")


def apply_decision(database, org, headers, decision_version, allowed, expiry):
    """Apply one decision atomically; a late renewal cannot undo a newer denial.

    A strongly consistent read supplies the exact updateTime precondition. Every
    contention retry rereads it and compares Control's Firestore read-time version.
    Equal versions are idempotent, except that denial wins an equal-version tie.
    """
    name = f"{database}/documents/organizations/{org}/nixinxControl/access"
    document_url = "https://firestore.googleapis.com/v1/" + name
    commit_url = f"https://firestore.googleapis.com/v1/{database}/documents:commit"
    for attempt in range(MAX_COMMIT_ATTEMPTS):
        try:
            document = request(document_url, headers)
        except urllib.error.HTTPError as error:
            if error.code != 404:
                raise
            document = None
        now = utcnow()
        effective_allowed = allowed and now < expiry

        if document is None:
            precondition = {"exists": False}
        else:
            if document.get("name") != name or not isinstance(document.get("fields"), dict):
                raise ValueError("Invalid access document")
            update_time = document.get("updateTime")
            timestamp(update_time)
            precondition = {"updateTime": update_time}
            fields = document["fields"]
            if "decisionVersion" in fields:
                previous_version = version(fields["decisionVersion"].get("stringValue"))
                previous_allowed = fields.get("active", {}).get("booleanValue") is True
                if decision_version < previous_version or (
                    decision_version == previous_version
                    and not (previous_allowed and not effective_allowed)
                ):
                    return current_decision(fields, previous_version, now)

        write = {
            "update": {
                "name": name,
                "fields": {
                    "active": {"booleanValue": effective_allowed},
                    "appId": {"stringValue": "corporate"},
                    "environment": {"stringValue": "production"},
                    "expiresAt": {"timestampValue": (expiry if effective_allowed else now).isoformat()},
                    "decisionVersion": {"stringValue": decision_version},
                },
            },
            "currentDocument": precondition,
            "updateTransforms": [{"fieldPath": "updatedAt", "setToServerValue": "REQUEST_TIME"}],
        }
        try:
            request(commit_url, headers, {"writes": [write]})
            return {
                "allowed": effective_allowed and utcnow() < expiry,
                "decisionVersion": decision_version,
            }
        except urllib.error.HTTPError as error:
            if attempt + 1 == MAX_COMMIT_ATTEMPTS or not contention(error):
                raise
    raise RuntimeError("Lease contention limit reached")


def renew():
    scope = {
        "hostname": os.environ["CORPORATE_HOSTNAME"],
        "tenantId": os.environ["CORPORATE_TENANT_ID"],
        "appId": "corporate",
        "environment": "production",
    }
    decision = request(CONTROL, {
        "Authorization": "Bearer " + os.environ["CONTROL_SERVICE_TOKEN"],
        "Content-Type": "application/json",
    }, scope)
    if not isinstance(decision, dict):
        raise ValueError("Invalid Control decision")
    if any(decision.get(key) != value for key, value in scope.items()):
        raise ValueError("Decision scope mismatch")
    decision_version = version(decision.get("decisionVersion"))
    project, org = decision["firebaseProjectId"], decision["orgId"]
    if project != os.environ["CORPORATE_FIREBASE_PROJECT_ID"] or org != os.environ["CORPORATE_ORG_ID"]:
        raise ValueError("Firestore binding mismatch")
    if not re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]", project) or not re.fullmatch(r"[a-zA-Z0-9_-]{2,80}", org):
        raise ValueError("Invalid Firestore target")
    metadata = {"Metadata-Flavor": "Google"}
    with opener.open(urllib.request.Request(METADATA + "/project/project-id", headers=metadata), timeout=3) as response:
        if response.read().decode().strip() != project:
            raise ValueError("Writer must run inside the customer's project")
    now = utcnow()
    expiry = timestamp(decision.get("expiresAt"))
    allowed = decision.get("allowed") is True and now < expiry <= now + dt.timedelta(seconds=30)
    token = request(METADATA + "/instance/service-accounts/default/token", metadata)["access_token"]
    database = f"projects/{project}/databases/(default)"
    return apply_decision(database, org, {
        "Authorization": "Bearer " + token,
        "Content-Type": "application/json",
    }, decision_version, allowed, expiry)


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        # Reconciliation is called by Control after committing a license change.
        # It accepts no caller-supplied decision or target: renew reads both from
        # the existing trusted Control endpoint and this writer's fixed binding.
        token_name = {"/renew": "WRITER_SERVICE_TOKEN", "/reconcile": "CONTROL_SERVICE_TOKEN"}.get(self.path)
        if token_name is None:
            return self.reply(404, {"allowed": False})
        expected = os.environ.get(token_name, "")
        incoming = self.headers.get("Authorization", "")
        if len(expected) < 32 or not hmac.compare_digest(incoming.encode(), ("Bearer " + expected).encode()):
            return self.reply(401, {"allowed": False})
        try:
            self.reply(200, renew())
        except Exception as exc:
            print(json.dumps({"event": "lease_write_failed", "type": type(exc).__name__, "httpStatus": getattr(exc, "code", None)}), flush=True)
            self.reply(503, {"allowed": False})

    def reply(self, status, result):
        payload = json.dumps(result).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "8080"))), Handler).serve_forever()
