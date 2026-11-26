import * as defaults from "./config.js";

export class FormulaValidationError extends Error {}

export function formatPercent(weight) {
  return Number((weight * 100).toPrecision(15)).toString();
}

export function createScoringModel(config = defaults) {
  const { definitions, metrics, products, pillars } = structuredClone({ definitions: config.definitions, metrics: config.metrics, products: config.products, pillars: config.pillars });
  const productList = [products.notify, products.forms, products.design];
  const definitionById = new Map(definitions.map(entry => [entry.id, entry]));
  const defaultWeights = new Map(pillars.map(pillar => [pillar.id, structuredClone(pillar.weights)]));
  const snapshotCount = 6;
  const listFormat = new Intl.ListFormat("en", { type: "conjunction" });
  function mean(values) { return values.reduce((total, value) => total + value, 0) / values.length; }
  function metricName(id) { return definitionById.get(id).name; }
  function childMetrics(product, id) { return metrics[id].children[product.id]; }
  function targetValue(product, id) {
    const metric = metrics[id];
    if (id in product.targets) return product.targets[id];
    if (metric.children && metric.aggregate === "sum") {
      return product.id === "all" ? productList.reduce((total, item) => total + targetValue(item, id), 0)
        : childMetrics(product, id).reduce((total, childId) => total + targetValue(product, childId), 0);
    }
    if (metric.threshold !== undefined) return metric.threshold;
    if (product.id === "all") {
      const targets = productList.map(item => targetValue(item, id));
      return metric.aggregate === "sum" ? targets.reduce((total, value) => total + value, 0) : mean(targets);
    }
    throw new Error(`Missing demo target for ${product.name}: ${id}`);
  }
  function normalizeRaw(product, id, value) {
    const metric = metrics[id];
    if (!Number.isFinite(value)) throw new Error(`Invalid metric value for ${product.name}: ${id}`);
    let score;
    if (id === "sus") score = value;
    else if (id === "csat") score = value / 5 * 100;
    else if (metric.scoreRange) {
      const [worst, best] = metric.scoreRange;
      score = (value - worst) / (best - worst) * 100;
    } else {
      const target = targetValue(product, id);
      score = metric.direction === "down" ? (value === 0 ? 100 : target / value * 100) : value / target * 100;
    }
    return Math.max(0, Math.min(100, score));
  }
  function metricSeries(product, id) {
    const metric = metrics[id];
    if (product.id === "all") {
      if (metric.children && metric.aggregate !== "sum") return Array.from({ length: snapshotCount }, (_, index) => normalizedScore(product, id, index));
      const series = productList.map(item => metricSeries(item, id));
      return Array.from({ length: snapshotCount }, (_, index) => {
        if (metric.aggregate === "union") {
          const departments = productList.flatMap((item, productIndex) => Array.from({ length: series[productIndex][index] }, (_, departmentIndex) => item.departmentOffset + departmentIndex));
          return new Set(departments).size;
        }
        if (metric.aggregate === "sum") return series.reduce((total, values) => total + values[index], 0);
        if (metric.aggregate === "weighted") {
          const observations = productList.reduce((total, item) => total + item.samples[id], 0);
          return series.reduce((total, values, productIndex) => total + values[index] * productList[productIndex].samples[id], 0) / observations;
        }
        return mean(series.map(values => values[index]));
      });
    }
    if (metric.children) {
      if (metric.aggregate !== "sum") return Array.from({ length: snapshotCount }, (_, index) => normalizedScore(product, id, index));
      const series = childMetrics(product, id).map(childId => metricSeries(product, childId));
      return Array.from({ length: snapshotCount }, (_, index) => series.reduce((total, values) => total + values[index], 0));
    }
    if (!product.series[id]) throw new Error(`Metric ${id} does not apply to ${product.name}`);
    return product.series[id];
  }
  function currentValue(product, id) { return metricSeries(product, id).at(-1); }
  function normalizedScore(product, id, index = snapshotCount - 1) {
    if (product.id === "all") return mean(productList.map(item => normalizedScore(item, id, index)));
    if (metrics[id].children) return mean(childMetrics(product, id).map(childId => normalizedScore(product, childId, index)));
    return normalizeRaw(product, id, metricSeries(product, id)[index]);
  }
  function compositeScore(product, pillar) {
    validateWeights(pillar, pillar.weights);
    return Math.round(pillar.weights.reduce((total, [id, weight]) => total + normalizedScore(product, id) * weight, 0));
  }
  function validateWeights(pillar, weights) {
    if (!Array.isArray(weights) || !weights.length) {
      throw new FormulaValidationError("Include at least one metric in the formula.");
    }
    const seen = new Set();
    let total = 0;
    for (const term of weights) {
      if (!Array.isArray(term) || term.length !== 2) {
        throw new FormulaValidationError("Each formula input must contain a metric ID and a weight.");
      }
      const [id, weight] = term;
      if (!pillar.metrics.includes(id) || !Object.hasOwn(metrics, id)) {
        throw new FormulaValidationError(`Unknown or inapplicable metric: ${id}.`);
      }
      if (seen.has(id)) throw new FormulaValidationError(`Duplicate formula input: ${id}.`);
      if (!Number.isFinite(weight) || weight <= 0 || weight > 1) {
        throw new FormulaValidationError(`Weight for ${metricName(id)} must be greater than 0% and at most 100%. Uncheck it to exclude it.`);
      }
      seen.add(id);
      total += weight;
    }
    if (Math.abs(total - 1) > 1e-9) {
      throw new FormulaValidationError(`Included weights must total 100%; current total is ${formatPercent(total)}%.`);
    }
  }
  function exportFormulas() {
    return Object.fromEntries(pillars.map(pillar => [pillar.id, structuredClone(pillar.weights)]));
  }
  function restoreFormulas(formulas) {
    if (!formulas || typeof formulas !== "object" || Array.isArray(formulas) ||
        Object.keys(formulas).length !== pillars.length ||
        pillars.some(pillar => !Object.hasOwn(formulas, pillar.id))) {
      throw new FormulaValidationError("Saved formulas must contain exactly the current pillar IDs.");
    }
    for (const pillar of pillars) validateWeights(pillar, formulas[pillar.id]);
    for (const pillar of pillars) pillar.weights = structuredClone(formulas[pillar.id]);
  }
  function defaultFormula(pillarId) {
    if (!defaultWeights.has(pillarId)) throw new FormulaValidationError(`Unknown pillar: ${pillarId}.`);
    return structuredClone(defaultWeights.get(pillarId));
  }
  function dictionaryDefinitions() {
    return definitions.map(entry => {
      const pillar = pillars.find(item => item.scoreTerm === entry.id);
      if (!pillar) return entry;
      const names = listFormat.format(pillar.weights.map(([id]) => metricName(id)));
      const weights = pillar.weights.map(([id, weight]) => `${metricName(id)} ${formatPercent(weight)}%`).join(", ");
      const notes = (pillar.formulaNotes || []).filter(note => pillar.weights.some(([id]) => id === note.metric)).map(note => ` ${note.text}`).join("");
      return {
        ...entry,
        definition: `Weighted measure of ${names}, using normalized scores.`,
        source: `Active demo weights: ${weights}. Parent inputs average their applicable sub-metric scores equally. All uses equal product weighting. Metrics excluded from the formula remain visible as unweighted context. Intermediate precision is retained; only the final composite is rounded.${notes}`
      };
    });
  }
  function rating(score) {
    if (score >= 90) return "Excellent";
    if (score >= 80) return "High";
    if (score >= 70) return "Good";
    return "Needs Attention";
  }

  for (const pillar of pillars) validateWeights(pillar, pillar.weights);

  return { definitions, metrics, products, pillars, productList, definitionById, childMetrics, targetValue, normalizeRaw, metricSeries, currentValue, normalizedScore, compositeScore, rating, metricName, validateWeights, exportFormulas, restoreFormulas, defaultFormula, dictionaryDefinitions };
}
