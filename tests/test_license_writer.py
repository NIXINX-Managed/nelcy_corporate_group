"""Offline contract and concurrency tests for the client-owned license writer."""
import contextlib
import copy
import datetime as dt
import importlib.util
import io
import json
import os
from pathlib import Path
import unittest
from unittest.mock import Mock, patch
import urllib.error


SPEC = importlib.util.spec_from_file_location(
    "license_writer", Path(__file__).resolve().parents[1] / "deploy/license-writer/server.py"
)
writer = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(writer)

NOW = dt.datetime(2026, 12, 4, 4, 0, tzinfo=dt.timezone.utc)
EXPIRY = NOW + dt.timedelta(seconds=25)
V1 = "001796356800:000000001"
V2 = "001796356800:000000002"
V3 = "001796356800:000000003"
DATABASE = "projects/nelcy-corporate-group/databases/(default)"
NAME = DATABASE + "/documents/organizations/nelcy-group/nixinxControl/access"
DOCUMENT_URL = "https://firestore.googleapis.com/v1/" + NAME
COMMIT_URL = "https://firestore.googleapis.com/v1/" + DATABASE + "/documents:commit"
HEADERS = {"Authorization": "Bearer synthetic-workload-token"}
ENVIRONMENT = {
    "CORPORATE_HOSTNAME": "nelcy.corporate.nixinx.app",
    "CORPORATE_TENANT_ID": "nelcy",
    "CORPORATE_FIREBASE_PROJECT_ID": "nelcy-corporate-group",
    "CORPORATE_ORG_ID": "nelcy-group",
    "CONTROL_SERVICE_TOKEN": "synthetic-control-" + "x" * 32,
    "WRITER_SERVICE_TOKEN": "synthetic-writer-" + "y" * 32,
}


def http_error(status, rpc_status):
    body = io.BytesIO(json.dumps({"error": {"status": rpc_status}}).encode())
    return urllib.error.HTTPError(DOCUMENT_URL, status, rpc_status, {}, body)


def document(allowed=True, decision_version=V1, expiry=EXPIRY):
    fields = {
        "active": {"booleanValue": allowed},
        "appId": {"stringValue": "corporate"},
        "environment": {"stringValue": "production"},
        "expiresAt": {"timestampValue": expiry.isoformat()},
    }
    if decision_version is not None:
        fields["decisionVersion"] = {"stringValue": decision_version}
    return {"name": NAME, "fields": fields, "updateTime": NOW.isoformat()}


def control_decision(**overrides):
    value = {
        "hostname": ENVIRONMENT["CORPORATE_HOSTNAME"],
        "tenantId": ENVIRONMENT["CORPORATE_TENANT_ID"],
        "appId": "corporate",
        "environment": "production",
        "firebaseProjectId": ENVIRONMENT["CORPORATE_FIREBASE_PROJECT_ID"],
        "orgId": ENVIRONMENT["CORPORATE_ORG_ID"],
        "allowed": True,
        "expiresAt": EXPIRY.isoformat(),
        "decisionVersion": V2,
    }
    return {**value, **overrides}


class ApplyDecisionTests(unittest.TestCase):
    def setUp(self):
        self.clock = patch.object(writer, "utcnow", return_value=NOW)
        self.clock.start()
        self.addCleanup(self.clock.stop)

    def apply(self, version=V2, allowed=True, expiry=EXPIRY):
        return writer.apply_decision(DATABASE, "nelcy-group", HEADERS, version, allowed, expiry)

    def test_missing_document_creates_with_exists_false_and_version(self):
        with patch.object(writer, "request", side_effect=[http_error(404, "NOT_FOUND"), {}]) as request:
            result = self.apply()
        self.assertEqual(result, {"allowed": True, "decisionVersion": V2})
        self.assertEqual(request.call_args_list[0].args, (DOCUMENT_URL, HEADERS))
        url, headers, body = request.call_args_list[1].args
        self.assertEqual((url, headers), (COMMIT_URL, HEADERS))
        write = body["writes"][0]
        self.assertEqual(write["currentDocument"], {"exists": False})
        self.assertEqual(write["update"]["name"], NAME)
        self.assertEqual(write["update"]["fields"]["decisionVersion"], {"stringValue": V2})
        self.assertEqual(write["updateTransforms"], [{"fieldPath": "updatedAt", "setToServerValue": "REQUEST_TIME"}])

    def test_legacy_document_is_upgraded_with_exact_update_time(self):
        current = document(decision_version=None)
        with patch.object(writer, "request", side_effect=[current, {}]) as request:
            self.apply()
        write = request.call_args_list[-1].args[2]["writes"][0]
        self.assertEqual(write["currentDocument"], {"updateTime": current["updateTime"]})
        self.assertNotIn("delete", write)

    def test_late_allow_cannot_replace_newer_denial(self):
        with patch.object(writer, "request", return_value=document(False, V3)) as request:
            result = self.apply()
        self.assertEqual(result, {"allowed": False, "decisionVersion": V3})
        self.assertEqual(request.call_count, 1)

    def test_late_denial_does_not_undo_a_newer_authorized_resume(self):
        with patch.object(writer, "request", return_value=document(True, V3)) as request:
            result = self.apply(allowed=False)
        self.assertEqual(result, {"allowed": True, "decisionVersion": V3})
        self.assertEqual(request.call_count, 1)

    def test_denial_wins_equal_version(self):
        with patch.object(writer, "request", side_effect=[document(True, V2), {}]) as request:
            result = self.apply(allowed=False)
        self.assertFalse(result["allowed"])
        fields = request.call_args_list[-1].args[2]["writes"][0]["update"]["fields"]
        self.assertEqual(fields["active"], {"booleanValue": False})
        self.assertEqual(fields["expiresAt"], {"timestampValue": NOW.isoformat()})

    def test_equal_allow_cannot_undo_denial(self):
        with patch.object(writer, "request", return_value=document(False, V2)) as request:
            self.assertFalse(self.apply()["allowed"])
        self.assertEqual(request.call_count, 1)

    def test_replayed_allow_never_extends_existing_expiry(self):
        with patch.object(writer, "request", return_value=document(True, V2, NOW)) as request:
            self.assertFalse(self.apply()["allowed"])
        self.assertEqual(request.call_count, 1)

    def test_expiry_is_rechecked_after_a_slow_read(self):
        with patch.object(writer, "request", return_value=document(True, V3)) as request:
            with patch.object(writer, "utcnow", return_value=EXPIRY):
                self.assertFalse(self.apply()["allowed"])
        self.assertEqual(request.call_count, 1)

    def test_conflicting_renew_rereads_newer_denial_and_stops(self):
        # Another instance commits the denial between this reader and its commit.
        with patch.object(writer, "request", side_effect=[
            document(True, V1), http_error(400, "FAILED_PRECONDITION"), document(False, V3)
        ]) as request:
            result = self.apply()
        self.assertEqual(result, {"allowed": False, "decisionVersion": V3})
        self.assertEqual(request.call_count, 3)

    def test_conflict_then_retry_uses_new_update_time(self):
        newer_document = document(True, V1)
        newer_document["updateTime"] = (NOW + dt.timedelta(microseconds=1)).isoformat()
        with patch.object(writer, "request", side_effect=[
            document(True, V1), http_error(409, "ABORTED"), newer_document, {}
        ]) as request:
            self.assertTrue(self.apply()["allowed"])
        retry_write = request.call_args_list[-1].args[2]["writes"][0]
        self.assertEqual(retry_write["currentDocument"], {"updateTime": newer_document["updateTime"]})

    def test_contention_is_bounded(self):
        responses = []
        for _ in range(writer.MAX_COMMIT_ATTEMPTS):
            responses.extend([document(True, V1), http_error(409, "ABORTED")])
        with patch.object(writer, "request", side_effect=responses) as request:
            with self.assertRaises(urllib.error.HTTPError):
                self.apply()
        self.assertEqual(request.call_count, writer.MAX_COMMIT_ATTEMPTS * 2)

    def test_permission_error_does_not_trigger_unconditional_write(self):
        with patch.object(writer, "request", side_effect=http_error(403, "PERMISSION_DENIED")) as request:
            with self.assertRaises(urllib.error.HTTPError):
                self.apply()
        self.assertEqual(request.call_count, 1)

    def test_invalid_commit_is_not_retried_as_contention(self):
        with patch.object(writer, "request", side_effect=[document(), http_error(400, "INVALID_ARGUMENT")]) as request:
            with self.assertRaises(urllib.error.HTTPError):
                self.apply()
        self.assertEqual(request.call_count, 2)

    def test_bad_current_version_or_target_fails_closed(self):
        for change in ("invalid_version", "wrong_target", "missing_update_time"):
            with self.subTest(change=change):
                current = document()
                if change == "invalid_version":
                    current["fields"]["decisionVersion"] = {"stringValue": "2"}
                elif change == "wrong_target":
                    current["name"] = NAME.replace("nelcy-group", "other-org")
                else:
                    del current["updateTime"]
                with patch.object(writer, "request", return_value=current) as request:
                    with self.assertRaises(ValueError):
                        self.apply()
                self.assertEqual(request.call_count, 1)


class RenewTests(unittest.TestCase):
    def setUp(self):
        self.env = patch.dict(os.environ, ENVIRONMENT, clear=True)
        self.env.start()
        self.addCleanup(self.env.stop)
        self.clock = patch.object(writer, "utcnow", return_value=NOW)
        self.clock.start()
        self.addCleanup(self.clock.stop)

    def run_renew(self, decision, metadata_project="nelcy-corporate-group"):
        with patch.object(writer, "request", side_effect=[decision, {"access_token": "workload-token"}]) as request:
            with patch.object(writer.opener, "open", return_value=contextlib.closing(io.BytesIO(metadata_project.encode()))):
                with patch.object(writer, "apply_decision", return_value={"allowed": False, "decisionVersion": V2}) as apply:
                    result = writer.renew()
                    return result, request.call_args_list, apply.call_args

    def test_scope_comes_from_environment_and_control_result(self):
        result, requests, applied = self.run_renew(control_decision())
        self.assertEqual(result, {"allowed": False, "decisionVersion": V2})
        self.assertEqual(requests[0].args[0], writer.CONTROL)
        self.assertEqual(requests[0].args[2], {
            "hostname": ENVIRONMENT["CORPORATE_HOSTNAME"], "tenantId": "nelcy",
            "appId": "corporate", "environment": "production",
        })
        self.assertEqual(applied.args[0:2], (DATABASE, "nelcy-group"))
        self.assertEqual(applied.args[3:], (V2, True, EXPIRY))

    def test_expired_or_excessive_lease_is_written_as_denial(self):
        for expiry in (NOW, NOW - dt.timedelta(seconds=1), NOW + dt.timedelta(seconds=31)):
            with self.subTest(expiry=expiry):
                _, _, applied = self.run_renew(control_decision(expiresAt=expiry.isoformat()))
                self.assertFalse(applied.args[4])

    def test_rejects_scope_project_org_and_environment_mismatches(self):
        for key, value in (
            ("hostname", "other.corporate.nixinx.app"), ("tenantId", "other"),
            ("appId", "supply"), ("environment", "preview"),
            ("firebaseProjectId", "other-project"), ("orgId", "other-org"),
        ):
            with self.subTest(key=key):
                with self.assertRaises(ValueError):
                    self.run_renew(control_decision(**{key: value}))

    def test_rejects_wrong_runtime_project(self):
        with self.assertRaisesRegex(ValueError, "customer's project"):
            self.run_renew(control_decision(), metadata_project="wrong-project")

    def test_requires_canonical_version_before_accessing_metadata(self):
        for invalid in (None, 3, "1:2", "001796356800:000000001\n", "001796356800:1000000000"):
            with self.subTest(invalid=invalid):
                with patch.object(writer, "request", return_value=control_decision(decisionVersion=invalid)):
                    with patch.object(writer.opener, "open") as metadata:
                        with self.assertRaises(ValueError):
                            writer.renew()
                        metadata.assert_not_called()

    def test_rejects_timezone_free_expiry(self):
        with self.assertRaises(ValueError):
            self.run_renew(control_decision(expiresAt="2026-12-04T04:00:25"))


class HandlerTests(unittest.TestCase):
    def setUp(self):
        self.env = patch.dict(os.environ, ENVIRONMENT, clear=True)
        self.env.start()
        self.addCleanup(self.env.stop)

    def invoke(self, path, token, result=None, error=None):
        handler = object.__new__(writer.Handler)
        handler.path = path
        handler.headers = {"Authorization": "Bearer " + token}
        # Any payload supplied by callers is deliberately not read as authority.
        handler.rfile = io.BytesIO(b'{"allowed":true,"orgId":"other-org"}')
        handler.reply = Mock()
        with patch.object(writer, "renew", return_value=result, side_effect=error) as renew:
            with contextlib.redirect_stdout(io.StringIO()) as output:
                handler.do_POST()
        return handler.reply, renew, output.getvalue()

    def test_each_endpoint_accepts_only_its_existing_credential(self):
        for path, key, other in (
            ("/renew", "WRITER_SERVICE_TOKEN", "CONTROL_SERVICE_TOKEN"),
            ("/reconcile", "CONTROL_SERVICE_TOKEN", "WRITER_SERVICE_TOKEN"),
        ):
            with self.subTest(path=path):
                expected = {"allowed": False, "decisionVersion": V2}
                reply, renewed, _ = self.invoke(path, ENVIRONMENT[key], result=expected)
                reply.assert_called_once_with(200, expected)
                renewed.assert_called_once_with()
                reply, renewed, _ = self.invoke(path, ENVIRONMENT[other])
                reply.assert_called_once_with(401, {"allowed": False})
                renewed.assert_not_called()

    def test_unknown_path_or_short_secret_never_consults_control(self):
        reply, renewed, _ = self.invoke("/reconcile?target=other", ENVIRONMENT["CONTROL_SERVICE_TOKEN"])
        reply.assert_called_once_with(404, {"allowed": False})
        renewed.assert_not_called()
        with patch.dict(os.environ, {"CONTROL_SERVICE_TOKEN": "short"}):
            reply, renewed, _ = self.invoke("/reconcile", "short")
        reply.assert_called_once_with(401, {"allowed": False})
        renewed.assert_not_called()

    def test_errors_are_denied_without_leaking_details(self):
        reply, _, logs = self.invoke(
            "/reconcile", ENVIRONMENT["CONTROL_SERVICE_TOKEN"], error=ValueError("private-credential-value")
        )
        reply.assert_called_once_with(503, {"allowed": False})
        self.assertNotIn("private-credential-value", logs)
        self.assertEqual(json.loads(logs)["event"], "lease_write_failed")


if __name__ == "__main__":
    unittest.main()
