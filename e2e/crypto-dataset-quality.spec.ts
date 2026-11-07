import { expect, test } from "@playwright/test";
import { signIn, user } from "./signedIn";

const profile = { id: user.id, display_name: "Vy Trần", username: "tk1ll3r", bio: "", timezone: "Asia/Ho_Chi_Minh", birthday: null };
const labels = ["benign", "proof-jti-replay", "token-binding-mismatch", "invalid-signature-or-algorithm", "unapproved-role-change", "object-enumeration", "untrusted-workload-certificate", "kms-policy-denied", "unexpected-cloud-role", "telemetry-integrity-gap", "signature-failure-burst"];
const recall = Object.fromEntries(labels.map((label, index) => [label, 0.6 + index * 0.03]));
const result = {
  dataset_id: "gan-quality-e2e", run_id: "gan-quality-e2e", status: "completed", created_at: "2026-10-24T00:00:00.000Z",
  finished_at: "2026-10-24T00:01:00.000Z", profile: "P2-ctgan-0.12.1", generator: "CTGAN", generator_version: "0.12.1",
  condition: "mixed", seed: 20261024, sample_count: 500, benign_count: 250, attack_count: 250,
  class_counts: Object.fromEntries(labels.map(label => [label, label === "benign" ? 250 : 25])),
  training_rows: 4400, train_rows: 3520, holdout_rows: 880, epochs: 25, batch_size: 250, pac: 10,
  loss_curve: [{ epoch: 1, generator_loss: 0.8, discriminator_loss: -0.1 }, { epoch: 25, generator_loss: 0.4, discriminator_loss: -0.3 }],
  training_data: "deterministic, parameterized, lab-only Topic 09 event simulator", synthetic_only: true, labels_excluded_from_hunt_queries: true,
  indexed_events: 500, hunts: [], hunt_count: 10,
  quality: {
    conditioned_categorical_js_distance_mean: 0.12, conditioned_normalized_wasserstein_mean: 0.08,
    conditioned_pairwise_categorical_js_distance_mean: 0.21, conditioned_numeric_pairwise_correlation_mae_mean: 0.18,
    conditioned_by_class: Object.fromEntries(labels.map(label => [label, {
      reference_rows: 80, generated_rows: label === "benign" ? 250 : 25,
      categorical_js_distance: 0.12, normalized_wasserstein: 0.08,
      pairwise_categorical_js_distance: 0.21, numeric_pairwise_correlation_mae: 0.18,
      categorical_by_column: {}, wasserstein_by_column: {},
    }])),
    duplicate_rate: 0.01, distinct_rows: 495, quality_reference: "heldout synthetic simulator",
  },
  utility: {
    status: "evaluated", method: "multiclass LogisticRegression", task: "11 classes", reference_train_rows: 3520,
    synthetic_train_rows: 500, test_rows: 880, synthetic_to_reference_macro_f1_ratio: 0.82,
    attack_label_excluded_from_features: true,
    predictors_excluded: ["event_type", "source", "decision", "decision_reason", "status_code"],
    synthetic_train: { macro_f1: 0.78, balanced_accuracy: 0.81, attack_precision: 0.9, attack_recall: 0.76, attack_f1: 0.82, attack_false_positive_rate: 0.02, per_class_recall: recall, test_class_counts: {} },
    reference_train: { macro_f1: 0.95, balanced_accuracy: 0.97, attack_precision: 0.99, attack_recall: 0.94, attack_f1: 0.96, attack_false_positive_rate: 0.01, per_class_recall: recall, test_class_counts: {} },
    interpretation: "Same simulator holdout only",
  },
  constraints: { valid_label_rows: 500, all_rows_valid: true, semantic_projection: "high-signal scenario invariants", checks: {} },
  host: { python: "3.12", device: "cpu", epochs: 25 },
};

test("CryptoTrust renders GAN pairwise fidelity and held-out TSTR/TRTR analysis", async ({ page }) => {
  await signIn(page);
  await page.route("**/rest/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/rpc/my_features")) return route.fulfill({ json: ["crypto_admin"] });
    if (path.endsWith("/profiles")) return route.fulfill({ json: profile });
    return route.fulfill({ json: [] });
  });
  await page.route("**/crypto/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/crypto/api/token") return route.fulfill({ json: { token: "test-admin-token", expires_in: 300, session_id: "test-session" } });
    if (path === "/crypto/api/siem/datasets") return route.fulfill({ json: { generated_at: result.created_at, from: result.created_at, to: result.finished_at, total: 1, items: [result], next_cursor: null, source_status: "ok" } });
    return route.fulfill({ status: 503, json: { error: "test_route_unavailable" } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/crypto/datasets");

  await expect(page.getByRole("heading", { name: "Conditional GAN dataset studio" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Synthetic data quality" })).toBeVisible();
  await expect(page.getByText("Pairwise category JSD ↓")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Downstream detection utility" })).toBeVisible();
  await expect(page.getByText("78%", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("img", { name: "Per-class recall comparing synthetic-trained and reference-trained classifiers" })).toBeVisible();
});
