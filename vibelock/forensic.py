"""Audio-only forensic risk assessment.

Whitepaper mode 2: when body-coupled vibration is absent, VibeLock still
inspects spectral smoothness, phase continuity, formant stability,
resonance behavior, and temporal artifacts (splices, vocoder buzz,
overly-flat phase). This is a *risk assessment*, not a proof of liveness.

Heuristic thresholds below are uncalibrated engineering defaults. They
were chosen so synthetic fixtures move the score in a documented
direction. They are not fit on a held-out labeled set. Measured false
positives, false negatives, and confidence intervals exist only in a
``vibelock.forensic_benchmark`` report, and only for the synthetic split
that report names. This module does not state an accuracy.
"""

from __future__ import annotations

import numpy as np

from vibelock import dsp
from vibelock.scoring import (
    DECAY_IMPLAUSIBLE,
    FORMANT_UNSTABLE,
    PHASE_DISCONTINUITY,
    PHASE_OVERFLAT,
    SPECTRAL_UNNATURAL,
    TEMPORAL_SPLICE,
    VOCODER_BUZZ,
    CheckResult,
    clip01,
    logistic_score,
)

CALIBRATION_STATUS = "uncalibrated"

THRESHOLD_CALIBRATION_NOTE = (
    "Audio forensic heuristic thresholds: uncalibrated. "
    "Engineering defaults, not fit on a held-out labeled set. "
    "This score is not a measured accuracy."
)

_UNCALIBRATED_SENTENCE = "Heuristic thresholds: uncalibrated."

# Spectral fine-structure. Mid band scores higher; both tails score lower.
SPECTRAL_FINE_GOOD_LOW = 0.08
SPECTRAL_FINE_BAD_LOW = 0.005
SPECTRAL_FINE_GOOD_HIGH = 0.25
SPECTRAL_FINE_BAD_HIGH = 1.60
SPECTRAL_FINE_REASON_LOW = 0.012
SPECTRAL_FINE_REASON_HIGH = 1.20
SPECTRAL_SCORE_CAP = 0.40

# Hilbert phase jumps and instantaneous-frequency residual.
PHASE_JUMP_GOOD = 8.0
PHASE_JUMP_BAD = 28.0
PHASE_JUMP_REASON = 12.0
PHASE_FLAT_GOOD = 400.0
PHASE_FLAT_BAD = 8.0
PHASE_CHAOS_GOOD = 3.0e4
PHASE_CHAOS_BAD = 2.5e6
PHASE_FLAT_FLOOR = 0.15
PHASE_FLAT_REASON = 20.0
PHASE_JUMP_SCORE_CAP = 0.35
PHASE_FLAT_SCORE_CAP = 0.40

# LPC peak frame-to-frame jump, hertz.
FORMANT_GOOD = 50.0
FORMANT_BAD = 150.0
FORMANT_REASON = 110.0
FORMANT_SCORE_CAP = 0.35

# Coincident RMS and spectral-flux spikes.
TEMPORAL_FLUX_Z = 3.5
TEMPORAL_ENV_Z = 3.5
TEMPORAL_PREV_ENERGY = 0.08
TEMPORAL_COMBO_GOOD = 12.0
TEMPORAL_COMBO_BAD = 22.0
TEMPORAL_HITS_GOOD = 0.0
TEMPORAL_HITS_BAD = 4.0
TEMPORAL_MIN_HITS = 1.0
TEMPORAL_COMBO_REASON = 12.0
TEMPORAL_SCORE_CAP = 0.35
TEMPORAL_INSUFFICIENT_SCORE = 0.5

# Envelope modulation away from estimated F0.
BUZZ_BAND_LOW_HZ = 40.0
BUZZ_BAND_HIGH_HZ = 220.0
BUZZ_GLOTTAL_REL = 0.12
BUZZ_GLOTTAL_SCORE = 0.95
BUZZ_RATIO_GOOD = 6.0
BUZZ_RATIO_BAD = 20.0
BUZZ_RATIO_REASON = 12.0
BUZZ_SCORE_CAP = 0.40

FORENSIC_CHECK_NAMES = (
    "spectral",
    "phase_continuity",
    "formant",
    "decay",
    "temporal",
    "buzz",
)

FORENSIC_REASON_CODES = frozenset(
    {
        SPECTRAL_UNNATURAL,
        PHASE_DISCONTINUITY,
        PHASE_OVERFLAT,
        FORMANT_UNSTABLE,
        TEMPORAL_SPLICE,
        VOCODER_BUZZ,
        DECAY_IMPLAUSIBLE,
    }
)


def _threshold(
    check: str,
    name: str,
    value: float | None,
    role: str,
    defined_in: str = "vibelock.forensic",
) -> dict[str, object]:
    return {
        "check": check,
        "name": name,
        "value": None if value is None else float(value),
        "role": role,
        "calibration": CALIBRATION_STATUS,
        "defined_in": defined_in,
    }


def _build_threshold_table() -> tuple[dict[str, object], ...]:
    rows = (
        _threshold("spectral", "fine_good_low", SPECTRAL_FINE_GOOD_LOW, "logistic_good"),
        _threshold("spectral", "fine_bad_low", SPECTRAL_FINE_BAD_LOW, "logistic_bad"),
        _threshold("spectral", "fine_good_high", SPECTRAL_FINE_GOOD_HIGH, "logistic_good"),
        _threshold("spectral", "fine_bad_high", SPECTRAL_FINE_BAD_HIGH, "logistic_bad"),
        _threshold("spectral", "fine_reason_low", SPECTRAL_FINE_REASON_LOW, "reason_below"),
        _threshold("spectral", "fine_reason_high", SPECTRAL_FINE_REASON_HIGH, "reason_above"),
        _threshold("spectral", "score_cap", SPECTRAL_SCORE_CAP, "score_cap"),
        _threshold("phase_continuity", "jump_good", PHASE_JUMP_GOOD, "logistic_good"),
        _threshold("phase_continuity", "jump_bad", PHASE_JUMP_BAD, "logistic_bad"),
        _threshold("phase_continuity", "jump_reason", PHASE_JUMP_REASON, "reason_above"),
        _threshold("phase_continuity", "flat_good", PHASE_FLAT_GOOD, "logistic_good"),
        _threshold("phase_continuity", "flat_bad", PHASE_FLAT_BAD, "logistic_bad"),
        _threshold("phase_continuity", "chaos_good", PHASE_CHAOS_GOOD, "logistic_good"),
        _threshold("phase_continuity", "chaos_bad", PHASE_CHAOS_BAD, "logistic_bad"),
        _threshold("phase_continuity", "flat_floor", PHASE_FLAT_FLOOR, "score_floor"),
        _threshold("phase_continuity", "flat_reason", PHASE_FLAT_REASON, "reason_below"),
        _threshold("phase_continuity", "jump_score_cap", PHASE_JUMP_SCORE_CAP, "score_cap"),
        _threshold("phase_continuity", "flat_score_cap", PHASE_FLAT_SCORE_CAP, "score_cap"),
        _threshold("formant", "jump_good_hz", FORMANT_GOOD, "logistic_good"),
        _threshold("formant", "jump_bad_hz", FORMANT_BAD, "logistic_bad"),
        _threshold("formant", "jump_reason_hz", FORMANT_REASON, "reason_above"),
        _threshold("formant", "score_cap", FORMANT_SCORE_CAP, "score_cap"),
        _threshold("temporal", "flux_z", TEMPORAL_FLUX_Z, "gate"),
        _threshold("temporal", "env_z", TEMPORAL_ENV_Z, "gate"),
        _threshold("temporal", "prev_energy_fraction", TEMPORAL_PREV_ENERGY, "gate"),
        _threshold("temporal", "combo_good", TEMPORAL_COMBO_GOOD, "logistic_good"),
        _threshold("temporal", "combo_bad", TEMPORAL_COMBO_BAD, "logistic_bad"),
        _threshold("temporal", "hits_good", TEMPORAL_HITS_GOOD, "logistic_good"),
        _threshold("temporal", "hits_bad", TEMPORAL_HITS_BAD, "logistic_bad"),
        _threshold("temporal", "min_hits", TEMPORAL_MIN_HITS, "reason_at_least"),
        _threshold("temporal", "combo_reason", TEMPORAL_COMBO_REASON, "reason_above"),
        _threshold("temporal", "score_cap", TEMPORAL_SCORE_CAP, "score_cap"),
        _threshold("temporal", "insufficient_score", TEMPORAL_INSUFFICIENT_SCORE, "insufficient_score"),
        _threshold("buzz", "band_low_hz", BUZZ_BAND_LOW_HZ, "band_low"),
        _threshold("buzz", "band_high_hz", BUZZ_BAND_HIGH_HZ, "band_high"),
        _threshold("buzz", "glottal_relative", BUZZ_GLOTTAL_REL, "glottal_match"),
        _threshold("buzz", "glottal_score", BUZZ_GLOTTAL_SCORE, "glottal_score"),
        _threshold("buzz", "ratio_good", BUZZ_RATIO_GOOD, "logistic_good"),
        _threshold("buzz", "ratio_bad", BUZZ_RATIO_BAD, "logistic_bad"),
        _threshold("buzz", "ratio_reason", BUZZ_RATIO_REASON, "reason_above"),
        _threshold("buzz", "score_cap", BUZZ_SCORE_CAP, "score_cap"),
        _threshold(
            "decay",
            "delegated_to_dual_channel",
            None,
            "delegated",
            defined_in="vibelock.dual_channel.check_decay",
        ),
    )
    return rows


FORENSIC_THRESHOLDS: tuple[dict[str, object], ...] = _build_threshold_table()


def threshold_calibration_payload() -> dict[str, object]:
    """Plain label for audio results. Carries no measured rates.

    Rates belong on a forensic benchmark report. Copying them onto a
    single clip would present a harness measurement as this clip's accuracy.
    """
    return {
        "status": CALIBRATION_STATUS,
        "scope": "vibelock.forensic audio-only heuristic signal thresholds",
        "measured_rates": None,
        "human_speech_calibration": False,
        "note": THRESHOLD_CALIBRATION_NOTE,
        "thresholds": [dict(row) for row in FORENSIC_THRESHOLDS],
        "other_audio_checks": {
            "names": ["pitch", "phase_shift"],
            "calibration": CALIBRATION_STATUS,
            "defined_in": "vibelock.pitch",
            "measured_rates": None,
            "note": (
                "Pitch and phase-shift cutoffs are uncalibrated engineering defaults. "
                "The forensic benchmark does not measure them and does not state an accuracy for them."
            ),
        },
        "benchmark_module": "vibelock.forensic_benchmark",
        "benchmark_command": "python -m vibelock.forensic_benchmark",
    }


def _label(check: CheckResult) -> CheckResult:
    """Append the uncalibrated label without changing the score."""
    if check.note.endswith("uncalibrated."):
        return check
    note = check.note.rstrip()
    if note:
        note = note + " " + _UNCALIBRATED_SENTENCE
    else:
        note = _UNCALIBRATED_SENTENCE
    return CheckResult(
        name=check.name,
        score=float(check.score),
        reason_code=check.reason_code,
        metrics={k: float(v) for k, v in check.metrics.items()},
        note=note,
    )


def check_spectral(audio: np.ndarray, sr: int) -> CheckResult:
    stats = dsp.spectral_smoothness(audio, sr)
    fine = stats["fine_var"]
    # Natural harmonic speech has moderate fine-structure variance.
    # Zero-phase / over-smoothed vocoder: very low. White-noise: very high.
    # Score peaks in a mid band and falls off both sides.
    low = logistic_score(fine, good=SPECTRAL_FINE_GOOD_LOW, bad=SPECTRAL_FINE_BAD_LOW)
    high = logistic_score(fine, good=SPECTRAL_FINE_GOOD_HIGH, bad=SPECTRAL_FINE_BAD_HIGH)
    score = clip01(min(low, high))
    code = None
    if fine < SPECTRAL_FINE_REASON_LOW or fine > SPECTRAL_FINE_REASON_HIGH:
        code = SPECTRAL_UNNATURAL
        score = min(score, SPECTRAL_SCORE_CAP)
    return _label(
        CheckResult(
            name="spectral",
            score=score,
            reason_code=code,
            metrics=stats,
            note="Log-spectral fine structure after a formant-scale envelope.",
        )
    )


def check_phase_continuity(audio: np.ndarray, sr: int) -> CheckResult:
    jump = dsp.phase_jump_rate(audio, sr)
    resid = dsp.phase_residual_variance(audio, sr)
    # Dense irregular Hilbert jumps → discontinuity.
    # Tiny residual IF variance with non-tiny energy → overly flat phase.
    jump_score = logistic_score(jump, good=PHASE_JUMP_GOOD, bad=PHASE_JUMP_BAD)
    # Residual variance of IF in Hz^2. Natural jitter is thousands here
    # because of glottal FM; overly-flat vocoder phase sits near zero.
    flat_score = logistic_score(resid, good=PHASE_FLAT_GOOD, bad=PHASE_FLAT_BAD)
    chaotic_score = logistic_score(resid, good=PHASE_CHAOS_GOOD, bad=PHASE_CHAOS_BAD)
    score = clip01(min(jump_score, max(flat_score, PHASE_FLAT_FLOOR), chaotic_score))
    code = None
    if jump > PHASE_JUMP_REASON:
        code = PHASE_DISCONTINUITY
        score = min(score, PHASE_JUMP_SCORE_CAP)
    elif resid < PHASE_FLAT_REASON:
        code = PHASE_OVERFLAT
        score = min(score, PHASE_FLAT_SCORE_CAP)
    return _label(
        CheckResult(
            name="phase_continuity",
            score=score,
            reason_code=code,
            metrics={"phase_jump_rate": jump, "if_residual_var": resid},
            note="Hilbert phase jumps and detrended instantaneous-frequency variance.",
        )
    )


def check_formant(audio: np.ndarray, sr: int) -> CheckResult:
    tracks = dsp.formant_tracks(audio, sr)
    st = dsp.formant_stability(tracks)
    med = st["median_jump_hz"]
    # Median jump is the robust cue. LPC peak swapping inflates p95 even
    # on a stationary three-resonator cartoon; that is a tracker artifact,
    # not vocal-tract teleportation.
    score = logistic_score(med, good=FORMANT_GOOD, bad=FORMANT_BAD)
    score = clip01(score)
    code = None
    if med > FORMANT_REASON:
        code = FORMANT_UNSTABLE
        score = min(score, FORMANT_SCORE_CAP)
    return _label(
        CheckResult(
            name="formant",
            score=score,
            reason_code=code,
            metrics=st,
            note="LPC peak tracks (formant-ish), frame-to-frame stability.",
        )
    )


def check_decay(audio: np.ndarray, sr: int) -> CheckResult:
    # Same anatomical decay test as dual-channel; audio-only still cares.
    # The numeric cutoffs live in dual_channel.check_decay and stay uncalibrated.
    from vibelock.dual_channel import check_decay as _decay

    return _label(_decay(audio, sr))


def check_temporal(audio: np.ndarray, sr: int) -> CheckResult:
    flux = dsp.spectral_flux(audio, sr)
    env = dsp.rms_envelope(audio, sr, hop_ms=10.0)
    if env.size < 6:
        return _label(
            CheckResult(
                "temporal",
                TEMPORAL_INSUFFICIENT_SCORE,
                None,
                {},
                "Too short to judge splices.",
            )
        )
    log_env = np.log(env + 1e-8)
    d_env = np.abs(np.diff(log_env))
    # A hard splice in the middle of energy produces a coincident RMS jump
    # *and* a spectral-flux spike, without a stop-gap (near-silence) before it.
    n = min(d_env.size, flux.size)
    if n < 4:
        return _label(
            CheckResult(
                "temporal",
                TEMPORAL_INSUFFICIENT_SCORE,
                None,
                {},
                "Too short to judge splices.",
            )
        )
    d_env, flux = d_env[:n], flux[:n]
    env_body = env[:n]
    # Preceding-frame energy, to ignore true onsets from silence.
    prev_e = env_body
    flux_z = (flux - np.median(flux)) / (np.std(flux) + 1e-8)
    env_z = (d_env - np.median(d_env)) / (np.std(d_env) + 1e-8)
    coincident = (
        (flux_z > TEMPORAL_FLUX_Z)
        & (env_z > TEMPORAL_ENV_Z)
        & (prev_e > TEMPORAL_PREV_ENERGY * np.max(env))
    )
    n_hits = int(np.count_nonzero(coincident))
    max_combo = float(np.max(flux_z + env_z)) if n else 0.0
    # Pulse-train frames already have combo z ~ 10. Hard splices go higher
    # *and* produce coincident RMS+flux hits.
    score = logistic_score(max_combo, good=TEMPORAL_COMBO_GOOD, bad=TEMPORAL_COMBO_BAD)
    if n_hits:
        score = min(score, logistic_score(float(n_hits), good=TEMPORAL_HITS_GOOD, bad=TEMPORAL_HITS_BAD))
    score = clip01(score)
    code = (
        TEMPORAL_SPLICE
        if (n_hits >= TEMPORAL_MIN_HITS and max_combo > TEMPORAL_COMBO_REASON)
        else None
    )
    if code:
        score = min(score, TEMPORAL_SCORE_CAP)
    return _label(
        CheckResult(
            name="temporal",
            score=score,
            reason_code=code,
            metrics={
                "n_splice_hits": float(n_hits),
                "max_flux_env_z": max_combo,
                "p95_flux": float(np.percentile(flux, 95)),
            },
            note="Coincident RMS and spectral-flux spikes (splice-like).",
        )
    )


def check_buzz(audio: np.ndarray, sr: int) -> CheckResult:
    mod = dsp.modulation_spectrum_peak(
        audio, sr, lo_hz=BUZZ_BAND_LOW_HZ, hi_hz=BUZZ_BAND_HIGH_HZ
    )
    ratio = mod["peak_to_med"]
    f0 = dsp.estimate_f0(audio, sr)
    peak_hz = mod["peak_hz"]
    # A Hilbert-envelope peak at F0 is glottal pulsing, not vocoder hop.
    rel_f0 = abs(peak_hz - f0) / max(f0, 1.0) if f0 > 0 else 99.0
    rel_2p = abs(peak_hz - 2.0 * f0) / max(2.0 * f0, 1.0) if f0 > 0 else 99.0
    glottal = min(rel_f0, rel_2p) < BUZZ_GLOTTAL_REL
    metrics = {**mod, "f0_hz": float(f0), "rel_f0": float(rel_f0)}
    if glottal:
        return _label(
            CheckResult(
                name="buzz",
                score=BUZZ_GLOTTAL_SCORE,
                reason_code=None,
                metrics=metrics,
                note="Envelope peak matches estimated F0 (glottal, not hop buzz).",
            )
        )
    score = logistic_score(ratio, good=BUZZ_RATIO_GOOD, bad=BUZZ_RATIO_BAD)
    code = VOCODER_BUZZ if ratio > BUZZ_RATIO_REASON else None
    if code:
        score = min(score, BUZZ_SCORE_CAP)
    return _label(
        CheckResult(
            name="buzz",
            score=clip01(score),
            reason_code=code,
            metrics=metrics,
            note="Envelope modulation-spectrum peak off F0 in the vocoder-hop band.",
        )
    )


def forensic_checks(audio: np.ndarray, sr: int) -> list[CheckResult]:
    """The six audio-only checks whose cutoffs live in this module or decay."""
    audio = dsp.as_mono_float(audio)
    return [
        check_spectral(audio, sr),
        check_phase_continuity(audio, sr),
        check_formant(audio, sr),
        check_decay(audio, sr),
        check_temporal(audio, sr),
        check_buzz(audio, sr),
    ]


def analyze_audio(audio: np.ndarray, sr: int) -> list[CheckResult]:
    """Run the audio-only forensic battery, including pitch / phase-shift."""
    from vibelock.pitch import check_phase_shift, check_pitch

    audio = dsp.as_mono_float(audio)
    checks = forensic_checks(audio, sr)
    checks.append(_label(check_pitch(audio, sr)))
    # Extra STFT phase-vocoder evidence, averaged into phase_continuity.
    checks.append(_label(check_phase_shift(audio, sr)))
    return checks
