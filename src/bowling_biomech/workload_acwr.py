"""Fast-bowling workload: plain counts against the published junior rules, then ACWR (spec 11.4).

Sources (tables in `constants.py`, copied from ResearchBowlingScience section 7a):
- ECB Fast Bowling Regulations 2025: spell and day caps by age, rest after a spell.
- ECB Recreational Cricket Safety Guidelines (Dec 2025 update): weekly target band and maximum,
  rest days by overs, at most 4 bowling days in 7 with one pair of consecutive days, the breach
  rule, a 50% week every 4 to 5 weeks, and the Ready to Bowl return template.
- Cricket Australia Junior Pace Bowling Guidelines 2026: match spell and day caps, training rules.

Adults get counts only: neither body publishes adult limits, so we show research anchors instead.
ACWR comes last, only after 28 days of logs, attributed to Gabbett (2016), with the Lolli (2019)
and Impellizzeri (2020) caveats. A pain report suppresses every performance nudge and shows the
referral text. Nothing here predicts or diagnoses injury.
"""

from __future__ import annotations

import re
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from .constants import (
    ADULT_RESEARCH_ANCHORS,
    AGE_BAND_CODES,
    AGE_BAND_LABELS,
    CA_2026_MATCH_SPELL_DAY_OVERS,
    CA_2026_PRESEASON_BUILD_WEEKS,
    CA_2026_RECOVERY_NOTES,
    CA_2026_TRAINING_RULES,
    CA_GUIDELINES_2026,
    ECB_2025_SPELL_DAY_OVERS,
    ECB_BREACH_REST_DAYS,
    ECB_BREACH_REST_START_WITHIN_DAYS,
    ECB_GUIDELINES,
    ECB_HIGH_WEEK_NEXT_WEEK_OVERS,
    ECB_LIGHT_WEEK_EVERY_WEEKS,
    ECB_LIGHT_WEEK_FRACTION,
    ECB_MAX_BOWLING_DAYS_IN_7,
    ECB_MAX_CONSECUTIVE_DAY_PAIRS_IN_7,
    ECB_READY_TO_BOWL_OVERS,
    ECB_READY_TO_BOWL_ROWS,
    ECB_REGS_2025,
    ECB_REST_DAY_OVERS,
    ECB_WEEKLY_MAX_OVERS,
    ECB_WEEKLY_TARGET_OVERS,
)
from .schemas import WorkloadGuidance

PAIN_REFERRAL_TEXT = (
    "You reported pain when bowling. Cricket Australia and the England and Wales Cricket Board (ECB) advise stopping fast bowling and seeing a "
    "sports physiotherapist or doctor. This app cannot assess pain or injury, so it has paused its workload tips."
)
WORKLOAD_DISCLAIMER = (
    "These counts follow the published junior guidelines. Staying within them does not guarantee you avoid injury, "
    "and bowling too little also carries risk. Nothing here is a medical assessment."
)
ADULT_NOTE = (
    "Neither the England and Wales Cricket Board (ECB) nor Cricket Australia publishes workload limits for adult bowlers, so no caps are shown. "
    "The research findings below are context, not limits."
)
ACWR_ATTRIBUTION = (
    "Acute:chronic workload ratio (7-day load over the 28-day average). The 0.8 to 1.3 range was described by "
    "Gabbett (2016, Br J Sports Med) from team-sport data; Hulin et al. (2014) reported higher injury rates after "
    "large spikes in cricket fast bowlers."
)
ACWR_CAVEAT = (
    "The ratio is contested: including the acute week in the chronic average creates a built-in correlation "
    "(Lolli et al., 2019), and the bands are arbitrary and should not be used to prescribe load (Impellizzeri et "
    "al., 2020). Cricket's governing bodies now use the counts and rules above instead. It describes how fast your "
    "load changed; it does not predict injury."
)
ACWR_SOURCES = [
    "Gabbett (2016), The training-injury prevention paradox, British Journal of Sports Medicine",
    "Hulin et al. (2014), British Journal of Sports Medicine, doi:10.1136/bjsports-2013-092524",
    "Williams et al. (2017), British Journal of Sports Medicine (EWMA method)",
    "Lolli et al. (2019), British Journal of Sports Medicine",
    "Impellizzeri et al. (2020), International Journal of Sports Physiology and Performance",
]
ACWR_MIN_HISTORY_DAYS = 28
_BAND_ORDER = ("u11", "u13", "u15", "u17", "u19")


def parse_age_band(raw: Any) -> str:
    """Map free-text profile age bands ("u15", "14-15", "15", "adult") to an age-band code."""
    s = str(raw or "adult").strip().lower()
    if s in AGE_BAND_CODES:
        return s
    if "adult" in s or "senior" in s or "open" in s:
        return "adult"
    nums = [int(n) for n in re.findall(r"\d+", s)]
    if not nums:
        return "adult"
    age = max(nums)
    if s.startswith("u") or "under" in s:
        age -= 1  # "U15" = under 15, so at most 14
    return band_for_age_years(age)


def band_for_age_years(age: Optional[int]) -> str:
    if age is None:
        return "adult"
    if age <= 11:
        return "u11"
    if age <= 13:
        return "u13"
    if age <= 15:
        return "u15"
    if age <= 17:
        return "u17"
    if age <= 19:
        return "u19"
    return "adult"


def effective_band(code: str, growth_spurt: bool) -> str:
    """ECB: a bowler in a growth spurt (over 7 cm a year) follows the guidelines for the age group below."""
    if not growth_spurt or code not in _BAND_ORDER:
        return code
    i = _BAND_ORDER.index(code)
    return _BAND_ORDER[max(i - 1, 0)]


def _src(doc: Dict[str, str]) -> Dict[str, str]:
    return {"body": doc["body"], "document": doc["document"], "url": doc["url"], "mirror_url": doc["mirror_url"], "date": doc["date"]}


def _ov(balls: float) -> float:
    return round(balls / 6.0, 1)


def _rule(
    rid: str,
    body_doc: Dict[str, str],
    label: str,
    limit_text: str,
    current_text: str,
    status: str,
    note: str = "",
) -> Dict[str, Any]:
    return {
        "id": rid,
        "source": _src(body_doc),
        "label_plain": label,
        "limit_text": limit_text,
        "current_text": current_text,
        "status": status,
        "note": note,
    }


def _daily_tables(logs: List[Dict[str, Any]], start: date, today: date) -> Dict[str, Dict[date, Any]]:
    days = [start + timedelta(days=i) for i in range((today - start).days + 1)]
    balls: Dict[date, int] = {d: 0 for d in days}
    match_balls: Dict[date, int] = {d: 0 for d in days}
    spell_match: Dict[date, Optional[int]] = {d: None for d in days}
    spell_train: Dict[date, Optional[int]] = {d: None for d in days}
    rpe: Dict[date, Optional[int]] = {d: None for d in days}
    sore: Dict[date, Optional[int]] = {d: None for d in days}
    pain: Dict[date, bool] = {d: False for d in days}
    types: Dict[date, List[str]] = {d: [] for d in days}
    light: Dict[date, int] = {d: 0 for d in days}
    spells: Dict[date, Optional[int]] = {d: None for d in days}
    for row in logs:
        try:
            d = date.fromisoformat(str(row.get("log_date", ""))[:10])
        except ValueError:
            continue
        if d not in balls:
            continue
        n = max(0, int(row.get("deliveries_count") or 0))
        st = str(row.get("session_type") or "net")
        if row.get("spells") is not None:
            spells[d] = (spells[d] or 0) + max(0, int(row["spells"]))
        if row.get("soreness_lumbar") is not None:
            sore[d] = max(sore[d] or 0, int(row["soreness_lumbar"]))
        if bool(row.get("pain_when_bowling") or False):
            pain[d] = True
        if str(row.get("intensity") or "").lower() == "light":
            # Guidelines count only match or near-match intensity (ECB: not walk-throughs or half run-ups).
            light[d] += n
            continue
        balls[d] += n
        if st == "match":
            match_balls[d] += n
        sp = row.get("max_spell_balls")
        if sp is not None and int(sp) > 0:
            tgt = spell_match if st == "match" else spell_train
            tgt[d] = max(tgt[d] or 0, int(sp))
        if row.get("rpe") is not None and n > 0:
            rpe[d] = max(rpe[d] or 0, int(row["rpe"]))
        if st not in types[d]:
            types[d].append(st)
    return {"balls": balls, "match_balls": match_balls, "spell_match": spell_match, "spell_train": spell_train,
            "rpe": rpe, "sore": sore, "pain": pain, "types": types, "light": light, "spells": spells}


def _consecutive_pairs(flags: List[bool]) -> int:
    return sum(1 for a, b in zip(flags, flags[1:]) if a and b)


def _longest_run(flags: List[bool]) -> int:
    best = run = 0
    for f in flags:
        run = run + 1 if f else 0
        best = max(best, run)
    return best


def _first_log_date(logs: List[Dict[str, Any]]) -> Optional[date]:
    out: Optional[date] = None
    for row in logs:
        try:
            d = date.fromisoformat(str(row.get("log_date", ""))[:10])
        except ValueError:
            continue
        out = d if out is None or d < out else out
    return out


def check_local_date(ref_date: date) -> date:
    """Validate a client's local calendar date: every time zone's local date lies within one day of the UTC date."""
    if abs((ref_date - datetime.now(timezone.utc).date()).days) > 1:
        raise ValueError("ref_date must be your local date, within one day of today in UTC")
    return ref_date


def resolve_today(ref_date: Optional[date], logs: List[Dict[str, Any]]) -> date:
    """The bowler's "today" for the workload tables (P1-7).

    `ref_date` is the client's local calendar date (the API checks it with `check_local_date`). Without it, a
    log dated up to one day after the UTC date (a bowler east of UTC logging in the morning) moves today forward
    to that log's date, so the log is counted.
    """
    if ref_date is not None:
        return ref_date
    utc_today = datetime.now(timezone.utc).date()
    latest = _last_log_date(logs)
    if latest is not None and utc_today < latest <= utc_today + timedelta(days=1):
        return latest
    return utc_today


def _last_log_date(logs: List[Dict[str, Any]]) -> Optional[date]:
    out: Optional[date] = None
    for row in logs:
        try:
            d = date.fromisoformat(str(row.get("log_date", ""))[:10])
        except ValueError:
            continue
        out = d if out is None or d > out else out
    return out


def _pain_after(logs: List[Dict[str, Any]], today: date) -> bool:
    """A pain report dated after `today` (client clock ahead) still counts: pain reports are never dropped."""
    for row in logs:
        try:
            d = date.fromisoformat(str(row.get("log_date", ""))[:10])
        except ValueError:
            continue
        if d > today and bool(row.get("pain_when_bowling") or False):
            return True
    return False


def workload_guidance(
    age_years: Optional[int],
    balls_per_week: Optional[int],
    growth_spurt: bool = False,
) -> Optional[WorkloadGuidance]:
    """Per-delivery fact-sheet summary of the published caps for this age (ECB 2025 and CA 2026)."""
    if age_years is None and balls_per_week is None:
        return None
    code = effective_band(band_for_age_years(age_years), growth_spurt)
    if code == "adult":
        return WorkloadGuidance(
            age_band=AGE_BAND_LABELS["adult"] if age_years is not None else "Age not given",
            governing_body_source="No adult limits exist from the England and Wales Cricket Board (ECB) or Cricket Australia",
            current_bowls_per_week=balls_per_week,
            status_note=ADULT_NOTE,
            sources=[a["source"] for a in ADULT_RESEARCH_ANCHORS],
        )
    sp, dy = ECB_2025_SPELL_DAY_OVERS[code]
    lo, hi = ECB_WEEKLY_TARGET_OVERS[code]
    mx = ECB_WEEKLY_MAX_OVERS[code]
    notes = [f"England and Wales Cricket Board (ECB) regulations (2025): at most {sp} overs a spell and {dy} overs a day; ECB guidelines: {lo} to {hi} overs a week, more than {mx} is a breach."]
    if balls_per_week is not None:
        ov = balls_per_week / 6.0
        if ov < lo:
            notes.append(f"This week: {_ov(balls_per_week)} overs, below the suggested band.")
        elif ov <= hi:
            notes.append(f"This week: {_ov(balls_per_week)} overs, within the suggested band.")
        elif ov <= mx:
            notes.append(f"This week: {_ov(balls_per_week)} overs, above the target band but not over the weekly maximum.")
        else:
            notes.append(f"This week: {_ov(balls_per_week)} overs, over the weekly maximum.")
    if growth_spurt:
        notes.append("Growth spurt flagged, so the England and Wales Cricket Board (ECB) guidelines for the age group below are used.")
    return WorkloadGuidance(
        age_band=AGE_BAND_LABELS[code],
        governing_body_source=(
            f"England and Wales Cricket Board (ECB): {ECB_REGS_2025['document'].removeprefix('ECB ')}; {ECB_GUIDELINES['document']}"
        ),
        max_balls_per_spell=sp * 6,
        max_balls_per_day=dy * 6,
        max_balls_per_week=mx * 6,
        current_bowls_per_week=balls_per_week,
        status_note=" ".join(notes),
        max_overs_per_spell=sp,
        max_overs_per_day=dy,
        weekly_target_overs=(lo, hi),
        weekly_max_overs=mx,
        sources=[ECB_REGS_2025["url"], ECB_GUIDELINES["url"]],
        rules=[
            {"id": "ecb_spell", "limit_overs": sp, "source": ECB_REGS_2025["document"]},
            {"id": "ecb_day", "limit_overs": dy, "source": ECB_REGS_2025["document"]},
            {"id": "ecb_week_target", "limit_overs": [lo, hi], "source": ECB_GUIDELINES["document"]},
            {"id": "ecb_week_max", "limit_overs": mx, "source": ECB_GUIDELINES["document"]},
        ],
    )


def compute_bowler_workload_analytics(
    bowler: Dict[str, Any],
    logs: List[Dict[str, Any]],
    ref_date: Optional[date] = None,
) -> Dict[str, Any]:
    """Counts first, then the age-band rules, then ACWR (only after 28 days of logs).

    `ref_date` is the bowler's local date; without it, see `resolve_today`.
    """
    today = resolve_today(ref_date, logs)
    declared = parse_age_band(bowler.get("age_band"))
    growth = bool(bowler.get("growth_spurt") or False)
    band = effective_band(declared, growth)
    first = _first_log_date(logs)
    start = min(today - timedelta(days=55), first) if first is not None else today - timedelta(days=55)
    if first is not None and first > today:
        first = None
    t = _daily_tables(logs, start, today)
    days = sorted(t["balls"])
    bv = [t["balls"][d] for d in days]
    last7 = days[-7:]
    b7 = [t["balls"][d] for d in last7]
    flags7 = [x > 0 for x in b7]
    balls_7d = sum(b7)
    balls_28d = sum(bv[-28:])
    bowled_days = [d for d in days if t["balls"][d] > 0]
    spells7 = [v for d in last7 for v in (t["spell_match"][d], t["spell_train"][d]) if v is not None]
    longest_spell = max(spells7) if spells7 else None
    pain_recent = any(t["pain"][d] for d in last7) or _pain_after(logs, today)
    history_days = (today - first).days + 1 if first is not None else 0
    sore7 = [t["sore"][d] for d in last7 if t["sore"][d] is not None]

    counts = {
        "balls_7d": balls_7d,
        "overs_7d": _ov(balls_7d),
        "bowling_days_7d": sum(flags7),
        "rest_days_7d": 7 - sum(flags7),
        "consecutive_day_pairs_7d": _consecutive_pairs(flags7),
        "longest_consecutive_days_7d": _longest_run(flags7),
        "max_day_balls_7d": max(b7) if b7 else 0,
        "max_day_overs_7d": _ov(max(b7) if b7 else 0),
        "longest_spell_balls_7d": longest_spell,
        "longest_spell_overs_7d": _ov(longest_spell) if longest_spell is not None else None,
        "balls_28d": balls_28d,
        "overs_28d": _ov(balls_28d),
        "days_since_last_bowled": (today - bowled_days[-1]).days if bowled_days else None,
        "days_of_history": history_days,
        "max_lumbar_soreness_7d": max(sore7) if sore7 else None,
        "spells_7d": sum(v for d in last7 if (v := t["spells"][d]) is not None) if any(t["spells"][d] is not None for d in last7) else None,
        "light_balls_7d": sum(t["light"][d] for d in last7),
    }

    rules: List[Dict[str, Any]] = []
    weekly_band: Optional[Dict[str, Any]] = None
    rest_plan: Optional[Dict[str, Any]] = None
    return_template: Optional[Dict[str, Any]] = None
    ca_notes: List[str] = []
    week_flag = "unknown"
    week_note = ADULT_NOTE

    if band != "adult":
        sp, dy = ECB_2025_SPELL_DAY_OVERS[band]
        tlo, thi = ECB_WEEKLY_TARGET_OVERS[band]
        wmax = ECB_WEEKLY_MAX_OVERS[band]
        r0, r1 = ECB_REST_DAY_OVERS[band]
        ov7 = balls_7d / 6.0

        # ECB Regulations 2025: spell and day caps.
        rules.append(_rule(
            "ecb_spell", ECB_REGS_2025, "Longest spell (last 7 days)", f"At most {sp} overs a spell, then rest for the same number of overs from the same end",
            f"{counts['longest_spell_overs_7d']} overs" if longest_spell is not None else "Spell length not logged",
            "not_logged" if longest_spell is None else ("over" if longest_spell > sp * 6 else "within"),
        ))
        rules.append(_rule(
            "ecb_day", ECB_REGS_2025, "Most overs in one day (last 7 days)", f"At most {dy} overs a day",
            f"{counts['max_day_overs_7d']} overs", "over" if counts["max_day_balls_7d"] > dy * 6 else "within",
        ))
        # ECB Guidelines: weekly band.
        if ov7 < tlo:
            wb_status, wb_text = "below", "Below the suggested band"
        elif ov7 <= thi:
            wb_status, wb_text = "within", "Within the suggested band"
        elif ov7 <= wmax:
            wb_status, wb_text = "above_target", "Above the target band, not over the weekly maximum"
        else:
            wb_status, wb_text = "over_max", "Over the weekly maximum"
        nxt = ECB_HIGH_WEEK_NEXT_WEEK_OVERS[band]
        wb_note = {
            "below": "The England and Wales Cricket Board (ECB) expects a protective effect within the band; bowling much less than this can also raise risk.",
            "within": "",
            "above_target": f"England and Wales Cricket Board (ECB): after a week of {thi} to {wmax} overs, bowl {nxt[0]} to {nxt[1]} overs the following week.",
            "over_max": f"England and Wales Cricket Board (ECB): more than {wmax} overs in a week is a breach. Take {ECB_BREACH_REST_DAYS} consecutive days of bowling rest, starting within {ECB_BREACH_REST_START_WITHIN_DAYS} days.",
        }[wb_status]
        weekly_band = {"target_overs": [tlo, thi], "max_overs": wmax, "overs_7d": counts["overs_7d"], "status": wb_status, "label_plain": wb_text, "note": wb_note}
        rules.append(_rule(
            "ecb_week", ECB_GUIDELINES, "Overs in the last 7 days", f"Target {tlo} to {thi} overs; more than {wmax} is a breach",
            f"{counts['overs_7d']} overs", {"below": "below", "within": "within", "above_target": "above", "over_max": "over"}[wb_status], wb_note,
        ))
        week_flag = {"below": "under", "within": "within", "above_target": "over", "over_max": "over"}[wb_status]
        week_note = f"{counts['overs_7d']} overs in 7 days: {wb_text.lower()}; the England and Wales Cricket Board (ECB) band is {tlo} to {thi}."

        # ECB Guidelines: bowling days and consecutive days.
        pairs = counts["consecutive_day_pairs_7d"]
        rules.append(_rule(
            "ecb_days", ECB_GUIDELINES, "Bowling days in the last 7", f"At most {ECB_MAX_BOWLING_DAYS_IN_7} days, with only {ECB_MAX_CONSECUTIVE_DAY_PAIRS_IN_7} pair of back-to-back days",
            f"{counts['bowling_days_7d']} days, {pairs} back-to-back pair{'s' if pairs != 1 else ''}",
            "over" if (counts["bowling_days_7d"] > ECB_MAX_BOWLING_DAYS_IN_7 or pairs > ECB_MAX_CONSECUTIVE_DAY_PAIRS_IN_7) else "within",
        ))

        # ECB Guidelines: rest days after each bowling day (checked over the last 14 days).
        def _rest_needed(overs: float) -> int:
            return 0 if overs < r0 else (1 if overs <= r1 else 2)

        violations: List[str] = []
        window = days[-14:]
        for i, d in enumerate(window):
            n = t["balls"][d]
            if n <= 0:
                continue
            need = _rest_needed(n / 6.0)
            for k in range(1, need + 1):
                d2 = d + timedelta(days=k)
                if d2 <= today and t["balls"].get(d2, 0) > 0:
                    violations.append(f"Bowled on {d2.isoformat()} within {need} rest day{'s' if need > 1 else ''} after {_ov(n)} overs on {d.isoformat()}")
                    break
        if bowled_days:
            last_d = bowled_days[-1]
            last_need = _rest_needed(t["balls"][last_d] / 6.0)
            next_ok = last_d + timedelta(days=last_need + 1)
            rest_plan = {
                "last_bowled": last_d.isoformat(),
                "last_day_overs": _ov(t["balls"][last_d]),
                "rest_days_needed": last_need,
                "next_bowling_day": max(next_ok, today).isoformat() if next_ok > today else today.isoformat(),
                "table_overs": {"none_below": r0, "one_up_to": r1, "two_above": r1},
            }
        rules.append(_rule(
            "ecb_rest", ECB_GUIDELINES, "Rest days after bowling (last 14 days)",
            f"No rest needed below {r0} overs; 1 day after {r0} to {r1} overs; 2 days after more than {r1} overs",
            f"{len(violations)} missed rest day{'s' if len(violations) != 1 else ''}" if violations else "All rest days taken",
            "over" if violations else "within", "; ".join(violations[:3]),
        ))

        # ECB Guidelines: breach rule (rolling 7-day overs above the maximum in the last 14 days). A breach is a run
        # of consecutive days over the maximum; the rest rule applies to the latest run, counted from its first day.
        breach_day: Optional[date] = None
        over = [j for j in range(max(6, len(days) - 14), len(days)) if sum(bv[j - 6 : j + 1]) > wmax * 6]
        if over:
            j = over[-1]
            while j - 1 in over:
                j -= 1
            breach_day = days[j]
        if breach_day is not None:
            deadline = breach_day + timedelta(days=ECB_BREACH_REST_START_WITHIN_DAYS)
            rested = False
            run = 0
            d = breach_day + timedelta(days=1)
            while d <= min(today, deadline + timedelta(days=ECB_BREACH_REST_DAYS - 1)):
                run = run + 1 if t["balls"].get(d, 0) == 0 else 0
                if run >= ECB_BREACH_REST_DAYS:
                    rested = True
                    break
                d += timedelta(days=1)
            status = "within" if rested else ("over" if today > deadline else "due")
            rules.append(_rule(
                "ecb_breach", ECB_GUIDELINES, "Weekly maximum breach",
                f"After more than {wmax} overs in 7 days: {ECB_BREACH_REST_DAYS} consecutive rest days starting within {ECB_BREACH_REST_START_WITHIN_DAYS} days",
                f"Breach on {breach_day.isoformat()}; " + ("rest taken" if rested else f"rest to start by {deadline.isoformat()}"),
                status,
            ))

        # ECB Guidelines: a 50% week every 4 to 5 weeks. Only whole weeks on or after the first log count: days
        # before it are not known to be rest.
        if history_days >= 28:
            lim = ECB_LIGHT_WEEK_FRACTION * thi
            i_first = days.index(first) if first is not None else len(bv)
            blocks = [
                sum(bv[len(bv) - 7 * (k + 1) : len(bv) - 7 * k]) / 6.0
                for k in range(ECB_LIGHT_WEEK_EVERY_WEEKS[1])
                if len(bv) - 7 * (k + 1) >= i_first
            ]
            had_light = any(b <= lim for b in blocks)
            rules.append(_rule(
                "ecb_light_week", ECB_GUIDELINES, "Light week in the last 5 weeks",
                f"Every 4 to 5 weeks, a week at 50% of target (at most {round(lim, 1)} overs)",
                "Yes" if had_light else f"None: weekly overs {', '.join(str(round(b, 1)) for b in reversed(blocks))}",
                "within" if had_light else "due",
            ))
        else:
            rules.append(_rule(
                "ecb_light_week", ECB_GUIDELINES, "Light week in the last 5 weeks",
                "Every 4 to 5 weeks, a week at 50% of target overs", "Needs 4 weeks of logs", "not_logged",
            ))

        # ECB Ready to Bowl: return after a break of 2 weeks or more.
        tmpl = ECB_READY_TO_BOWL_OVERS[band]
        gap_end: Optional[date] = None
        gap_len = 0
        run = 0
        for d in days:
            if t["balls"][d] == 0:
                run += 1
            else:
                if run >= 14:
                    gap_end, gap_len = d, run
                run = 0
        current: Optional[Dict[str, Any]] = None
        if gap_end is not None and first is not None and gap_end - timedelta(days=gap_len) >= first:
            weeks_off = gap_len // 7
            start_row = {7: 0, 6: 1, 5: 2, 4: 3, 3: 4, 2: 5}.get(min(weeks_off, 7), 0)
            week_no = (today - gap_end).days // 7
            row = start_row + week_no
            if row < len(tmpl):
                lo_r, hi_r = tmpl[row]
                current = {"break_weeks": weeks_off, "returned_on": gap_end.isoformat(), "week_of_return": week_no + 1,
                           "suggested_overs": [lo_r, hi_r], "overs_7d": counts["overs_7d"]}
        return_template = {
            "source": _src(ECB_GUIDELINES),
            "how_to_use": "After a break of 2 weeks or more, start at the row for your break length and move down one row each week (overs per week, over 2 to 3 days).",
            "rows": [{"break": ECB_READY_TO_BOWL_ROWS[i], "overs": list(r)} for i, r in enumerate(tmpl)],
            "current": current,
        }

        # Cricket Australia 2026.
        csp, cdy = CA_2026_MATCH_SPELL_DAY_OVERS[band]
        match_spells = [t["spell_match"][d] for d in last7 if t["spell_match"][d] is not None]
        match_days = [t["match_balls"][d] for d in last7 if t["match_balls"][d] > 0]
        rules.append(_rule(
            "ca_match_spell", CA_GUIDELINES_2026, "Longest match spell (last 7 days)", f"At most {csp} overs a spell in matches",
            f"{_ov(max(match_spells))} overs" if match_spells else "No match spell logged",
            "not_logged" if not match_spells else ("over" if max(match_spells) > csp * 6 else "within"),
        ))
        rules.append(_rule(
            "ca_match_day", CA_GUIDELINES_2026, "Most match overs in a day (last 7 days)", f"At most {cdy} overs a day in matches",
            f"{_ov(max(match_days))} overs" if match_days else "No match logged",
            "not_logged" if not match_days else ("over" if max(match_days) > cdy * 6 else "within"),
        ))
        if band in CA_2026_TRAINING_RULES:
            mx_days, mx_run, mx_spell = CA_2026_TRAINING_RULES[band]
            run_now = counts["longest_consecutive_days_7d"]
            rules.append(_rule(
                "ca_training_days", CA_GUIDELINES_2026, "Bowling days this week",
                f"At most {mx_days} bowling days a week and " + ("a day off after every bowling day" if mx_run == 1 else f"at most {mx_run} days in a row"),
                f"{counts['bowling_days_7d']} days, longest run {run_now} day{'s' if run_now != 1 else ''}",
                "over" if (counts["bowling_days_7d"] > mx_days or run_now > mx_run) else "within",
            ))
            train_spells = [t["spell_train"][d] for d in last7 if t["spell_train"][d] is not None]
            rules.append(_rule(
                "ca_training_spell", CA_GUIDELINES_2026, "Longest training spell (last 7 days)", f"At most {mx_spell} overs a spell at training",
                f"{_ov(max(train_spells))} overs" if train_spells else "Training spell length not logged",
                "not_logged" if not train_spells else ("over" if max(train_spells) > mx_spell * 6 else "within"),
            ))
            ca_notes.append(f"Pre-season: build up gradually over {CA_2026_PRESEASON_BUILD_WEEKS[band]} weeks.")
        ca_notes.extend(CA_2026_RECOVERY_NOTES)
        ca_notes.append(
            "Age groups: the England and Wales Cricket Board (ECB) counts age in years (for example 12 and 13); Cricket Australia uses under-age groups. "
            "This app uses the Cricket Australia group with the same label, so the two can differ by a year."
        )

    alerts: List[Dict[str, Any]] = []
    if pain_recent:
        alerts.append({"kind": "pain_reported", "severity": "alert", "title": "Pain when bowling reported", "body_plain": PAIN_REFERRAL_TEXT,
                       "source": "Cricket Australia Junior Pace Bowling Guidelines 2026; England and Wales Cricket Board (ECB) Recreational Cricket Safety Guidelines"})
    for r in rules:
        if r["status"] in ("over", "due"):
            alerts.append({"kind": r["id"], "severity": "alert" if r["status"] == "over" else "info", "title": f"{r['label_plain']}: {r['current_text']}",
                           "body_plain": r["note"] or r["limit_text"], "source": r["source"]["document"]})

    counts_sentence = f"{counts['balls_7d']} balls ({counts['overs_7d']} overs) on {counts['bowling_days_7d']} day{'s' if counts['bowling_days_7d'] != 1 else ''} in the last 7 days."
    if pain_recent:
        daily_loop = PAIN_REFERRAL_TEXT
    elif band == "adult":
        daily_loop = counts_sentence
    else:
        extra = weekly_band["label_plain"].lower() if weekly_band else ""
        if rest_plan and rest_plan["rest_days_needed"] > 0 and rest_plan["next_bowling_day"] > today.isoformat():
            extra += f"; next bowling day by the England and Wales Cricket Board (ECB) rest table: {rest_plan['next_bowling_day']}"
        daily_loop = f"{counts_sentence} That is {extra}."

    acwr = _acwr(bv, days, first, today)

    return {
        # Plain counts first.
        "as_of": today.isoformat(),
        "deliveries_last_7d": balls_7d,
        "days_bowled_7d": counts["bowling_days_7d"],
        "deliveries_last_28d": balls_28d,
        "counts": counts,
        # Age band and rules.
        "age_band": declared,
        "age_band_label": AGE_BAND_LABELS[declared],
        "effective_age_band": band,
        "effective_age_band_label": AGE_BAND_LABELS[band],
        "growth_spurt": growth,
        "growth_spurt_note": (
            "Growth spurt flagged: the England and Wales Cricket Board (ECB) guidelines for the age group below are used." if growth and declared != band
            else ("Growth spurt flagged; already the youngest age group." if growth and declared == band and band != "adult" else None)
        ),
        "max_days_per_week": ECB_MAX_BOWLING_DAYS_IN_7 if band != "adult" else None,
        "weekly_band": weekly_band,
        "week_status": week_flag,
        "week_note": week_note,
        "rules": rules,
        "rest_plan": rest_plan,
        "return_template": return_template,
        "ca_notes": ca_notes,
        "adult_note": ADULT_NOTE if band == "adult" else None,
        "research_anchors": [dict(a) for a in ADULT_RESEARCH_ANCHORS] if band == "adult" else [],
        "guidance": (workload_guidance(None if band == "adult" else _representative_age(band), balls_7d) or WorkloadGuidance(
            age_band=AGE_BAND_LABELS["adult"], governing_body_source="No governing-body adult limits exist", status_note=ADULT_NOTE
        )).model_dump(),
        # Pain stop.
        "pain_reported": pain_recent,
        "nudges_suppressed": pain_recent,
        "referral_text": PAIN_REFERRAL_TEXT if pain_recent else None,
        "alerts": alerts,
        "daily_loop_summary": daily_loop,
        "daily_series_28d": [
            {
                "date": d.isoformat(),
                "balls": t["balls"][d],
                "overs": _ov(t["balls"][d]),
                "rpe": t["rpe"][d],
                "soreness_lumbar": t["sore"][d],
                "pain_when_bowling": t["pain"][d],
                "session_types": t["types"][d],
            }
            for d in days[-28:]
        ],
        # ACWR last.
        "acwr_summary": acwr,
        "medical_disclaimer": WORKLOAD_DISCLAIMER,
    }


def _representative_age(band: str) -> int:
    return {"u11": 11, "u13": 13, "u15": 15, "u17": 17, "u19": 19}[band]


def _acwr(bv: List[int], days: List[date], first: Optional[date], today: date) -> Dict[str, Any]:
    history = (today - first).days + 1 if first is not None else 0
    base: Dict[str, Any] = {
        "available": False,
        "days_of_history": history,
        "acute_7d": None,
        "chronic_coupled_wk": None,
        "chronic_uncoupled_wk": None,
        "acwr_coupled": None,
        "acwr_uncoupled": None,
        "acwr_ewma": None,
        "zone": "insufficient_history" if history > 0 else "no_data",
        "zone_label_plain": (
            f"Shown after {ACWR_MIN_HISTORY_DAYS} days of logs ({history} so far)" if history > 0 else "No workload logged"
        ),
        "attribution": ACWR_ATTRIBUTION,
        "caveat_plain": ACWR_CAVEAT,
        "sources": ACWR_SOURCES,
    }
    if first is None or history < ACWR_MIN_HISTORY_DAYS:
        return base
    i0 = days.index(first)
    series = [float(x) for x in bv[i0:]]
    # Williams et al. (2017) EWMA, lambda = 2/(N+1) with N = 7 and 28, initialised with the day-1 load (N26).
    lam_a, lam_c = 2.0 / 8.0, 2.0 / 29.0
    ew_a = ew_c = series[0]
    for x in series[1:]:
        ew_a = lam_a * x + (1.0 - lam_a) * ew_a
        ew_c = lam_c * x + (1.0 - lam_c) * ew_c
    acute = sum(series[-7:])
    chronic_coupled = sum(series[-28:]) / 4.0
    prev21 = series[-28:-7]
    chronic_unc = sum(prev21) / 3.0
    r_c = round(acute / chronic_coupled, 2) if chronic_coupled > 0 else None
    r_u = round(acute / chronic_unc, 2) if chronic_unc > 0 else None
    r_e = round(ew_a / ew_c, 2) if ew_c > 0 else None
    primary = r_e if r_e is not None else r_c
    if primary is None:
        zone, label = "no_chronic_load", "No bowling in the chronic window, so no ratio"
    elif primary < 0.8:
        zone, label = "below_0_8", "Below 0.8: this week lighter than your recent average"
    elif primary <= 1.3:
        zone, label = "0_8_to_1_3", "0.8 to 1.3: this week similar to your recent average"
    elif primary <= 1.5:
        zone, label = "1_3_to_1_5", "1.3 to 1.5: this week heavier than your recent average"
    else:
        zone, label = "above_1_5", "Above 1.5: this week much heavier than your recent average"
    base.update({
        "available": True,
        "acute_7d": int(acute),
        "chronic_coupled_wk": round(chronic_coupled, 1),
        "chronic_uncoupled_wk": round(chronic_unc, 1),
        "acwr_coupled": r_c,
        "acwr_uncoupled": r_u,
        "acwr_ewma": r_e,
        "zone": zone,
        "zone_label_plain": label,
    })
    return base


def week_status(bowler: Dict[str, Any], logs: List[Dict[str, Any]], ref_date: Optional[date] = None) -> Dict[str, Any]:
    """Squad-row summary: balls and bowling days in the last 7 days against the ECB weekly band."""
    a = compute_bowler_workload_analytics(bowler, logs, ref_date=ref_date)
    note = a["week_note"]
    if a["pain_reported"]:
        note = "Pain reported: " + PAIN_REFERRAL_TEXT
    return {
        "balls": a["deliveries_last_7d"],
        "bowling_days": a["days_bowled_7d"],
        "status": a["week_status"],
        "note": note,
    }
