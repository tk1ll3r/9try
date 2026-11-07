# Topic 09 synthetic attack-data method

## Research question

Can a conditional tabular generator create a repeatable, class-targeted corpus of security-event metadata that exercises the lab's ten SIEM hunts, while keeping ground-truth labels out of the hunt predicates and recording measurable limits on synthetic fidelity?

This is an engineering exercise for reproducible telemetry and detection coverage. It does not claim to synthesize authentic attacker behavior, estimate operational prevalence, or improve security without a separate held-out detection study.

## Generator choice and implementation

The event schema is a single table with mixed categorical and continuous fields: event family, source, token/proof state, signature and key state, decision, route, policy evaluation time, KMS calls, and latency. CTGAN is a reasonable first profile for mixed tabular rows and rare categorical conditions. The pinned implementation is CTGAN 0.12.1, CPU-only PyTorch 2.13.0, Python 3.12, 25 epochs, batch size 250, and PacGAN grouping factor 10. The batch size is divisible by `pac`, as the discriminator groups samples in packs.

The CTGAN design uses mode-specific normalization for continuous values, conditional vectors and training-by-sampling for categorical levels, a conditional cross-entropy term, and a WGAN-GP discriminator objective. In simplified form:

\[
L_D = -\mathbb{E}[D(x)] + \mathbb{E}[D(\tilde{x})] + \lambda\,\mathbb{E}_{\hat{x}}\left[(\lVert \nabla_{\hat{x}}D(\hat{x})\rVert_2 - 1)^2\right]
\]

\[
L_G = -\mathbb{E}[D(\tilde{x})] + L_{cond}
\]

where `x` is a real training row, `x̃` is generated, `x̂` is interpolated, and `L_cond` penalizes failure to reproduce the training condition. These are the model's optimization losses; they are not estimates of event realism or hunt accuracy.

The simulator creates 4,400 rows from a fixed seed: 78% benign and the remaining 22% divided across ten named Topic 09 attack classes. An 80/20 split separates training and holdout rows before fitting. The UI can request a 50/50 benign-to-attack mix or one class from 100 to 5,000 rows. The sample condition encourages a class, while an explicit semantic projection pins high-signal invariant fields for that scenario. The validation step runs before indexing and rejects output that fails its scenario contract. This projection makes generated samples reliable lab stimuli; it also means the rows are not a pure, unmodified sample from the neural generator.

## Quality and run measurements

The run manifest records training and holdout sizes, seed, class counts, batch size, `pac`, per-epoch mean generator/discriminator loss, indexed count, hunt results, constraints, fidelity metrics, downstream utility metrics, and profile/version. The local CSV contains the projected event feature rows. Event records carry `synthetic_data=true`, `generator=CTGAN-0.12.1`, a run id, and a class label for evaluation provenance.

Let `H_c` be the held-out rows of class `c`, and `G_c` the emitted synthetic rows of that class. The class label is excluded from the feature-distance calculation. Categorical columns use Jensen–Shannon distance:

\[
JS(P,Q) = \sqrt{\tfrac{1}{2} KL(P\|M) + \tfrac{1}{2} KL(Q\|M)}, \qquad M = \tfrac{1}{2}(P+Q)
\]

with base-2 logarithms. Continuous columns use normalized one-dimensional Wasserstein distance:

\[
W_{1,norm}(H_c,G_c) = \frac{W_1(H_c,G_c)}{Q_{0.95}(H)-Q_{0.05}(H)}
\]

The denominator uses the full holdout spread for that feature, so a nearly constant single class does not create an unstable near-zero scale. Categorical distances are averaged across categorical features within each class; normalized Wasserstein values are averaged across continuous features within each class; the dashboard then macro-averages class scores. A user-selected balanced output mix therefore does not get scored against the simulator's imbalanced overall class prior.

To measure pairwise structure, categorical feature pairs use joint distributions rather than two independent marginal checks. For class `c` and categorical pair `(i,j)`, compute `JS(P_{c,i,j}, Q_{c,i,j})`; report the mean over pairs, then the unweighted mean over generated classes. For continuous pairs, use Pearson correlation error:

\[
E_{corr} = \operatorname{mean}_{c,(i,j)} |\rho(H_{c,i},H_{c,j})-\rho(G_{c,i},G_{c,j})|
\]

Pairs with undefined correlation (for example, a constant feature) are omitted from that mean. The categorical pair score captures 2D contingency differences; the correlation score captures only linear dependence and neither measures higher-order structure.

The mixed-condition run also evaluates downstream task utility with a fixed multiclass LogisticRegression model. **TSTR** trains on the projected synthetic rows and tests on the untouched 20% holdout; **TRTR** trains on the simulator's 80% training partition and tests on that same holdout. `attack_label` is the target and is excluded from model inputs. To reduce direct target leakage from the simulator's semantic projection, the classifier also withholds `event_type`, `source`, `decision`, `decision_reason`, and `status_code`. The report includes macro-F1 across the 11 labels, balanced accuracy, binary attack precision/recall/F1, false-positive rate on benign holdout rows, and per-class recall. A single-class conditioned run cannot train this full task, so the UI reports it as not evaluated instead of fabricating a score.

Macro-F1 is `mean(F1_c)` over the fixed 11-class label set. Attack false-positive rate is `FP_benign / N_benign`. TSTR and TRTR use the same test rows, withheld predictors, and classifier implementation, which makes their difference interpretable as synthetic-training utility on this simulator. These are task-utility measurements, not proof that a detector generalizes to production traffic. Small requested corpora (especially the 100-row minimum) yield very few examples per class and should be treated as demonstrations; larger runs and repeated seeds are required for stable estimates.

Additional diagnostics are exact duplicate rate, distinct-row count, contract validity, indexed-event count, and how many independent hunts fired. H01–H10 use observable event fields only; they do not query `attack_label`. H05 requires at least three distinct denied object references and H10 requires five invalid-signature events. Coverage depends on requested sample count and class mix.

The CryptoTrust page shows class distribution, per-epoch loss lines, per-class marginal and pairwise fidelity, a two-series per-class recall chart for TSTR/TRTR, invariant checks, run provenance, hunt results, and saved run history. Loss lines average the batch-level losses recorded during that epoch; the final batch is not treated as an epoch average. The existing product UI's layout follows its Card/Metric/Table conventions, responsive tabs, and capability-gated navigation. The charts use native SVG and HTML bars, so the lab adds no chart library to the app bundle.

## Limits and follow-up

- Every source row comes from the deterministic domain simulator. There is no external or production event corpus in this run.
- A 20% holdout from the same simulator measures interpolation against that simulator, not generalization to a different cloud, gateway, identity provider, or attacker.
- Pairwise joint distributions and TSTR add limited dependency and simulator-task checks. They do not evaluate higher-order structure, rare temporal sequences, conditional privacy, or generalization beyond the simulator.
- CTGAN is a single-table generator. It does not model event order, session state, or time-series dependence. A later sequential profile can compare a maintained sequential model or a project such as [DoppelGANger](https://github.com/fjxmlzn/DoppelGANger), using the same train/holdout split and a time-series metric suite.
- Synthetic data has no differential-privacy guarantee. Do not train on sensitive production logs and infer privacy from a synthetic output alone.
- Semantic projection deliberately repairs scenario invariants before the event reaches Vector. Report projection rates and evaluate a separate unprojected profile before making claims about model fidelity.
- GAN losses can oscillate and have no universal “good” absolute value. Use them as training diagnostics alongside holdout checks. Repeat seeds and report confidence intervals before claiming stability; one TSTR/TRTR pair is a demonstration run, not a robust estimate.
- The default 25-epoch profile is sized for a CPU lab demonstration, not model tuning. Compare epochs, seeds, and batch/PAC settings in a controlled benchmark before selecting a research result.

## References

- [CTGAN repository and API](https://github.com/sdv-dev/CTGAN) — single-table mixed-data generator, conditional sampling API, and implementation.
- [CTGAN releases](https://github.com/sdv-dev/CTGAN/releases) — v0.12.1, released 2026-02-12, was the latest tagged release checked on 2026-10-24 and is pinned in the lab image.
- [SDMetrics Quality](https://docs.sdv.dev/sdmetrics/data-metrics/quality) — separates column-shape fidelity, pairwise trend fidelity, and task ROI metrics.
- [SDMetrics ContingencySimilarity](https://docs.sdv.dev/sdmetrics/data-metrics/quality/contingencysimilarity) — compares normalized joint categorical distributions with `1 - TVD`; this lab reports the related square-root Jensen–Shannon distance to remain consistent with its existing categorical metric family.
- [SDMetrics CorrelationSimilarity](https://docs.sdv.dev/sdmetrics/data-metrics/quality/correlationsimilarity) — pairwise Pearson/Spearman comparison; this lab reports mean absolute Pearson-correlation error instead of a normalized similarity score.
- Xu et al., [Modeling Tabular Data using Conditional GAN](https://papers.nips.cc/paper/2019/hash/254ed7d2de3b23ab10936522dd547b78-Abstract.html), NeurIPS 2019 — mode-specific normalization and conditional training for mixed, imbalanced data.
- Gulrajani et al., [Improved Training of Wasserstein GANs](https://arxiv.org/abs/1704.00028) — gradient penalty used by the CTGAN discriminator implementation.
- [PyTorch previous-version CPU install instructions](https://pytorch.org/get-started/previous-versions/) — reproducible CPU wheel command for PyTorch 2.13.0.
- Lin et al., [DoppelGANger repository](https://github.com/fjxmlzn/DoppelGANger) — a future time-series comparison candidate, not the model used by this profile.

