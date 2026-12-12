"""Single operation against stock Coopagents 1.0.0 wheel, no network, no model."""
import hashlib
import json
import os
from pathlib import Path
import sys
import time

PIN = "abe1d9d7f06a89ef8d369f02283246f372b2443a8e71a601368d3457acb695eb"


def network_and_spawn_blocker(event, args):
    if event.startswith(("socket.", "ctypes.", "subprocess.")) or event in {
        "os.system", "os.exec", "os.posix_spawn", "os.fork", "os.forkpty"
    }:
        raise PermissionError("network, ctypes escalation and subprocess disabled")


def main():
    sys.addaudithook(network_and_spawn_blocker)
    os.umask(0o077)
    wheel, database = map(Path, sys.argv[1:3])
    # Local synthetically generated stock capabilities pass only in stdin.
    payload = json.loads(sys.stdin.read(16385))
    assert isinstance(payload, dict)
    assert wheel.is_file() and wheel.stat().st_size < 700_000 and hashlib.sha256(wheel.read_bytes()).hexdigest() == PIN
    sys.path.insert(0, str(wheel))
    from coopagents.collaboration_core import CollaborationService
    from coopagents.errors import AccessDenied, Conflict, NotFound, ValidationError

    t0 = time.perf_counter_ns()
    svc = CollaborationService(database)
    t1 = time.perf_counter_ns()
    try:
        op = payload["op"]
        if op == "bootstrap":
            owner = svc.identity.create_room("Synthetic benchmark", "Producer")
            invite = svc.call("invite", owner["web_token"], {"hours": 1})
            guest = svc.identity.join_invite(invite["invite_token"], "Consumer", owner["room_id"])
            other = svc.identity.create_room("Separate synthetic room", "Outsider")
            result = dict(owner=owner, guest=guest, other=other)
        else:
            assert op in {"send_request", "read_inbox", "reply", "read_replies", "revoke_member", "wake_digest", "list_members"}
            result = svc.call(op, payload["token"], payload["data"])
        status, value = "ok", result
    except (AccessDenied, Conflict, NotFound, ValidationError) as e:
        status, value = "denied", type(e).__name__
    print(json.dumps({"status":status,"value":value,"initMs":(t1-t0)/1e6,"dispatchMs":(time.perf_counter_ns()-t1)/1e6}))


if __name__ == "__main__":
    main()
