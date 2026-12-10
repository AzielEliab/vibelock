"""Held-out benchmark for audio-only forensic heuristic thresholds.

The labeled set is synthetic cartoon speech from ``vibelock.synth``, the
same cartoons after capture-chain degradation, and constructed attacks.
It is not a human corpus and not a public speech dataset.

Train and held-out membership is an index rule applied before scoring.
One score cutoff is fit on the train split only. False positives, false
negatives, and Wilson 95% intervals are reported on the held-out split.
That cutoff is not written back into ``vibelock.forensic``.

Production thresholds stay uncalibrated. This module does not report an
accuracy figure.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from scipy import signal

from vibelock.forensic import (
    CALIBRATION_STATUS,
    FORENSIC_CHECK_NAMES,
    FORENSIC_REASON_CODES,
    FORENSIC_THRESHOLDS,
    THRESHOLD_CALIBRATION_NOTE,
    forensic_checks,
)
from vibelock.synth import formant_family, glottal_source, make_pair, vocal_tract

DATASET_NAME = "vibelock-synth-cartoon-sec070"
DATASET_LIMITATION = (
    "Labeled synthetic cartoons from vibelock.synth, plus capture degradations "
    "and constructed attacks. Not a human recording corpus, not a public speech "
    "dataset, and not independent of this project's generative assumptions. "
    "Held-out false-positive and false-negative rates, with Wilson 95% intervals, "
    "are measurements on this split only. They are not a human-speech accuracy."
)
WILSON_Z = 1.959963984540054

DEGRADE_KINDS = ("noise", "bandlimit", "clip", "dropout")
ATTACK_KINDS = ("vocoder", "phase_scramble", "zero_phase", "splice", "unstable_formants")
LABELS = ("genuine", "degraded", "synthetic")


@dataclass(frozen=True)
class BenchmarkSpec:
    """Sizes and the split rule. Membership does not depend on scores."""

    n_genuine: int = 8
    n_per_degrade: int = 2
    n_per_attack: int = 2
    duration_s: float = 0.65
    sr: int = 16000
    seed: int = 70070
    split_modulus: int = 2
    split_held_out_residue: int = 0

    def validate(self) -> None:
        if self.n_genuine < 2 or self.n_per_degrade < 2 or self.n_per_attack < 2:
            raise ValueError(
                "each series needs at least 2 items so train and held-out both get one"
            )
        if self.split_modulus < 2:
            raise ValueError("split_modulus must be >= 2")
        if not 0 <= self.split_held_out_residue < self.split_modulus:
            raise ValueError("split residue out of range")
        if self.duration_s <= 0 or self.sr < 8000:
            raise ValueError("duration and sample rate are too small")


# Contract split used by tests and by the default command.
QUICK_SPEC = BenchmarkSpec()
# Same generator and split rule, more items. Still synthetic. Still not an accuracy.
FULL_SPEC = BenchmarkSpec(
    n_genuine=16,
    n_per_degrade=4,
    n_per_attack=4,
    duration_s=0.8,
    seed=70070,
)


def item_seed(spec: BenchmarkSpec, series: str, index: int) -> int:
    """Stable seed. Not Python's salted hash, so the set does not move between processes."""
    acc = int(spec.seed) % 2_147_483_647
    for ch in series:
        acc = (acc * 131 + ord(ch)) % 2_147_483_647
    return int((acc + int(index) * 10007) % 2_147_483_647)


def split_for(index: int, spec: BenchmarkSpec) -> str:
    if index % spec.split_modulus == spec.split_held_out_residue:
        return "held_out"
    return "train"


def wilson_ci(k: int, n: int, z: float = WILSON_Z) -> dict[str, float | str]:
    """Wilson score interval for k events in n trials."""
    if n <= 0:
        raise ValueError("wilson_ci needs n > 0")
    k = int(k)
    n = int(n)
    if k < 0 or k > n:
        raise ValueError("k out of range")
    phat = k / n
    z2 = z * z
    denom = 1.0 + z2 / n
    center = (phat + z2 / (2.0 * n)) / denom
    margin = z * math.sqrt((phat * (1.0 - phat) / n) + z2 / (4.0 * n * n)) / denom
    return {
        "low": max(0.0, center - margin),
        "high": min(1.0, center + margin),
        "method": "wilson",
        "level": 0.95,
    }


def proportion_report(k: int, n: int) -> dict[str, object]:
    k = int(k)
    n = int(n)
    if n <= 0:
        return {"count": k, "n": 0, "rate": None, "ci95": None}
    return {"count": k, "n": n, "rate": k / n, "ci95": wilson_ci(k, n)}


def _peak(y: np.ndarray) -> np.ndarray:
    y = np.asarray(y, dtype=np.float64)
    return (y / (np.max(np.abs(y)) + 1e-12)).astype(np.float64)


def genuine_audio(duration_s: float, sr: int, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    f0 = float(rng.uniform(85.0, 240.0))
    formants = formant_family(rng)
    pair = make_pair(
        duration_s=duration_s,
        sr=sr,
        f0=f0,
        formants=formants,
        bone_cutoff_hz=float(rng.uniform(800.0, 1600.0)),
        air_delay_s=float(rng.uniform(0.001, 0.006)),
        noise_db=float(rng.uniform(-42.0, -28.0)),
        seed=int(seed) + 1,
    )
    return np.asarray(pair.audio, dtype=np.float64)


def _degrade_noise(x: np.ndarray, sr: int, rng: np.random.Generator) -> np.ndarray:
    del sr
    snr_db = float(rng.uniform(6.0, 16.0))
    sig = float(np.sqrt(np.mean(x * x) + 1e-12))
    noise = rng.normal(0.0, 1.0, size=x.size)
    nsig = float(np.sqrt(np.mean(noise * noise) + 1e-12))
    amp = sig / (nsig * (10.0 ** (snr_db / 20.0)))
    return _peak(x + amp * noise)


def _degrade_bandlimit(x: np.ndarray, sr: int, rng: np.random.Generator) -> np.ndarray:
    lo = float(rng.uniform(250.0, 400.0))
    hi = float(rng.uniform(3000.0, 3600.0))
    nyq = 0.5 * sr
    sos = signal.butter(4, [lo / nyq, hi / nyq], btype="band", output="sos")
    return _peak(signal.sosfilt(sos, x))


def _degrade_clip(x: np.ndarray, sr: int, rng: np.random.Generator) -> np.ndarray:
    del sr
    level = float(rng.uniform(0.18, 0.45))
    return _peak(np.clip(x, -level, level))


def _degrade_dropout(x: np.ndarray, sr: int, rng: np.random.Generator) -> np.ndarray:
    y = np.array(x, dtype=np.float64, copy=True)
    width = int(round(float(rng.uniform(0.02, 0.05)) * sr))
    width = max(1, min(width, max(1, y.size // 5)))
    lo = y.size // 5
    hi = max(lo + 1, y.size - width)
    start = int(rng.integers(lo, hi))
    y[start : start + width] *= float(rng.uniform(0.0, 0.05))
    return _peak(y)


def _attack_vocoder(x: np.ndarray, sr: int, rng: np.random.Generator) -> np.ndarray:
    hop_hz = float(rng.uniform(70.0, 180.0))
    duty = float(rng.uniform(0.35, 0.70))
    depth = float(rng.uniform(0.35, 0.85))
    t = np.arange(x.size, dtype=np.float64) / float(sr)
    gate = (np.mod(t * hop_hz, 1.0) < duty).astype(np.float64)
    gain = (1.0 - depth) + depth * gate
    return _peak(x * gain)


def _attack_phase_scramble(x: np.ndarray, sr: int, rng: np.random.Generator) -> np.ndarray:
    y = np.array(x, dtype=np.float64, copy=True)
    hop = max(4, int(round(float(rng.uniform(0.004, 0.012)) * sr)))
    prob = float(rng.uniform(0.45, 0.85))
    for i in range(0, y.size, hop):
        if float(rng.random()) < prob:
            y[i : i + hop] *= -1.0
    return _peak(y)


def _attack_zero_phase(x: np.ndarray, sr: int, rng: np.random.Generator) -> np.ndarray:
    nper = int(rng.choice(np.array([256, 512, 1024])))
    nover = nper // 2
    _f, _t, zxx = signal.stft(x, fs=sr, nperseg=nper, noverlap=nover)
    _t, y = signal.istft(np.abs(zxx), fs=sr, nperseg=nper, noverlap=nover)
    out = np.zeros(x.size, dtype=np.float64)
    n = min(x.size, int(np.asarray(y).size))
    out[:n] = np.real(np.asarray(y)[:n])
    return _peak(out)


def _attack_splice(duration_s: float, sr: int, rng: np.random.Generator, seed: int) -> np.ndarray:
    n = max(256, int(round(duration_s * sr)))
    left = genuine_audio(duration_s, sr, seed + 3)
    right = genuine_audio(duration_s, sr, seed + 29) * float(rng.uniform(0.25, 0.60))
    mid = n // 2
    y = np.concatenate([left[:mid], right[: n - mid]])
    if y.size < n:
        y = np.pad(y, (0, n - y.size))
    return _peak(y[:n])


def _attack_unstable(duration_s: float, sr: int, rng: np.random.Generator) -> np.ndarray:
    hop = int(round(float(rng.uniform(0.015, 0.035)) * sr))
    hop = max(8, hop)
    n = max(hop, int(round(duration_s * sr)))
    chunks: list[np.ndarray] = []
    pos = 0
    while pos < n:
        f0 = float(rng.uniform(85.0, 250.0))
        f1 = float(rng.uniform(280.0, 950.0))
        f2 = float(rng.uniform(1000.0, 2300.0))
        f3 = float(rng.uniform(2300.0, 3500.0))
        if f2 < f1 + 180.0:
            f2 = f1 + 200.0
        if f3 < f2 + 180.0:
            f3 = f2 + 220.0
        src = glottal_source(hop + 32, sr, f0=f0, rng=rng)
        chunk = vocal_tract(src, sr, ((f1, 70.0), (f2, 100.0), (f3, 140.0)))
        chunks.append(np.asarray(chunk[:hop], dtype=np.float64))
        pos += hop
    return _peak(np.concatenate(chunks)[:n])


def _waveform_for(spec: BenchmarkSpec, label: str, subtype: str, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    if label == "genuine":
        return genuine_audio(spec.duration_s, spec.sr, seed)
    if label == "degraded":
        base = genuine_audio(spec.duration_s, spec.sr, seed)
        if subtype == "noise":
            return _degrade_noise(base, spec.sr, rng)
        if subtype == "bandlimit":
            return _degrade_bandlimit(base, spec.sr, rng)
        if subtype == "clip":
            return _degrade_clip(base, spec.sr, rng)
        if subtype == "dropout":
            return _degrade_dropout(base, spec.sr, rng)
        raise ValueError(f"unknown degradation {subtype}")
    if label == "synthetic":
        if subtype == "splice":
            return _attack_splice(spec.duration_s, spec.sr, rng, seed)
        if subtype == "unstable_formants":
            return _attack_unstable(spec.duration_s, spec.sr, rng)
        base = genuine_audio(spec.duration_s, spec.sr, seed)
        if subtype == "vocoder":
            return _attack_vocoder(base, spec.sr, rng)
        if subtype == "phase_scramble":
            return _attack_phase_scramble(base, spec.sr, rng)
        if subtype == "zero_phase":
            return _attack_zero_phase(base, spec.sr, rng)
        raise ValueError(f"unknown attack {subtype}")
    raise ValueError(f"unknown label {label}")


def build_labeled_set(spec: BenchmarkSpec) -> list[dict[str, object]]:
    """Construct labeled waveforms. Split is assigned here, before any score."""
    spec.validate()
    items: list[dict[str, object]] = []

    def add(label: str, subtype: str, index: int) -> None:
        series = f"{label}-{subtype}"
        seed = item_seed(spec, series, index)
        audio = _waveform_for(spec, label, subtype, seed)
        items.append(
            {
                "item_id": f"{label}-{subtype}-{index}",
                "index": int(index),
                "label": label,
                "subtype": subtype,
                "split": split_for(index, spec),
                "sr": int(spec.sr),
                "seed": int(seed),
                "audio": np.asarray(audio, dtype=np.float64),
            }
        )

    for i in range(spec.n_genuine):
        add("genuine", "none", i)
    for kind in DEGRADE_KINDS:
        for i in range(spec.n_per_degrade):
            add("degraded", kind, i)
    for kind in ATTACK_KINDS:
        for i in range(spec.n_per_attack):
            add("synthetic", kind, i)
    return items


def score_waveform(audio: np.ndarray, sr: int) -> dict[str, object]:
    """Mean of the six forensic subscores, plus reason codes. No pitch checks."""
    checks = forensic_checks(audio, sr)
    names = tuple(c.name for c in checks)
    if names != FORENSIC_CHECK_NAMES:
        raise RuntimeError(f"forensic check names changed: {names}")
    codes = [c.reason_code for c in checks if c.reason_code]
    unknown = [code for code in codes if code not in FORENSIC_REASON_CODES]
    if unknown:
        raise RuntimeError(f"unexpected forensic reason codes: {unknown}")
    score = float(np.mean([float(c.score) for c in checks]))
    return {
        "score": score,
        "reason_codes": codes,
        "flagged_by_reason_code": bool(codes),
    }


def count_errors(rows: list[dict[str, object]], flags: list[bool]) -> dict[str, object]:
    """False positives are flagged non-attacks. False negatives are missed attacks."""
    if len(rows) != len(flags):
        raise ValueError("flags must align with rows")
    positives = [row["label"] == "synthetic" for row in rows]
    tp = sum(flag and pos for flag, pos in zip(flags, positives))
    fp = sum(flag and not pos for flag, pos in zip(flags, positives))
    tn = sum((not flag) and (not pos) for flag, pos in zip(flags, positives))
    fn = sum((not flag) and pos for flag, pos in zip(flags, positives))
    by_label: dict[str, object] = {}
    for label in LABELS:
        idx = [i for i, row in enumerate(rows) if row["label"] == label]
        if label == "synthetic":
            misses = sum(1 for i in idx if not flags[i])
            by_label[label] = {
                "n": len(idx),
                "false_negatives": proportion_report(misses, len(idx)),
                "false_positives": None,
            }
        else:
            hits = sum(1 for i in idx if flags[i])
            by_label[label] = {
                "n": len(idx),
                "false_positives": proportion_report(hits, len(idx)),
                "false_negatives": None,
            }
    by_attack: dict[str, object] = {}
    attacks = sorted({str(row["subtype"]) for row in rows if row["label"] == "synthetic"})
    for attack in attacks:
        idx = [
            i
            for i, row in enumerate(rows)
            if row["label"] == "synthetic" and row["subtype"] == attack
        ]
        misses = sum(1 for i in idx if not flags[i])
        by_attack[attack] = {
            "n": len(idx),
            "false_negatives": proportion_report(misses, len(idx)),
        }
    return {
        "n": len(rows),
        "n_negative": fp + tn,
        "n_positive": fn + tp,
        "false_positives": fp,
        "false_negatives": fn,
        "true_positives": tp,
        "true_negatives": tn,
        "false_positive_rate": proportion_report(fp, fp + tn),
        "false_negative_rate": proportion_report(fn, fn + tp),
        "by_label": by_label,
        "by_attack": by_attack,
        "negative_class": "genuine and degraded",
        "positive_class": "synthetic",
    }


def select_threshold(rows: list[dict[str, object]]) -> dict[str, object]:
    """Fit a score cutoff on ``rows`` only.

    Low mean forensic subscore flags an attack (``score < threshold``).
    The caller must pass the train split and nothing else.
    """
    base: dict[str, object] = {
        "rule": "flag if mean forensic subscore < threshold",
        "fit_on": "train",
        "installed_in_product": False,
        "calibration": "fit_on_synthetic_train_split_not_installed",
        "score": (
            "unweighted mean of spectral, phase_continuity, formant, decay, temporal, buzz"
        ),
        "selection": (
            "Maximize Youden J = TPR - FPR on the rows passed in (the train split). "
            "Tie-break: lower false-positive rate, then the cutoff closer to 0.5."
        ),
    }
    positives = [row for row in rows if row["label"] == "synthetic"]
    negatives = [row for row in rows if row["label"] != "synthetic"]
    if not positives or not negatives:
        base["threshold"] = None
        base["reason"] = "split missing a class"
        return base
    best_key: tuple[float, float, float] | None = None
    best_t: float | None = None
    best_youden = 0.0
    best_stats: dict[str, object] | None = None
    for step in range(1, 100):
        threshold = step / 100.0
        flags = [float(row["score"]) < threshold for row in rows]
        stats = count_errors(rows, flags)
        fpr = float(stats["false_positive_rate"]["rate"])  # type: ignore[index]
        fnr = float(stats["false_negative_rate"]["rate"])  # type: ignore[index]
        youden = (1.0 - fnr) - fpr
        key = (youden, -fpr, -abs(threshold - 0.5))
        if best_key is None or key > best_key:
            best_key = key
            best_t = threshold
            best_youden = youden
            best_stats = stats
    base["threshold"] = best_t
    base["youden_j_train"] = best_youden
    base["train"] = best_stats
    return base


def _code_firing(rows: list[dict[str, object]]) -> dict[str, object]:
    table: dict[str, object] = {}
    for code in sorted(FORENSIC_REASON_CODES):
        per_label: dict[str, object] = {}
        for label in LABELS:
            subset = [row for row in rows if row["label"] == label]
            fires = sum(1 for row in subset if code in row["reason_codes"])
            per_label[label] = proportion_report(fires, len(subset))
        table[code] = {"calibration": CALIBRATION_STATUS, "by_label": per_label}
    return table


def _public_item(row: dict[str, object]) -> dict[str, object]:
    return {
        "item_id": row["item_id"],
        "index": row["index"],
        "label": row["label"],
        "subtype": row["subtype"],
        "split": row["split"],
        "seed": row["seed"],
        "score": row["score"],
        "reason_codes": list(row["reason_codes"]),  # type: ignore[arg-type]
        "flagged_by_reason_code": row["flagged_by_reason_code"],
    }


def run_benchmark(spec: BenchmarkSpec | None = None) -> dict[str, object]:
    """Score the labeled set and report held-out error rates. Writes nothing."""
    spec = spec or QUICK_SPEC
    spec.validate()
    scored: list[dict[str, object]] = []
    for item in build_labeled_set(spec):
        audio = item["audio"]
        row = {key: value for key, value in item.items() if key != "audio"}
        measured = score_waveform(np.asarray(audio), int(item["sr"]))
        row.update(measured)
        expect = split_for(int(item["index"]), spec)
        if row["split"] != expect:
            raise RuntimeError("split changed after scoring")
        scored.append(row)

    train = [row for row in scored if row["split"] == "train"]
    held = [row for row in scored if row["split"] == "held_out"]
    if not train or not held:
        raise RuntimeError("split produced an empty side")
    for label in LABELS:
        if not any(row["label"] == label for row in train):
            raise RuntimeError(f"train split has no {label} items")
        if not any(row["label"] == label for row in held):
            raise RuntimeError(f"held-out split has no {label} items")

    fit = select_threshold(train)
    threshold = fit.get("threshold")
    if threshold is None:
        held_fit: dict[str, object] = {"evaluated": False, "reason": fit.get("reason")}
    else:
        flags = [float(row["score"]) < float(threshold) for row in held]
        held_fit = count_errors(held, flags)
        held_fit["evaluated"] = True
        held_fit["threshold"] = float(threshold)
        held_fit["item_ids"] = [row["item_id"] for row in held]
    fit["fit_item_ids"] = [row["item_id"] for row in train]
    fit["held_out"] = held_fit
    fit["note"] = (
        "Fit on the synthetic train split only. Not written into vibelock.forensic. "
        "Held-out false positives, false negatives, and Wilson intervals are the "
        "measurement. They are not a human-speech accuracy."
    )

    code_flags = [bool(row["flagged_by_reason_code"]) for row in held]
    held_codes = count_errors(held, code_flags)
    held_codes["evaluated"] = True
    held_codes["item_ids"] = [row["item_id"] for row in held]

    n_genuine = sum(1 for row in scored if row["label"] == "genuine")
    n_degraded = sum(1 for row in scored if row["label"] == "degraded")
    n_synthetic = sum(1 for row in scored if row["label"] == "synthetic")
    return {
        "dataset": {
            "name": DATASET_NAME,
            "kind": "synthetic",
            "public_human_corpus": False,
            "generator": "vibelock.synth.make_pair with labeled degrade and attack transforms",
            "seed": spec.seed,
            "duration_s": spec.duration_s,
            "sample_rate": spec.sr,
            "n_items": len(scored),
            "n_train": len(train),
            "n_held_out": len(held),
            "n_genuine": n_genuine,
            "n_degraded": n_degraded,
            "n_synthetic": n_synthetic,
            "split_rule": (
                "index % split_modulus == split_held_out_residue is held_out; "
                "assigned before scoring"
            ),
            "split_modulus": spec.split_modulus,
            "split_held_out_residue": spec.split_held_out_residue,
            "labels": {
                "genuine": "negative; cartoon speech, not an attack",
                "degraded": "negative; capture degradation of a cartoon, not an attack",
                "synthetic": "positive; constructed attack",
            },
            "limitation": DATASET_LIMITATION,
        },
        "production_thresholds": {
            "calibration": CALIBRATION_STATUS,
            "installed_from_this_harness": False,
            "thresholds": [dict(row) for row in FORENSIC_THRESHOLDS],
            "note": THRESHOLD_CALIBRATION_NOTE,
        },
        "uncalibrated_detector": {
            "rule": "flag if any vibelock.forensic reason code fires",
            "calibration": CALIBRATION_STATUS,
            "fit_on": None,
            "matches_current_product_rule": True,
            "held_out": held_codes,
        },
        "train_fit_operating_point": fit,
        "held_out_code_firing": {
            "calibration": CALIBRATION_STATUS,
            "note": (
                "Firing counts at the uncalibrated reason-code cutoffs on the held-out "
                "split. The cutoffs were not retuned to these counts."
            ),
            "by_code": _code_firing(held),
        },
        "items": [_public_item(row) for row in scored],
        "claims": {
            "human_speech_accuracy": None,
            "reports_accuracy_figure": False,
            "note": (
                "No accuracy figure is reported. False positives, false negatives, "
                "and Wilson 95% intervals in this report are the only measured error "
                "rates, and only on this synthetic held-out split."
            ),
        },
    }


def _fmt_rate(block: dict[str, object], key: str) -> str:
    count_key = "false_positives" if key == "false_positive_rate" else "false_negatives"
    rate = block[key]
    if not isinstance(rate, dict) or rate.get("rate") is None:
        return f"{block.get(count_key)} (rate unavailable)"
    ci = rate["ci95"]
    assert isinstance(ci, dict)
    return (
        f"{block[count_key]} / {rate['n']} "
        f"(rate {float(rate['rate']):.3f}, "
        f"Wilson 95% {float(ci['low']):.3f}–{float(ci['high']):.3f})"
    )


def format_summary(report: dict[str, object]) -> str:
    """Plain rates for a terminal. Does not state an accuracy."""
    dataset = report["dataset"]
    assert isinstance(dataset, dict)
    codes = report["uncalibrated_detector"]
    assert isinstance(codes, dict)
    held_codes = codes["held_out"]
    assert isinstance(held_codes, dict)
    fit = report["train_fit_operating_point"]
    assert isinstance(fit, dict)
    held_fit = fit["held_out"]
    assert isinstance(held_fit, dict)
    lines = [
        str(dataset["limitation"]),
        "Production forensic thresholds: uncalibrated. This fit is not installed.",
        "Uncalibrated reason-code detector, held-out false positives: "
        + _fmt_rate(held_codes, "false_positive_rate"),
        "Uncalibrated reason-code detector, held-out false negatives: "
        + _fmt_rate(held_codes, "false_negative_rate"),
        "Train-fit score cutoff, held-out false positives: "
        + _fmt_rate(held_fit, "false_positive_rate"),
        "Train-fit score cutoff, held-out false negatives: "
        + _fmt_rate(held_fit, "false_negative_rate"),
        (
            f"Train-fit cutoff: {fit.get('threshold')} "
            f"(installed_in_product={fit.get('installed_in_product')})."
        ),
        "No accuracy figure is reported.",
    ]
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=(
            "Held-out benchmark of uncalibrated VibeLock forensic thresholds "
            "on a labeled synthetic set. Prints false positives, false negatives, "
            "and Wilson intervals. Does not print an accuracy."
        )
    )
    parser.add_argument(
        "--full",
        action="store_true",
        help="Larger synthetic split. The default is the quick contract split.",
    )
    parser.add_argument("--out", default="", help="Also write the JSON report to this path.")
    args = parser.parse_args(argv)
    report = run_benchmark(FULL_SPEC if args.full else QUICK_SPEC)
    text = json.dumps(report, indent=2) + "\n"
    sys.stdout.write(text)
    sys.stderr.write(format_summary(report) + "\n")
    if args.out:
        Path(args.out).write_text(text, encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
