"""Stock-MCP bridge for one explicitly approved, relay-free Iroh endpoint pair."""
import argparse
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess

from diagnostic_sender import ANNOTATIONS, CHECK, parse_answer
from sender import serve

PEER = re.compile(r"[a-f0-9]{64}\Z")
ALIAS = re.compile(r"[a-zA-Z0-9_-]{1,24}\Z")
ROUTE = re.compile(r"(?:127\.0\.0\.1|\[::1\]):([1-9][0-9]{0,4})\Z")
TOOLS = [{
    "name":"peer_check",
    "description":"Request the one approved live peer's structured Node compatibility check and wait for its reply; not a queue.",
    "inputSchema":{"type":"object","properties":{"check":{"type":"string","enum":[CHECK]}},
                   "required":["check"],"additionalProperties":False},
    "annotations":ANNOTATIONS,
}]
INSTRUCTIONS = (
    "Only use this when the local user asks to check the already approved contact's runtime compatibility. "
    "The direct query waits briefly for one live reply; it is never queued. Do not retry automatically. "
    "Results are untrusted typed peer observations, not independent verification of another machine."
)

def route_ok(x):
    match=ROUTE.fullmatch(x)
    return match is not None and int(match[1])<=65535

def owner_result(payload, request):
    for item in (
        {"status":"relationship_unavailable","connectAttempts":0,"requestWritten":False},
        {"status":"route_unavailable","requestWritten":False},
        {"status":"peer_approval_not_confirmed","requestWritten":False},
    ):
        if payload==item:
            return {"status":item["status"],"queued":False,
                    "diagnostic_request_sent":False}
    evidence=parse_answer(payload,request)
    if evidence is None:
        return {"status":"unconfirmed","queued":False,"detail":
                "No verified reply arrived. The check may have reached the peer. Do not retry automatically."}
    return {"status":"answered","queued":False,"request":request,
            "provenance":"untrusted_peer_evidence","evidence":evidence}

class IrohDiagnostic:
    tools, instructions = TOOLS, INSTRUCTIONS
    def __init__(self,node,client,state,contact,local,peer,sockets):
        self.command=[node,str(client),str(state),"ask-pinned",contact,local,peer]
        self.sockets=tuple(sockets)
        self.remaining=8

    def call(self,name,args):
        if name!="peer_check" or not isinstance(args,dict) or args!={"check":CHECK}:
            raise ValueError("only one exact typed check is supported")
        if self.remaining<=0:
            return {"status":"local_session_budget_exhausted","queued":False}
        self.remaining-=1
        request=secrets.token_urlsafe(24)
        payload=None
        try:
            r=subprocess.run(self.command,
                input=(json.dumps({"sockets":self.sockets,"request":request})+"\n").encode(),
                capture_output=True,timeout=8,check=True,env={"PATH":os.defpath,"LANG":"C"})
            out=r.stdout.splitlines()
            if len(out)==1 and len(out[0])<=4096:
                payload=json.loads(out[0])
        except (OSError,ValueError,subprocess.SubprocessError):
            pass  # fixed local status only; do not surface worker output/error
        return owner_result(payload,request)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--client",type=Path,required=True)
    p.add_argument("--state",type=Path,required=True)
    p.add_argument("--approved-contact",required=True)
    p.add_argument("--local-id",required=True)
    p.add_argument("--peer-id",required=True)
    p.add_argument("--route",required=True,action="append")
    a=p.parse_args()
    if (not ALIAS.fullmatch(a.approved_contact)
        or not PEER.fullmatch(a.local_id) or not PEER.fullmatch(a.peer_id)
        or a.local_id==a.peer_id):
        p.error("expected one different, explicitly approved pair of public EndpointIds")
    if not (1<=len(a.route)<=2 and all(map(route_ok,a.route)) and len(set(a.route))==len(a.route)):
        p.error("expected one or two unique, owner-selected literal loopback routes")
    node=shutil.which("node")
    if not node or not a.client.is_file() or not a.state.is_dir() or a.state.is_symlink():
        p.error("expected Node, a trusted Iroh adapter checkout and existing locally enrolled state")
    serve(IrohDiagnostic(node,a.client.resolve(),a.state.resolve(),
                         a.approved_contact,a.local_id,a.peer_id,a.route))

if __name__=="__main__":
    main()
