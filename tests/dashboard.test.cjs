const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const script = html.slice(html.indexOf("const definitions = ["), html.indexOf("const openPillars ="));

function model() {
  return vm.runInNewContext(`${script}\n({ definitions, metrics, products, pillars, productList, childMetrics, targetValue, normalizeRaw, metricSeries, currentValue, normalizedScore, compositeScore, rating });`);
}

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} should equal ${expected}`);
}

test("all composite pillars use the same ordered rating thresholds", () => {
  const m = model();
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

test("parent scores derive from applicable sub-metrics and retain one formula weight", () => {
  const m = model();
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

test("All derives equal-product scores, deduplicated Reach, pooled rates, and raw totals", () => {
  const m = model();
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

test("normalization handles caps, zero durations, reliability ranges and invalid values", () => {
  const m = model();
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

test("every applicable metric has six finite snapshots and the CSV matches the dictionary", () => {
  const m = model();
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
