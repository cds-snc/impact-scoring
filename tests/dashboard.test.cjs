const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
async function model() {
  const { createScoringModel } = await import("../js/scoring.js");
  return createScoringModel();
}

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} should equal ${expected}`);
}

test("default composite scores preserve every product and snapshot", async () => {
  const m = await model();
  const expected = {
    all: [[51, 57, 62, 68, 74, 80], [64, 69, 73, 77, 82, 86], [77, 81, 84, 85, 88, 90]],
    notify: [[71, 75, 79, 83, 87, 91], [79, 84, 86, 89, 91, 94], [86, 89, 91, 91, 93, 94]],
    forms: [[45, 51, 57, 63, 69, 77], [60, 65, 71, 76, 82, 87], [65, 71, 75, 77, 81, 84]],
    design: [[39, 44, 51, 57, 65, 72], [53, 57, 62, 67, 72, 78], [78, 82, 85, 87, 89, 91]]
  };
  for (const product of Object.values(m.products)) {
    m.pillars.forEach((pillar, pillarIndex) => {
      for (let index = 0; index < 6; index++) {
        const score = Math.round(pillar.weights.reduce((total, [id, weight]) =>
          total + m.normalizedScore(product, id, index) * weight, 0));
        assert.equal(score, expected[product.id][pillarIndex][index]);
      }
      assert.equal(m.compositeScore(product, pillar), expected[product.id][pillarIndex][5]);
    });
  }
});

test("all composite pillars use the same ordered rating thresholds", async () => {
  const m = await model();
  for (const [score, expected] of [
    [0, "Needs Attention"], [69, "Needs Attention"],
    [70, "Good"], [79, "Good"],
    [80, "High"], [86, "High"], [89, "High"],
    [90, "Excellent"], [100, "Excellent"]
  ]) {
    assert.equal(m.rating(score), expected);
  }
  const targets = m.pillars.map(pillar => m.definitions.find(entry => entry.id === pillar.scoreTerm).target);
  assert.ok(targets.every(target => target === targets[0]));
});

test("parent scores derive from applicable sub-metrics and retain one formula weight", async () => {
  const m = await model();
  const notify = (490 / 600 * 100 + 330 / 400 * 100) / 2;
  const forms = (450000 / 600000 * 100 + 1380 / 1800 * 100 + 340 / 450 * 100) / 3;
  close(m.normalizedScore(m.products.notify, "adoption"), notify);
  close(m.normalizedScore(m.products.forms, "adoption"), forms);
  close(m.normalizedScore(m.products.design, "scale"), (128 / 180 * 100 + 87 / 120 * 100) / 2);
  close(m.normalizedScore(m.products.forms, "time-saved"), (6100 / 8000 * 100 + 560 / 900 * 100) / 2);
  assert.equal(m.currentValue(m.products.forms, "time-saved"), 6660);
  assert.equal(m.pillars[0].weights.filter(([id]) => id === "adoption").length, 1);
  for (const id of ["adoption", "scale", "interactions", "time-saved", "adoption-rate", "features"]) {
    assert.ok(m.pillars.some(pillar => pillar.weights.some(([metricId, weight]) => metricId === id && weight > 0)));
  }
  for (const pillar of m.pillars) {
    close(pillar.weights.reduce((total, [, weight]) => total + weight, 0), 1);
    assert.equal(new Set(pillar.weights.map(([id]) => id)).size, pillar.weights.length);
  }
  assert.equal(m.pillars[1].weights.filter(([id]) => id === "csat").length, 1);
  assert.ok(!m.pillars[1].weights.some(([id]) => id === "retention"));
});

test("All derives equal-product scores, deduplicated Reach, pooled rates, and raw totals", async () => {
  const m = await model();
  for (const pillar of m.pillars) {
    for (const [id] of pillar.weights) {
      close(m.normalizedScore(m.products.all, id), m.productList.reduce((total, product) => total + m.normalizedScore(product, id), 0) / 3);
    }
    const weighted = pillar.weights.reduce((total, [id, weight]) => total + m.productList.reduce((sum, product) => sum + m.normalizedScore(product, id), 0) / 3 * weight, 0);
    assert.equal(m.compositeScore(m.products.all, pillar), Math.round(weighted));
  }
  assert.equal(m.currentValue(m.products.all, "reach"), 98);
  assert.equal(m.currentValue(m.products.all, "cost"), 1400000);
  assert.equal(m.currentValue(m.products.all, "features"), 139);
  assert.equal(m.currentValue(m.products.all, "interactions"), 28550000);
  assert.equal(m.currentValue(m.products.all, "time-saved"), 38850);
  close(m.currentValue(m.products.all, "adoption-rate"), (88 * 1000 + 68 * 2000 + 53 * 100) / 3100);
  close(m.currentValue(m.products.all, "mttr"), (8 * 6 + 19 * 10 + 10 * 4) / 20);
  const before = m.normalizedScore(m.products.all, "adoption");
  m.products.forms.series["forms-weekly"][5] = 90;
  assert.ok(m.normalizedScore(m.products.all, "adoption") < before);
  assert.throws(() => m.metricSeries(m.products.notify, "forms-weekly"), /does not apply/);
});

test("normalization handles caps, zero durations, reliability ranges and invalid values", async () => {
  const m = await model();
  close(m.normalizeRaw(m.products.notify, "notify-current", 200), 50);
  close(m.normalizeRaw(m.products.notify, "notify-current", 800), 100);
  close(m.normalizeRaw(m.products.notify, "notify-current", -1), 0);
  close(m.normalizeRaw(m.products.notify, "release", 28), 50);
  close(m.normalizeRaw(m.products.notify, "release", 0), 100);
  close(m.normalizeRaw(m.products.notify, "availability", 99.75), 50);
  close(m.normalizeRaw(m.products.notify, "mttr", 30), 50);
  close(m.normalizeRaw(m.products.notify, "cfr", 2.5), 50);
  close(m.normalizeRaw(m.products.notify, "sus", 85), 85);
  close(m.normalizeRaw(m.products.notify, "csat", 4.5), 90);
  assert.throws(() => m.normalizeRaw(m.products.notify, "release", NaN), /Invalid metric value/);
});

test("every applicable metric has six finite snapshots and the CSV matches the dictionary", async () => {
  const m = await model();
  for (const product of Object.values(m.products)) {
    for (const pillar of m.pillars) {
      for (const id of pillar.metrics) {
        const ids = product.id !== "all" && m.metrics[id].children ? [id, ...m.childMetrics(product, id)] : [id];
        for (const metricId of ids) {
          const series = m.metricSeries(product, metricId);
          assert.equal(series.length, 6);
          assert.ok(series.every(Number.isFinite));
          assert.ok(Number.isFinite(m.targetValue(product, metricId)));
          const score = m.normalizedScore(product, metricId);
          assert.ok(score >= 0 && score <= 100);
          assert.ok(m.definitions.some(entry => entry.id === metricId));
        }
      }
    }
  }
  const csv = fs.readFileSync(path.join(root, "data", "definitions.csv"), "utf8").trimEnd().split("\n");
  assert.equal(csv.shift(), "term,note");
  const rows = csv.map(line => {
    const fields = line.match(/^"((?:[^"]|"")*)","((?:[^"]|"")*)"$/);
    assert.ok(fields, `Invalid two-column CSV row: ${line}`);
    return fields.slice(1).map(value => value.replace(/""/g, '"'));
  });
  const expected = m.definitions.map(entry => [entry.name, entry.definition]);
  assert.deepEqual(rows, JSON.parse(JSON.stringify(expected)));
});

test("custom formulas exclude existing inputs without deleting data or changing other pillars", async () => {
  const m = await model();
  const formulas = m.exportFormulas();
  const before = m.pillars.map(pillar => m.compositeScore(m.products.notify, pillar));
  const series = structuredClone(m.products.notify.series);
  formulas.access = [["reach", .6], ["scale", .2], ["market", .2]];
  m.restoreFormulas(formulas);
  assert.equal(m.compositeScore(m.products.notify, m.pillars[0]), 96);
  assert.equal(m.compositeScore(m.products.all, m.pillars[0]), 82);
  assert.deepEqual(m.pillars.slice(1).map(pillar => m.compositeScore(m.products.notify, pillar)), before.slice(1));
  assert.deepEqual(m.products.notify.series, series);
  assert.ok(m.pillars[0].metrics.includes("adoption"));
  close(m.normalizedScore(m.products.notify, "adoption"), (490 / 600 * 100 + 330 / 400 * 100) / 2);
  m.products.notify.series["notify-current"][5] = 0;
  assert.equal(m.compositeScore(m.products.notify, m.pillars[0]), 96);
  const definition = m.dictionaryDefinitions().find(entry => entry.id === "access-score");
  assert.ok(definition.source.includes("Reach 60%"));
  assert.ok(!definition.definition.includes("Adoption"));
  const reset = m.exportFormulas();
  reset.access = m.defaultFormula("access");
  m.restoreFormulas(reset);
  assert.ok(m.pillars[0].weights.some(([id]) => id === "adoption"));
});

test("existing context metrics can be included and fractional weights retain precision", async () => {
  const m = await model();
  const formulas = m.exportFormulas();
  formulas.reliability = [["availability", .5025], ["mttd", .2975], ["cfr", .2]];
  m.restoreFormulas(formulas);
  const expected = Math.round(m.normalizedScore(m.products.forms, "availability") * .5025 +
    m.normalizedScore(m.products.forms, "mttd") * .2975 +
    m.normalizedScore(m.products.forms, "cfr") * .2);
  assert.equal(m.compositeScore(m.products.forms, m.pillars[2]), expected);
  assert.ok(m.dictionaryDefinitions().find(entry => entry.id === "reliability-score").source.includes("50.25%"));
  assert.deepEqual(m.exportFormulas().reliability, formulas.reliability);
});

test("invalid formulas are rejected atomically without replacing active weights", async () => {
  const m = await model();
  const before = m.exportFormulas();
  const invalid = [
    [], null, [["reach", .8]], [["reach", 1.2]], [["reach", -1]],
    [["reach", 0], ["scale", 1]], [["reach", NaN]], [["reach", Infinity]],
    [["reach", "1"]], [["unknown", 1]], [["mttr", 1]],
    [["reach", .5], ["reach", .5]], [["reach"]]
  ];
  for (const weights of invalid) {
    assert.throws(() => m.validateWeights(m.pillars[0], weights));
  }
  const bad = m.exportFormulas();
  bad.access = [["reach", 1]];
  bad.delivery = [["sus", .5]];
  assert.throws(() => m.restoreFormulas(bad), /total 100%/);
  assert.deepEqual(m.exportFormulas(), before);
  for (const snapshot of [null, [], {}, { ...before, extra: [] }, { access: before.access }]) {
    assert.throws(() => m.restoreFormulas(snapshot), /current pillar IDs/);
    assert.deepEqual(m.exportFormulas(), before);
  }
  const { createScoringModel } = await import("../js/scoring.js");
  const config = await import("../js/config.js");
  const pillars = structuredClone(config.pillars);
  pillars[0].weights = [["reach", .4]];
  assert.throws(() => createScoringModel({ ...config, pillars }), /total 100%/);
});

test("generated composite definitions read naturally and keep notes only for included inputs", async () => {
  const m = await model();
  const delivery = () => m.dictionaryDefinitions().find(entry => entry.id === "delivery-score");
  assert.ok(m.dictionaryDefinitions().find(entry => entry.id === "reliability-score").definition
    .startsWith("Weighted measure of Availability, Mean Time to Resolve (MTTR), and Change Failure Rate (CFR)"));
  assert.ok(delivery().source.endsWith("CSAT and Support Satisfaction share one input. Retention is not weighted twice."));
  const formulas = m.exportFormulas();
  formulas.delivery = formulas.delivery.filter(([id]) => id !== "csat").map(([id, weight]) => [id, id === "sus" ? weight + .15 : weight]);
  m.restoreFormulas(formulas);
  assert.ok(!delivery().source.includes("CSAT and Support Satisfaction share one input."));
  assert.ok(delivery().source.includes("Retention is not weighted twice."));
});
