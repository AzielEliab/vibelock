"""SEC-070: forensic thresholds stay unlabeled as accuracy, and the harness measures held-out error.

The benchmark set is synthetic. Rates below are whatever this run measures.
The test checks that those rates are computed from the held-out rows, with
Wilson intervals, and that the product cutoffs remain uncalibrated.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np

from vibelock.forensic import (
    BUZZ_RATIO_REASON,
    FORENSIC_THRESHOLDS,
    FORMANT_REASON,
    PHASE_JUMP_REASON,
    SPECTRAL_FINE_REASON_LOW,
    THRESHOLD_CALIBRATION_NOTE,
)
from vibelock.forensic_benchmark import (
    QUICK_SPEC,
    build_labeled_set,
    count_errors,
    run_benchmark,
    select_threshold,
    wilson_ci,
)
from vibelock.report import build_report, format_report
from vibelock.scoring import analyze
from vibelock.ui import PAGE, capabilities


def _assert_no_accuracy_key(obj: object) -> None:
    if isinstance(obj, dict):
        for key, value in obj.items():
            assert key != "accuracy"
            _assert_no_accuracy_key(value)
    elif isinstance(obj, list):
        for value in obj:
            _assert_no_accuracy_key(value)


def test_wilson_interval_covers_the_point_and_the_endpoints() -> None:
    zero = wilson_ci(0, 5)
    assert zero["low"] == 0.0
    assert zero["method"] == "wilson"
    assert 0.0 < float(zero["high"]) < 1.0
    full = wilson_ci(5, 5)
    assert full["high"] == 1.0
    assert 0.0 < float(full["low"]) < 1.0
    mid = wilson_ci(1, 2)
    assert float(mid["low"]) <= 0.5 <= float(mid["high"])


def test_threshold_table_keeps_engineering_defaults_and_labels_them() -> None:
    by_name = {(row["check"], row["name"]): row for row in FORENSIC_THRESHOLDS}
    assert by_name[("spectral", "fine_reason_low")]["value"] == SPECTRAL_FINE_REASON_LOW == 0.012
    assert by_name[("phase_continuity", "jump_reason")]["value"] == PHASE_JUMP_REASON == 12.0
    assert by_name[("formant", "jump_reason_hz")]["value"] == FORMANT_REASON == 110.0
    assert by_name[("buzz", "ratio_reason")]["value"] == BUZZ_RATIO_REASON == 12.0
    assert by_name[("decay", "delegated_to_dual_channel")]["value"] is None
    for row in FORENSIC_THRESHOLDS:
        assert row["calibration"] == "uncalibrated"


def test_audio_output_labels_uncalibrated_thresholds(authentic_pair) -> None:
    result = analyze(authentic_pair.audio, authentic_pair.sr)
    blob = result.to_dict()
    assert "accuracy" not in blob
    cal = blob["threshold_calibration"]
    assert cal["status"] == "uncalibrated"
    assert cal["measured_rates"] is None
    assert cal["human_speech_calibration"] is False
    assert "uncalibrated" in cal["note"]
    assert "not a measured accuracy" in cal["note"]
    assert THRESHOLD_CALIBRATION_NOTE in result.notes
    text = format_report(build_report(result))
    assert "uncalibrated" in text
    for check in result.checks:
        if check.name in {
            "spectral",
            "phase_continuity",
            "formant",
            "temporal",
            "buzz",
            "decay",
            "pitch",
            "phase_shift",
        }:
            assert "uncalibrated" in check.note
    for row in cal["thresholds"]:
        assert row["calibration"] == "uncalibrated"
    _assert_no_accuracy_key(cal)


def test_image_result_does_not_pretend_forensic_rates() -> None:
    from vibelock.synth_media import authentic_image

    result = analyze(image=authentic_image(32, 32, seed=1))
    assert result.threshold_calibration is None
    blob = result.to_dict()
    assert "threshold_calibration" not in blob
    assert "accuracy" not in blob
    assert all("uncalibrated" not in note for note in result.notes)


def test_labeled_set_is_deterministic_and_split_before_scores() -> None:
    first = build_labeled_set(QUICK_SPEC)
    second = build_labeled_set(QUICK_SPEC)
    assert [row["item_id"] for row in first] == [row["item_id"] for row in second]
    assert np.array_equal(first[0]["audio"], second[0]["audio"])
    labels = {row["label"] for row in first}
    assert labels == {"genuine", "degraded", "synthetic"}
    for row in first:
        expect = (
            "held_out"
            if int(row["index"]) % QUICK_SPEC.split_modulus == QUICK_SPEC.split_held_out_residue
            else "train"
        )
        assert row["split"] == expect
        assert row["seed"] != 20260701


def test_held_out_reports_false_positives_negatives_and_intervals() -> None:
    report = run_benchmark(QUICK_SPEC)
    items = report["items"]
    assert isinstance(items, list)
    train = [row for row in items if row["split"] == "train"]
    held = [row for row in items if row["split"] == "held_out"]
    assert train and held
    assert {row["item_id"] for row in train}.isdisjoint({row["item_id"] for row in held})
    dataset = report["dataset"]
    assert isinstance(dataset, dict)
    assert dataset["public_human_corpus"] is False
    assert dataset["kind"] == "synthetic"
    for row in items:
        expect = (
            "held_out"
            if int(row["index"]) % int(dataset["split_modulus"])
            == int(dataset["split_held_out_residue"])
            else "train"
        )
        assert row["split"] == expect

    fit = select_threshold(train)
    published = report["train_fit_operating_point"]
    assert isinstance(published, dict)
    assert fit["threshold"] == published["threshold"]
    assert published["installed_in_product"] is False
    assert published["fit_on"] == "train"
    assert published["fit_item_ids"] == [row["item_id"] for row in train]
    assert published["threshold"] is not None

    flags = [float(row["score"]) < float(published["threshold"]) for row in held]
    stats = count_errors(held, flags)
    held_fit = published["held_out"]
    assert isinstance(held_fit, dict)
    assert held_fit["evaluated"] is True
    assert held_fit["item_ids"] == [row["item_id"] for row in held]
    assert held_fit["false_positives"] == stats["false_positives"]
    assert held_fit["false_negatives"] == stats["false_negatives"]
    fpr = held_fit["false_positive_rate"]
    fnr = held_fit["false_negative_rate"]
    assert isinstance(fpr, dict) and isinstance(fnr, dict)
    assert fpr["ci95"]["method"] == "wilson"
    assert fpr["ci95"]["low"] == stats["false_positive_rate"]["ci95"]["low"]
    assert fnr["ci95"]["high"] == stats["false_negative_rate"]["ci95"]["high"]
    assert 0.0 <= float(fpr["ci95"]["low"]) <= float(fpr["rate"]) <= float(fpr["ci95"]["high"]) <= 1.0
    assert 0.0 <= float(fnr["ci95"]["low"]) <= float(fnr["rate"]) <= float(fnr["ci95"]["high"]) <= 1.0
    # Pooled false positives include degraded cartoons, and the strata stay visible.
    by_label = held_fit["by_label"]
    assert isinstance(by_label, dict)
    assert by_label["genuine"]["false_positives"]["n"] > 0
    assert by_label["degraded"]["false_positives"]["n"] > 0
    assert by_label["synthetic"]["false_negatives"]["n"] > 0

    code_flags = [bool(row["flagged_by_reason_code"]) for row in held]
    code_stats = count_errors(held, code_flags)
    detector = report["uncalibrated_detector"]
    assert isinstance(detector, dict)
    assert detector["calibration"] == "uncalibrated"
    assert detector["fit_on"] is None
    held_codes = detector["held_out"]
    assert isinstance(held_codes, dict)
    assert held_codes["false_positives"] == code_stats["false_positives"]
    assert held_codes["false_negatives"] == code_stats["false_negatives"]
    assert held_codes["false_positive_rate"]["ci95"]["method"] == "wilson"
    assert held_codes["false_negative_rate"]["ci95"]["method"] == "wilson"

    production = report["production_thresholds"]
    assert isinstance(production, dict)
    assert production["calibration"] == "uncalibrated"
    assert production["installed_from_this_harness"] is False
    for row in production["thresholds"]:
        assert row["calibration"] == "uncalibrated"

    firing = report["held_out_code_firing"]
    assert isinstance(firing, dict)
    assert firing["calibration"] == "uncalibrated"
    assert firing["by_code"]

    claims = report["claims"]
    assert isinstance(claims, dict)
    assert claims["reports_accuracy_figure"] is False
    assert claims["human_speech_accuracy"] is None
    _assert_no_accuracy_key(report)


def test_ui_and_docs_say_thresholds_are_uncalibrated() -> None:
    assert "Audio forensic heuristic thresholds are uncalibrated." in PAGE
    assert "threshold_calibration" in PAGE
    caps = capabilities()
    assert caps["forensic_threshold_calibration"] == "uncalibrated"
    assert caps["accuracy_claim"] is False
    root = Path(__file__).resolve().parents[1]
    readme = " ".join((root / "README.md").read_text(encoding="utf-8").split())
    paper = (root / "docs" / "whitepaper.md").read_text(encoding="utf-8")
    assert "uncalibrated" in readme
    assert "python -m vibelock.forensic_benchmark" in readme
    assert "does not print a human-speech accuracy" in readme
    assert "Calibration status" in paper
    assert "not a public human corpus" in paper
    assert "Wilson 95%" in paper
