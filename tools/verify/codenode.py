"""
codenode.py — the OFFLINE subset of the verification rules (see rubric/doctrine.md),
shaped as a Clay Workflow code node so the gate can run inside the graph, right
after the Claygent node and before anything expensive.

    Claygent node ──▶ this code node ──▶ conditional (passed?) ──▶ enrich / review

Contract from Clay's workflows-cli skill: the file defines `handler(context)` and
returns a dict; inputs come from `context.get_input()`. Test locally with
`clay workflows code test --file codenode.py --inputs '{...}'`, or with plain
python3 (see __main__ below), which is what the repo's tests do.

Rules implemented here (ids match rules.ts and doctrine.md): V01 schema_valid,
V02 not_found_floor, V03 url_present_when_found, V04 url_wellformed, V10
homepage_for_specific_claim, and — when an upstream node supplies `page_text`
(and optionally `page_status`) — V05 url_resolves (empty/failed fetch), V07
quote_verbatim, V08 numbers_present. V06/V09/V11/V12 stay in the TypeScript
runner (batch or config dependent).

This gate FAILS CLOSED: a `found=true` row whose page could not be fetched
(`page_text` supplied but empty, or `page_status` >= 400 / null) fails V05. If no
upstream node supplies `page_text` at all, the output says `page_checked=false`
and `needs_page_check=true` — "passed" then only means the offline rules passed,
and the TypeScript runner must do the page checks.
"""

import json
import re
import sys
from urllib.parse import urlparse

NOT_FOUND = re.compile(
    r"^(not\s*found|n/?a|none|null|unknown|no\s+(data|information|result)s?|could\s+not\s+(find|determine)|unable\s+to\s+(find|determine))\.?$",
    re.I,
)


def _norm(s):
    s = s or ""
    s = re.sub(r"[‘’‚′]", "'", s)
    s = re.sub(r"[“”„″]", '"', s)
    s = re.sub(r"[–—−]", "-", s)
    s = s.replace(" ", " ").lower()
    return re.sub(r"\s+", " ", s).strip()


def _is_not_found(s):
    if s is None:
        return True
    t = str(s).strip()
    return len(t) == 0 or bool(NOT_FOUND.match(t))


def _numeric_tokens(claim):
    out = []
    for m in re.finditer(r"(?<![\w.])[$€£]?\d[\d,]*(?:\.\d+)?%?", claim or ""):
        raw = re.sub(r"[$€£%]", "", m.group(0)).replace(",", "")
        if raw and raw not in out:
            out.append(raw)
    return out


def _number_on_page(num, page):
    t = (page or "").replace(" ", " ")
    stripped = t.replace(",", "")
    if re.search(r"(?<![\d.])" + re.escape(num) + r"(?![\d])", stripped):
        return True
    if "." in num:
        return False
    with_commas = "{:,}".format(int(num)) if num.isdigit() else num
    return with_commas != num and with_commas in t


def _quote_coverage(quote, page):
    q = [t for t in re.sub(r"[^a-z0-9\s]", " ", _norm(quote)).split() if t]
    p = " " + " ".join(re.sub(r"[^a-z0-9\s]", " ", _norm(page)).split()) + " "
    if not q:
        return 0.0
    for ln in range(len(q), 0, -1):
        for i in range(0, len(q) - ln + 1):
            if (" " + " ".join(q[i : i + ln]) + " ") in p:
                return ln / len(q)
    return 0.0


def check(row):
    """Pure function: row dict -> {passed, findings[], not_found_ok}."""
    findings = []
    found = row.get("found")
    claim = row.get("claim")
    url = row.get("sourceUrl") or row.get("source_url")
    quote = row.get("quote")
    page = row.get("page_text")

    # V01
    bad = []
    if not isinstance(found, bool):
        bad.append("found must be boolean")
    if found is True and (not isinstance(claim, str) or not claim.strip()):
        bad.append("claim empty while found=true")
    for k in ("sourceUrl", "source_url", "quote", "asOf"):
        v = row.get(k)
        if v is not None and not isinstance(v, str):
            bad.append(f"{k} must be string|null")
    c = row.get("confidence")
    if c is not None and (isinstance(c, bool) or not isinstance(c, (str, int, float))):
        bad.append("confidence must be string|number|null")
    if bad:
        findings.append({"ruleId": "V01", "severity": "fail", "message": "; ".join(bad)})

    # V02
    if found is False:
        probs = []
        if url and str(url).strip():
            probs.append("sourceUrl present under found=false")
        if not _is_not_found(claim):
            probs.append("claim text present under found=false")
        if probs:
            findings.append({"ruleId": "V02", "severity": "fail", "message": "not-found floor violated: " + "; ".join(probs)})

    # V03
    if found is True and (not url or not str(url).strip()):
        findings.append({"ruleId": "V03", "severity": "fail", "message": "found=true without a sourceUrl"})

    # V04
    parsed = None
    if url and str(url).strip():
        u = str(url).strip()
        if re.search(r"\s", u):
            findings.append({"ruleId": "V04", "severity": "fail", "message": "sourceUrl contains whitespace"})
        else:
            p = urlparse(u)
            if p.scheme in ("http", "https") and p.netloc:
                parsed = p
            else:
                findings.append({"ruleId": "V04", "severity": "fail", "message": "sourceUrl is not an absolute http(s) URL"})

    # V10
    if parsed is not None and claim and re.search(r"\d", claim) and parsed.path in ("", "/") and not parsed.query and not parsed.fragment:
        findings.append({"ruleId": "V10", "severity": "warn", "message": "homepage cited for a claim with numbers/dates"})

    # Page-dependent rules. The gate fails closed: if the upstream node supplied a page
    # (key present) but it is empty or the fetch failed, a found=true row fails V05.
    page_supplied = ("page_text" in row) or ("page_status" in row)
    page_status = row.get("page_status")
    page_checked = False
    if found is True and parsed is not None and page_supplied:
        page_checked = True
        fetch_failed = (page_status is None and "page_status" in row) or (isinstance(page_status, (int, float)) and page_status >= 400)
        if fetch_failed or not (isinstance(page, str) and page.strip()):
            reason = f"HTTP {int(page_status)}" if isinstance(page_status, (int, float)) and page_status >= 400 else "page not fetched / empty body"
            findings.append({"ruleId": "V05", "severity": "fail", "message": reason})
        else:
            if quote and str(quote).strip():
                cov = _quote_coverage(str(quote), page)
                if cov < 0.9:
                    findings.append({"ruleId": "V07", "severity": "fail", "message": f"quote not found verbatim on page (best contiguous coverage {int(cov*100)}%)"})
            if claim:
                missing = [n for n in _numeric_tokens(claim) if not _number_on_page(n, page)]
                if missing:
                    findings.append({"ruleId": "V08", "severity": "fail", "message": "numbers in claim not on page: " + ", ".join(missing)})

    passed = not any(f["severity"] == "fail" for f in findings)
    return {
        "passed": passed,
        "findings": findings,
        "not_found_ok": (found is False and passed),
        "page_checked": page_checked,
        "needs_page_check": (found is True and parsed is not None and not page_supplied),
    }


def handler(context):
    """Clay Workflow code-node entry point."""
    row = context.get_input() or {}
    if not isinstance(row, dict):
        return {"passed": False, "findings": [{"ruleId": "V01", "severity": "fail", "message": "input is not an object"}], "not_found_ok": False, "page_checked": False, "needs_page_check": False}
    return check(row)


if __name__ == "__main__":
    # Local run: python3 codenode.py < row.json  (used by the repo's tests)
    data = json.load(sys.stdin)
    rows = data if isinstance(data, list) else [data]
    print(json.dumps([check(r) for r in rows]))
