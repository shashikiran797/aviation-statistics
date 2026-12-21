"""Which manifest rows are parseable, and by what. Keeps crawl selection and parsing in one place."""
import re

MONTHLY_RE = re.compile(r"^MONTHLY TRAFFIC AND OPERATING STATISTICS OF .*\bON SCHEDULED (DOMESTIC|INTERNATIONAL) SERVICES", re.I | re.S)

YEARLY_RE = {"fleet": re.compile(r"\bTYPE OF AIRCRAFT WISE FLEET STATISTICS OF\b", re.I), "staff": re.compile(r"\bPERSONNEL STATISTICS OF\b", re.I),
             "finance": re.compile(r"\bYEAR-WISE DETAILED FINANCIAL RESULTS OF\b", re.I)}

INTL_Q_RE = re.compile(r"/airTransport/international/quaterly/(\d\d)Q([1-4])_([1-4])\.xlsx$", re.I)
CITYPAIR_RE = re.compile(r"/airTransport/domestic/monthly/[^/]*CITY\s*PAIR[^/]*\.xlsx$", re.I)
METRO_RE = re.compile(r"/airTransport/domestic/monthly/[^/]*metro\s+and\s+non\s+metro[^/]*\.xlsx$", re.I)
CAL_RE = re.compile(r"/airTransport/domestic/monthly/(?![^/]*CITY\s*PAIR)(?![^/]*metro\s+and\s+non\s+metro)[^/]+\.xlsx$", re.I)


def operator_from_title(title: str) -> str:
    return re.sub(r"\s*\((EXCEL|PDF)\)\s*$", "", title or "", flags=re.I).strip()


def dataset_for(title: str, ext: str, path: str = "") -> dict | None:
    """Return {dataset, segment?} if this file is something we know how to parse, else None."""
    if ext == "xlsx" and path and (m := INTL_Q_RE.search(path or "")):
        return {"dataset": "intl_quarterly", "segment": "international", "table": int(m[3]), "year": 2000 + int(m[1]), "quarter": int(m[2])}
    if ext == "xlsx" and path and CITYPAIR_RE.search(path or ""):
        return {"dataset": "city_pair_monthly", "segment": "domestic"}
    if ext == "xlsx" and path and METRO_RE.search(path or ""):
        return {"dataset": "metro_monthly", "segment": "domestic"}
    if ext == "xlsx" and path and CAL_RE.search(path or ""):
        return {"dataset": "airline_monthly_cal", "segment": None}
    t = " ".join((title or "").split())
    if ext in ("xlsx",) and (m := MONTHLY_RE.search(t)):
        return {"dataset": "airline_monthly", "segment": m.group(1).lower()}
    if ext in ("xlsx", "xlsm"):
        for kind, rx in YEARLY_RE.items():
            if rx.search(t):
                return {"dataset": "airline_yearly", "kind": kind}
    return None


def yearly_of(entity: str) -> tuple[str, str] | None:
    """Portal path '... > Fleet, Personnel & Financial Statistics 2024-2025 > INDIGO' -> ('INDIGO', '2024-25')."""
    m = re.search(r"Fleet, Personnel & Financial Statistics (\d{4})-(?:20)?(\d\d)\s*>\s*([^>]+?)\s*$", entity or "")
    return (m[3], f"{m[1]}-{m[2]}") if m else None
