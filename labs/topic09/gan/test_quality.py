import random
import unittest

import pandas as pd

from server import ATTACKS, FEATURES, TRAIN_ROWS, build_row, quality_metrics, reference_data, utility_metrics


class QualityMetricsTests(unittest.TestCase):
    def setUp(self):
        rng = random.Random(20261024)
        rows = [build_row(label, rng) for label in ATTACKS for _ in range(12)]
        self.frame = pd.DataFrame(rows, columns=FEATURES)

    def test_identical_rows_have_zero_marginal_and_pairwise_distances(self):
        quality = quality_metrics(self.frame, self.frame)

        self.assertAlmostEqual(quality["conditioned_categorical_js_distance_mean"], 0.0)
        self.assertAlmostEqual(quality["conditioned_pairwise_categorical_js_distance_mean"], 0.0)
        self.assertAlmostEqual(quality["conditioned_numeric_pairwise_correlation_mae_mean"], 0.0)
        self.assertEqual(set(quality["conditioned_by_class"]), set(ATTACKS))

    def test_tstr_and_reference_baseline_share_one_heldout_partition(self):
        data = reference_data(20261024)
        order = pd.Series(range(len(data))).sample(frac=1, random_state=20261024).to_numpy()
        split = int(len(data) * 0.8)
        train = data.iloc[order[:split]].reset_index(drop=True)
        holdout = data.iloc[order[split:]].reset_index(drop=True)
        generated = pd.concat([
            data[data["attack_label"] == label].sample(n=8, random_state=20261024)
            for label in ATTACKS
        ], ignore_index=True)

        utility = utility_metrics(train, holdout, generated, 20261024)

        self.assertEqual(utility["status"], "evaluated")
        self.assertTrue(utility["attack_label_excluded_from_features"])
        self.assertEqual(set(utility["predictors_excluded"]), {"event_type", "source", "decision", "decision_reason", "status_code"})
        self.assertEqual(utility["synthetic_train"]["test_class_counts"], utility["reference_train"]["test_class_counts"])
        self.assertEqual(set(utility["synthetic_train"]["per_class_recall"]), set(ATTACKS))
        self.assertGreaterEqual(utility["synthetic_train"]["macro_f1"], 0.0)
        self.assertLessEqual(utility["synthetic_train"]["macro_f1"], 1.0)

    def test_single_condition_is_not_misreported_as_tstr(self):
        benign_only = self.frame[self.frame["attack_label"] == "benign"]
        result = utility_metrics(self.frame, self.frame, benign_only, 7)

        self.assertEqual(result["status"], "not_evaluated")
        self.assertTrue(result["attack_label_excluded_from_features"])


if __name__ == "__main__":
    unittest.main()
