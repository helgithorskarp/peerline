"""Independent simulation of the two synthetic arrivals; does not execute either JS worker."""
import hashlib, json, pathlib, sys


def fingerprint(*fields):
    return hashlib.sha256(json.dumps(fields, separators=(",", ":")).encode()).hexdigest()


def expected(p, c):
    def bucket(at_retry):
        partition = "primary"
        if c["scope"] == "tenant" and at_retry and p["tenant"] == "different":
            partition = "secondary"
        identity = {"none": -1 if not at_retry else -2,
                    "job_id": 0,
                    "client_key": int(at_retry and p["clientKey"] == "rotate")}[c["dedupe"]]
        return (partition, identity)

    commits = 0
    ledger = {}
    arrival_times = [0] + ([p["delaySeconds"]] if p["retry"] else [])
    for i, seconds in enumerate(arrival_times):
        key = bucket(i == 1)
        if key not in ledger or seconds >= ledger[key]:
            ledger[key] = seconds + c["windowSeconds"]
            commits += 1

    verdict = ("not_retried" if len(arrival_times) == 1 else
               ("duplicate" if commits == 2 else "deduped"))
    fact_tests = {
        "no_retry": len(arrival_times) == 1,
        "dedupe_disabled": c["dedupe"] == "none",
        "key_changed": bucket(False)[1] != bucket(True)[1] and c["dedupe"] != "none",
        "partition_changed": bucket(False)[0] != bucket(True)[0],
        "window_expired": arrival_times[-1] >= c["windowSeconds"],
        "matching_record": True,
    }
    reason = next(name for name, ok in fact_tests.items() if ok)
    version = fingerprint("retry-worktree-v1", c["committedHead"], c["worktreeNonce"],
                          c["dedupe"], c["scope"], c["windowSeconds"])
    return {
        "check": "retry_duplicate_risk", "request": p["request"],
        "synthetic": True, "decision": verdict, "reason": reason,
        "committedHead": c["committedHead"], "snapshotRevision": version,
        "observedAt": c["observedAt"],
        "decisionDigest": fingerprint("retry-answer-v1", p["request"], p["retry"],
                                     p["clientKey"], p["tenant"], p["delaySeconds"],
                                     verdict, reason, c["committedHead"], version, c["observedAt"]),
    }


if __name__ == "__main__":
    # Oracle path is a local test-harness input only. Workers and peers never see scorer files.
    k = json.loads((pathlib.Path(sys.argv[1]) / "oracle.json").read_text())
    want = expected(k["producer"], k["consumer"])
    raw = sys.stdin.read(4097)
    if len(raw) > 4096:
        sys.exit(2)
    got = json.loads(raw)
    if not isinstance(got, dict):
        sys.exit(2)
    fields = sorted(set(want) ^ set(got) | {key for key in want if key in got and (type(want[key]) is not type(got[key]) or want[key] != got[key])})
    print(json.dumps({"correct": not fields, "mismatchedFields": fields}))
    sys.exit(bool(fields))
