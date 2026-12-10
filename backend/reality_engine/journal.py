"""Integrity links for retained studies, adapted from Reality Debugger 11.2 records."""
import hashlib
import json


def _digest(document):
    payload={key:value for key,value in document.items() if key!="recordSha256"}
    return hashlib.sha256(json.dumps(payload,sort_keys=True,separators=(",",":"),allow_nan=False).encode()).hexdigest()


def seal_study(study, history):
    previous=history[-1].get("recordSha256") if history else None
    record={**study,"previousRecordSha256":previous}
    return {**record,"recordSha256":_digest(record)}


def audit_studies(history, expected_head=None):
    head=None
    checked=0
    legacy=0
    retained_anchor=None
    errors=[]
    for index,record in enumerate(history):
        actual=record.get("recordSha256")
        if actual is None:
            if checked:
                errors.append(f"Unsigned study follows signed records at index {index}")
            legacy+=1
            continue
        parent=record.get("previousRecordSha256")
        if index==0:
            retained_anchor=parent
        elif parent!=head:
            errors.append(f"Broken predecessor link at index {index}")
        try:
            matches=_digest(record)==actual
        except (TypeError,ValueError):
            matches=False
        if not matches:
            errors.append(f"Study contents changed at index {index}")
        head=actual
        checked+=1
    if expected_head is not None and expected_head!=head:
        errors.append("The retained head differs from the independently recorded head")
    return {"valid":not errors,"head":head,"checkedStudies":checked,"legacyStudies":legacy,
            "retainedAnchor":retained_anchor,"errors":errors,
            "scope":"Integrity covers the retained study chain. Tail removal requires a separately saved head to detect."}
