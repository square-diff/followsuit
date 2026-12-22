// Python twins of the functions in ops.js. test/export.test.mjs checks that both give the same answers.
export const PY = {
  at: `def at(items, k):
    return items[k] if -len(items) <= k < len(items) else None`,
  trim: `def trim(s):
    return s.strip(" \\t\\r\\n\\f\\v\\x85\\xa0\\u1680\\u2000\\u2001\\u2002\\u2003\\u2004\\u2005\\u2006\\u2007\\u2008\\u2009\\u200a\\u200b\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff")`,
  nth: `def nth(kind, k, s):
    """The k-th thing of a kind."""
    return None if s is None else at(RE[kind].findall(s), k)`,
  pieces: `def pieces(sep, i, j, s):
    """Pieces i to j after splitting on a separator, or None if the separator is missing."""
    if s is None:
        return None
    p = s.split(sep)
    n = len(p)
    i, j = i + n if i < 0 else i, j + n if j < 0 else j
    if n < 2 or i < 0 or j >= n or i > j:
        return None
    return trim(sep.join(p[i:j + 1])) or None`,
  chars: `def chars(i, j, s):
    return None if s is None else s[i:j] or None`,
  recase: `def recase(mode, s):
    if s is None:
        return None
    if mode == "lower":
        return s.lower()
    if mode == "upper":
        return s.upper()
    if mode == "first":
        return s[:1].upper() + s[1:]
    if mode == "sentence":
        s = s.lower()
        return s[:1].upper() + s[1:]

    def cap(m):
        # Three letters after an apostrophe tells O'Brien from don't and we're.
        w, start = m.group(), m.start()
        if start > 1 and m.string[start - 1] in "'\\u2019" and len(w) < 3:
            return w
        return w[:1].upper() + w[1:]
    return RE["letters"].sub(cap, s.lower())`,
  each: `def each(kind, take, mode, order, glue, s):
    """Take every thing of a kind, change each one, and join them."""
    items = [] if s is None else RE[kind].findall(s)
    if not items:
        return None
    if take:
        items = [w[:take] for w in items]
    if mode:
        items = [recase(mode, w) for w in items]
    if order == "camel":
        items = items[:1] + [recase("sentence", w) for w in items[1:]]
    if order == "reversed":
        items = items[::-1]
    if order == "sorted":
        items = sorted(items)
    if order == "unique":
        items = list(dict.fromkeys(items))
    return glue.join(items)`,
  swap: `def swap(old, new, s):
    return None if s is None else s.replace(old, new) or None`,
  pad: `def pad(width, s):
    return (s.lstrip("0") or "0").rjust(width, "0") if s and re.fullmatch("[0-9]+", s) else None`,
  num: `def num(s):
    """Read text as a number: handles 1,234.50, $12, 45% and (12) for negatives."""
    m = None if s is None else re.fullmatch(r"(\\()?([-+])?[$\\u20ac\\u00a3\\u20b9\\u00a5]? ?([-+])?([0-9]+(?:,[0-9]{2,3})*(?:\\.[0-9]+)?|\\.[0-9]+)%?(\\))?", trim(s))
    if not m or bool(m[1]) != bool(m[5]):
        return None
    x = float(m[4].replace(",", ""))
    if x >= 1e15:  # too long to hold exactly: a card number or an ID, not a quantity
        return None
    return -x if m[1] or m[2] == "-" or m[3] == "-" else x`,
  calc: `def calc(op, a, b):
    if a is None or b is None or (op == "/" and b == 0):
        return None
    x = a + b if op == "+" else a - b if op == "-" else a * b if op == "*" else a / b
    return x if math.isfinite(x) else None`,
  agg: `def agg(how, s):
    """Total, average and so on over every number in the text."""
    items = [] if s is None else [float(w.replace(",", "")) for w in RE["number"].findall(s)]
    if not items or not all(map(math.isfinite, items)):
        return None
    if how == "count":
        return float(len(items))
    if how in ("min", "max"):
        return min(items) if how == "min" else max(items)
    total = 0.0
    for x in items:  # not sum(): newer Pythons round it differently
        total += x
    if not math.isfinite(total):
        return None
    return total if how == "sum" else total / len(items)`,
  fmt: `def fmt(decimals, commas, x):
    """Write a number with fixed decimals, rounding half away from zero. -1 writes only what is needed."""
    if x is None:
        return None
    with localcontext() as ctx:
        ctx.prec, ctx.rounding = 15, ROUND_HALF_UP
        d = +Decimal(abs(x))
        if d.adjusted() + max(decimals, 0) > 14:  # more digits than a number can hold exactly
            return None
        ctx.prec = 700
        q = d.quantize(Decimal(1).scaleb(-(10 if decimals < 0 else decimals)), ROUND_HALF_UP)
    s = format(q, ",f" if commas is True else "f")
    if decimals < 0 and "." in s:
        s = s.rstrip("0").rstrip(".")
    return ("-" if x < 0 and q else "+" if commas == "+" else "") + s`,
  reword: `def reword(old, new, s):
    """Change one whole word wherever it appears."""
    return None if s is None else trim(RE["word"].sub(lambda m: new if m[0] == old else m[0], s)) or None`,
  strip: `def strip(kind, s):
    """Remove every thing of a kind and close the gaps."""
    return None if s is None else trim(re.sub(" {2,}", " ", RE[kind].sub("", s))) or None`,
  readDate: `def read_date(style, k, s):
    """Read the k-th date written a given way, as (year, month, day, hour, minute, second)."""
    m = None if s is None else at(list(DATE_RE[style][0].finditer(s)), k)
    if not m:
        return None
    if style == "time":
        h, mi, sec = int(m[1]), int(m[2]), int(m[3] or 0)
        if m[4]:
            if not 1 <= h <= 12:
                return None
            h = h % 12 + (12 if m[4][0] in "pP" else 0)
        return None if h > 23 or mi > 59 or sec > 59 else (None, None, None, h, mi, sec)
    if style == "unix":
        t = datetime(1970, 1, 1) + timedelta(seconds=int(m[1]) // (1 if len(m[1]) == 10 else 1000))
        return t.year, t.month, t.day, t.hour, t.minute, t.second
    y, mo, d = (m[g] if g else 1 for g in DATE_RE[style][1:])
    Y, D = int(y), int(d)
    if len(y) == 2:
        Y += 2000 if Y < 69 else 1900
    M = int(mo) if mo.isdigit() else [n[:3].lower() for n in MONTHS].index(mo.lower()) + 1
    return (Y, M, D, None, None, None) if Y and 1 <= M <= 12 and 1 <= D <= monthrange(Y, M)[1] else None`,
  datePart: `def date_part(part, t):
    """Write one part of a date or time."""
    if t is None:
        return None
    Y, M, D, h, mi, sec = t
    if Y is not None:
        name, weekday = MONTHS[M - 1], DAYS[datetime(Y, M, D).weekday()]
        out = {"yyyy": "%04d" % Y, "yy": "%02d" % (Y % 100), "MMMM": name, "MMM": name[:3], "MM": "%02d" % M, "M": str(M),
               "dd": "%02d" % D, "d": str(D), "Q": str((M + 2) // 3), "EEEE": weekday, "EEE": weekday[:3],
               "do": str(D) + ("th" if 10 < D < 14 else {1: "st", 2: "nd", 3: "rd"}.get(D % 10, "th"))}
        if part in out:
            return out[part]
    if h is not None:
        return {"HH": "%02d" % h, "H": str(h), "hh": "%02d" % (h % 12 or 12), "h": str(h % 12 or 12),
                "mm": "%02d" % mi, "ss": "%02d" % sec, "AM": "AM" if h < 12 else "PM"}.get(part)
    return None`,
  date: `def date(style, k, part, s):
    return date_part(part, read_date(style, k, s))`,
  when: `def when(style, k, s):
    """A date as a day number, or a time as minutes since midnight, for arithmetic."""
    t = read_date(style, k, s)
    if t is None:
        return None
    return t[3] * 60 + t[4] + t[5] / 60 if style == "time" else float(datetime(*t[:3]).toordinal() - 719163)`,
  day: `def day(part, x):
    """One part of a day number, the reverse of when()."""
    if x is None or x != int(x) or not -719162 <= x <= 2932896:
        return None
    t = datetime.fromordinal(int(x) + 719163)
    return date_part(part, (t.year, t.month, t.day, None, None, None))`,
  clock: `def clock(style, x):
    """Write a number of minutes (or seconds, for styles with S) as a clock would."""
    if x is None or x < 0 or x > 1e12:
        return None
    a, b = divmod(math.floor(x + 1e-6), 60)
    return {"HH:MM": "%02d:%02d" % (a % 24, b), "HH": "%02d" % (a % 24), "MM": "%02d" % b, "H:MM": "%d:%02d" % (a, b), "H": str(a), "M": str(b), "M:SS": "%d:%02d" % (a, b), "MM:SS": "%02d:%02d" % (a, b),
            "HH:MM:SS": "%02d:%02d:%02d" % (a // 60, a % 60, b), "H:MM:SS": "%d:%02d:%02d" % (a // 60, a % 60, b)}[style]`,
  test: `def test(kind, a, b, s):
    if kind == "is":
        return s == a
    if kind == "has":
        return a in s
    if kind == "starts":
        return s.startswith(a)
    if kind == "ends":
        return s.endswith(a)
    if kind == "count":
        return len(RE[a].findall(s)) == b
    if kind == "split":
        return len(s.split(a)) == b
    if kind == "blank":
        return trim(s) == ""
    x = num(s)
    if x is None:
        x = num(nth("number", 0, s))
    if kind == "above":
        y = num(a)
        if y is None:
            y = num(nth("number", 0, a))
        return x is not None and y is not None and x > y
    return x is not None and (x < a if kind == "under" else x >= a)`,
  numbers: `def numbers(*cells):
    """The cells of a row that are numbers."""
    return "\\t".join(c for c in cells if num(c) is not None) or None`,
  cell: `def cell(s):
    return s or None`,
  join: `def join(*parts):
    return None if None in parts else "".join(parts)`,
};
export const PY_IMPORTS = {
  calc: ['import math'], agg: ['import math'],
  fmt: ['from decimal import ROUND_HALF_UP, Decimal, localcontext'],
  readDate: ['from calendar import monthrange', 'from datetime import datetime, timedelta'], datePart: ['from datetime import datetime'],
  when: ['from datetime import datetime'], day: ['from datetime import datetime'], clock: ['import math'],
};
