import { createScoringModel, FormulaValidationError, formatPercent } from "./scoring.js";

const model = createScoringModel();
const { definitions, metrics, products, pillars, definitionById, childMetrics, targetValue, normalizedScore, metricSeries, currentValue, compositeScore, rating, metricName } = model;
const storageKey = "impact-scoring.formulas.v1";

const openPillars = new Set();
const openEditors = new Set();
const formulaDrafts = new Map();
const searchInput = document.getElementById("dictionary-search");
const entriesElement = document.getElementById("dictionary-entries");
const alphabetElement = document.getElementById("alphabet");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let selectedProduct = "all";
let activeLetter = "";

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}

function termLink(id, label) {
  return `<a href="#term-${id}" data-term="${id}">${escapeHTML(label)}</a>`;
}

// Longest-first matching prevents short aliases such as SLO from splitting full term names.
const aliases = definitions.flatMap(entry => [entry.name, ...(entry.aliases || [])].map(label => ({ label, id: entry.id })))
  .sort((a, b) => b.label.length - a.label.length);
const aliasLookup = new Map(aliases.map(alias => [alias.label.toLowerCase(), alias.id]));
const termPattern = new RegExp(`\\b(${aliases.map(alias => alias.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?!\\w)`, "gi");

function linkedText(text, currentId) {
  let result = "";
  let offset = 0;
  for (const match of text.matchAll(termPattern)) {
    result += escapeHTML(text.slice(offset, match.index));
    const id = aliasLookup.get(match[0].toLowerCase());
    result += id === currentId ? escapeHTML(match[0]) : termLink(id, match[0]);
    offset = match.index + match[0].length;
  }
  return result + escapeHTML(text.slice(offset));
}

function formattedValue(id, value) {
  if (id === "cost") return value >= 1000000 ? `$${(value / 1000000).toFixed(2).replace(/0$/, "")}M` : `$${Math.round(value / 1000)}K`;
  if (id === "availability") return value.toFixed(3).replace(/0$/, "");
  if (value >= 1000000) return `${Number((value / 1000000).toFixed(2))}M`;
  if (value >= 10000) return `${Number((value / 1000).toFixed(1))}K`;
  return value.toLocaleString("en-CA", { maximumFractionDigits: 1 });
}
function valueHTML(id, value) {
  const unit = metrics[id].unit;
  return `${formattedValue(id, value)}${unit === "%" ? "%" : ` <small class="${unit.length > 8 ? "long-unit" : ""}">${unit}</small>`}`;
}
function metricTarget(product, id) {
  const value = targetValue(product, id);
  const { direction, strict } = metrics[id];
  const comparator = direction === "down" ? (strict ? "<" : "≤") : (strict ? ">" : "≥");
  return { value, label: `${comparator} ${formattedValue(id, value)} ${metrics[id].unit}` };
}
function metricStatus(product, id) {
  const value = currentValue(product, id);
  const threshold = metricTarget(product, id).value;
  const { direction, strict } = metrics[id];
  const meets = direction === "up" ? (strict ? value > threshold : value >= threshold) : (strict ? value < threshold : value <= threshold);
  if (!meets) return "Warning";
  const exceptional = direction === "up" ? value >= threshold * 1.15 : value <= threshold * .7;
  return exceptional || (id === "availability" && value >= 99.99) ? "Excellent" : "Good";
}
function sparkline(product, id) {
  const series = metricSeries(product, id);
  const minimum = Math.min(...series);
  const maximum = Math.max(...series);
  const range = maximum - minimum || 1;
  const points = series.map((value, index) => [6 + index * 37.6, 46 - (value - minimum) / range * 36]);
  const line = points.map(point => point.join(",")).join(" ");
  const area = `6,52 ${line} 194,52`;
  const description = `Month-end snapshots, July to December. ${metrics[id].window}: ${series.map(value => formattedValue(id, value)).join(", ")} ${metrics[id].unit}. Scale ${formattedValue(id, minimum)} to ${formattedValue(id, maximum)}; not zero-based. Quarterly windows end at each snapshot.`;
  return `<svg class="sparkline" viewBox="0 0 200 56" role="img" aria-label="${escapeHTML(description)}">
    <line x1="6" y1="52" x2="194" y2="52" stroke="#e5eaf0"/>
    <polygon points="${area}" fill="var(--accent)" opacity=".08"/>
    <polyline points="${line}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${points[5][0]}" cy="${points[5][1]}" r="3" fill="var(--accent)"/>
  </svg><div class="chart-caption"><span>Jul → Dec</span><span>${formattedValue(id, minimum)}–${formattedValue(id, maximum)} ${metrics[id].unit}</span></div>`;
}
function renderMetric(product, id, pillar, parentId) {
  const status = metricStatus(product, id);
  const weighted = pillar.weights.some(([metricId]) => metricId === (parentId || id));
  const heading = parentId ? "h5" : "h4";
  const inputNote = parentId ? `${termLink("normalized-score", "Sub-score")}: ${normalizedScore(product, id).toFixed(1)} / 100 · 1/${childMetrics(product, parentId).length} of ${termLink(parentId, metricName(parentId))}${weighted ? "" : " · Context metric · Not weighted"}`
    : weighted ? `${termLink("normalized-score", "Score input")}: ${normalizedScore(product, id).toFixed(1)} / 100` : "Context metric · Not weighted";
  const aggregationNote = product.id === "all" ? (metrics[id].aggregate === "mean" ? "Mean of product medians, not a pooled median."
    : "Score: equal product average. Raw aggregation: see dictionary.") : "";
  return `<article class="metric" data-metric="${id}">
    <${heading}>${termLink(id, metricName(id))}</${heading}>
    <p class="metric-value">${valueHTML(id, currentValue(product, id))}</p>
    <p class="target">Demo target: ${escapeHTML(metricTarget(product, id).label)}</p>
    <p class="target">${escapeHTML(metrics[id].window)}</p>
    <span class="status ${status.toLowerCase()}">${status}</span>
    ${sparkline(product, id)}
    <p class="target">${inputNote}</p>
    ${aggregationNote ? `<p class="target">${aggregationNote}</p>` : ""}
  </article>`;
}
function renderMetricFamily(product, id, pillar) {
  if (!metrics[id].children || product.id === "all") return renderMetric(product, id, pillar);
  const children = childMetrics(product, id);
  const weight = pillar.weights.find(([metricId]) => metricId === id)?.[1];
  return `<section class="metric-family" data-parent="${id}" aria-label="${escapeHTML(metricName(id))} sub-metrics">
    <h4 class="family-heading">${termLink(id, metricName(id))} · ${normalizedScore(product, id).toFixed(1)} / 100 · ${weight === undefined ? "Context metric · Not weighted" : `${formatPercent(weight)}% of pillar`}</h4>
    <p class="family-note">${metrics[id].aggregate === "sum" ? `Combined volume: ${valueHTML(id, currentValue(product, id))}. ` : ""}Equal average of ${children.length} target-normalized sub-score${children.length === 1 ? "" : "s"}.${weight === undefined ? " No pillar contribution." : " One parent contribution."}${metrics[id].aggregate !== "sum" ? " Raw current and all-time counts are not added." : ""}</p>
    <div class="metrics">${children.map(childId => renderMetric(product, childId, pillar, id)).join("")}</div>
  </section>`;
}
function renderFormula(product, pillar) {
  const scoreLabel = definitionById.get(pillar.scoreTerm).aliases[0];
  const terms = pillar.weights.map(([id, weight], index) => {
    let input = `${termLink(id, metricName(id))} Score`;
    if (product.id !== "all" && metrics[id].children) {
      const children = childMetrics(product, id);
      input = `${termLink(id, metricName(id))} [(${children.map(childId => `${termLink(childId, metricName(childId))} Score`).join(" + ")}) / ${children.length}]`;
    }
    return `<span class="equation-term" data-formula-metric="${id}">${index === 0 ? "" : "+ "}(${input} × ${weight})</span>`;
  }).join("");
  const breakdown = pillar.weights.map(([id, weight]) => `${termLink(id, metricName(id))} ${formatPercent(weight)}%`).join(" · ");
  return `<div class="formula"><p class="formula-label">How this score is calculated · Active demo weights</p><div class="equation">${termLink(pillar.scoreTerm, scoreLabel)} = ${terms}</div><p class="formula-note">${breakdown}. All inputs are ${termLink("normalized-score", "normalized 0–100 scores")}. ${product.id === "all" ? "Each input is an equal average of the three product scores." : "Bracketed sub-metrics share the parent weight equally."}</p></div>`;
}
function renderFormulaEditor(pillar) {
  const draft = formulaDrafts.get(pillar.id);
  return `<details class="formula-editor" data-editor="${pillar.id}" ${openEditors.has(pillar.id) ? "open" : ""}>
    <summary>Edit formula for ${escapeHTML(pillar.title)}</summary>
    <p class="formula-note">Applies to every product. Included weights must total 100%. Uncheck an input to exclude it; its data and cards remain. Apply saves changes in this browser only. Parent sub-metrics continue to share their parent's weight equally.</p>
    <form data-formula="${pillar.id}" novalidate>
      <fieldset><legend>Included metrics and weights (%)</legend>
        ${pillar.metrics.map(id => {
          const weight = pillar.weights.find(([metricId]) => metricId === id)?.[1];
          const row = draft?.find(item => item.id === id);
          const included = row ? row.included : weight !== undefined;
          const value = row ? row.value : weight === undefined ? "" : formatPercent(weight);
          const inputId = `weight-${pillar.id}-${id}`;
          return `<div class="weight-row" data-weight-row="${id}">
            <label><input type="checkbox" data-include="${id}" ${included ? "checked" : ""}> ${escapeHTML(metricName(id))}</label>
            <label class="sr-only" for="${inputId}">${escapeHTML(metricName(id))} weight (%)</label>
            <input type="number" id="${inputId}" data-weight="${id}" min="0" max="100" step="any" value="${escapeHTML(value)}" ${included ? "" : "disabled"} aria-describedby="error-${pillar.id}">
            <span aria-hidden="true">%</span>
          </div>`;
        }).join("")}
      </fieldset>
      <p class="formula-error" id="error-${pillar.id}" role="alert" hidden></p>
      <div class="formula-actions"><button type="submit">Apply formula</button><button type="button" data-reset-formula="${pillar.id}">Reset to default</button></div>
    </form>
  </details>`;
}
function renderPillars() {
  openEditors.clear();
  document.querySelectorAll("[data-editor][open]").forEach(editor => openEditors.add(editor.dataset.editor));
  const product = products[selectedProduct];
  document.getElementById("pillars").innerHTML = pillars.map((pillar, index) => {
    const score = compositeScore(product, pillar);
    const open = openPillars.has(pillar.id);
    return `<article class="pillar ${pillar.id}">
      <h3><button class="band-toggle" id="toggle-${pillar.id}" type="button" aria-expanded="${open}" aria-controls="panel-${pillar.id}" data-pillar="${pillar.id}">
        <span class="band-title"><span class="pillar-index">Pillar ${index + 1}</span><span class="pillar-name">${escapeHTML(pillar.title)}</span></span>
        <span class="score"><svg class="score-ring" viewBox="0 0 44 44" aria-hidden="true"><circle class="ring-track" cx="22" cy="22" r="18"/><circle class="ring-value" cx="22" cy="22" r="18" pathLength="100" stroke-dasharray="${score} 100"/></svg>
        <span><span class="score-number">${score} <small>/ 100</small></span><span class="rating">${rating(score)}</span></span></span>
        <span class="chevron" aria-hidden="true"></span>
      </button></h3>
      <div class="summary">${pillar.summary.map(id => `<div class="summary-item">${termLink(id, metricName(id))}<strong>${valueHTML(id, currentValue(product, id))}</strong></div>`).join("")}</div>
      <div class="expansion ${open ? "open" : ""}" id="panel-${pillar.id}" role="region" aria-labelledby="toggle-${pillar.id}" ${open ? "" : "inert"}>
        <div class="expansion-inner">
          ${renderFormula(product, pillar)}
          ${renderFormulaEditor(pillar)}
          ${(pillar.groups || [{ metrics: pillar.metrics }]).map(group => `${group.title ? `<h4 class="metric-group-title">${group.title}</h4>${group.title === "Delivery" ? `<p class="family-note">Support satisfaction shares the ${termLink("csat", "CSAT / Support Satisfaction")} measure in Ease of Use; it is never a separate input.</p>` : ""}` : ""}<div class="metrics">${group.metrics.map(id => renderMetricFamily(product, id, pillar)).join("")}</div>`).join("")}
        </div>
      </div>
    </article>`;
  }).join("");
}
function renderDictionary() {
  const query = searchInput.value.trim().toLowerCase();
  const visible = model.dictionaryDefinitions().filter(entry => [entry.name, entry.tag, entry.product || "All products", entry.definition, entry.source, entry.target, ...(entry.aliases || [])].join(" ").toLowerCase().includes(query));
  const letters = new Set(visible.map(entry => entry.name[0]));
  if (!letters.has(activeLetter)) activeLetter = "";
  let lastLetter = "";
  entriesElement.innerHTML = visible.length ? visible.map(entry => {
    const letter = entry.name[0];
    const heading = letter !== lastLetter ? `<h3 class="letter-heading" id="letter-${letter}">${letter}</h3>` : "";
    lastLetter = letter;
    return `${heading}<article class="term" id="term-${entry.id}" tabindex="-1" aria-labelledby="name-${entry.id}">
      <h3 id="name-${entry.id}">${escapeHTML(entry.name)}</h3><span class="pillar-tag">${escapeHTML(entry.tag)}</span> <span class="pillar-tag">${escapeHTML(entry.product || "All products")}</span>
      <p>${linkedText(entry.definition, entry.id)}</p>
      <dl><dt>Data source / calculation</dt><dd>${linkedText(entry.source, entry.id)}</dd><dt>Target / unit</dt><dd>${linkedText(entry.target, entry.id)}</dd></dl>
    </article>`;
  }).join("") : '<p class="empty">No matching terms. Try another search or clear the search to see all entries.</p>';
  alphabetElement.innerHTML = Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ").map(letter => `<button type="button" data-letter="${letter}" aria-label="Jump to letter ${letter}" aria-pressed="${activeLetter === letter}" ${letters.has(letter) ? "" : "disabled"}>${letter}</button>`).join("");
  document.getElementById("term-count").textContent = `${visible.length} terms`;
  document.getElementById("clear-search").hidden = searchInput.value.length === 0;
}
function announce(message) { document.getElementById("announcement").textContent = message; }
function setActiveLetter(letter) {
  activeLetter = letter;
  alphabetElement.querySelectorAll("button").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.letter === letter)));
}
function scrollDictionaryTo(element) {
  entriesElement.scrollTo({ top: Math.max(0, entriesElement.scrollTop + element.getBoundingClientRect().top - entriesElement.getBoundingClientRect().top - 42), behavior: reducedMotion.matches ? "instant" : "smooth" });
}
function jumpToTerm(id, updateHash = true) {
  const definition = definitions.find(entry => entry.id === id);
  if (!definition) return;
  searchInput.value = "";
  renderDictionary();
  const term = document.getElementById(`term-${id}`);
  setActiveLetter(definition.name[0]);
  if (window.innerWidth <= 860) document.querySelector(".dictionary").scrollIntoView({ behavior: reducedMotion.matches ? "instant" : "smooth", block: "start" });
  term.focus({ preventScroll: true });
  scrollDictionaryTo(term);
  term.classList.add("highlight");
  if (updateHash) history.replaceState(null, "", `#term-${id}`);
  announce(`Data dictionary: ${definition.name}.`);
}

function formulaError(error) {
  return error instanceof FormulaValidationError || error instanceof SyntaxError ||
    (error instanceof DOMException && ["SecurityError", "QuotaExceededError"].includes(error.name));
}
function loadFormulas() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved !== null) model.restoreFormulas(JSON.parse(saved));
  } catch (error) {
    if (!formulaError(error)) throw error;
    const alert = document.getElementById("app-error");
    alert.textContent = `Saved formulas could not be loaded. Default formulas are shown. ${error.message} Apply or reset a formula to replace the saved configuration.`;
    alert.hidden = false;
  }
}
function saveFormula(pillar, weights, focusSelector) {
  try {
    model.validateWeights(pillar, weights);
    const formulas = model.exportFormulas();
    formulas[pillar.id] = weights;
    // Save first so a storage failure cannot leave an unsaved formula active.
    localStorage.setItem(storageKey, JSON.stringify(formulas));
    model.restoreFormulas(formulas);
  } catch (error) {
    if (!formulaError(error)) throw error;
    const alert = document.getElementById(`error-${pillar.id}`);
    alert.textContent = `Formula not applied. ${error.message}`;
    alert.hidden = false;
    return;
  }
  formulaDrafts.delete(pillar.id);
  document.getElementById("app-error").hidden = true;
  renderPillars();
  renderDictionary();
  document.querySelector(focusSelector).focus({ preventScroll: true });
  announce(`${pillar.title} formula saved in this browser. ${products[selectedProduct].name}: ${compositeScore(products[selectedProduct], pillar)} out of 100.`);
}
function rememberDraft(form) {
  formulaDrafts.set(form.dataset.formula, Array.from(form.querySelectorAll("[data-weight-row]"), row => ({
    id: row.dataset.weightRow,
    included: row.querySelector("[data-include]").checked,
    value: row.querySelector("[data-weight]").value
  })));
}

document.getElementById("product").addEventListener("change", event => {
  selectedProduct = event.target.value;
  renderPillars();
  announce(`${products[selectedProduct].name} selected. ${pillars.map(pillar => `${pillar.title}: ${compositeScore(products[selectedProduct], pillar)} out of 100`).join(". ")}.`);
});
document.getElementById("pillars").addEventListener("click", event => {
  const reset = event.target.closest("[data-reset-formula]");
  if (reset) {
    const pillar = pillars.find(item => item.id === reset.dataset.resetFormula);
    saveFormula(pillar, model.defaultFormula(pillar.id), `[data-reset-formula="${pillar.id}"]`);
    return;
  }
  const button = event.target.closest("[data-pillar]");
  if (!button) return;
  const id = button.dataset.pillar;
  const open = !openPillars.has(id);
  if (open) openPillars.add(id); else openPillars.delete(id);
  button.setAttribute("aria-expanded", String(open));
  const panel = document.getElementById(`panel-${id}`);
  panel.inert = !open;
  panel.classList.toggle("open", open);
});
document.getElementById("pillars").addEventListener("input", event => {
  const form = event.target.closest("form[data-formula]");
  if (!form) return;
  const checkbox = event.target.closest("[data-include]");
  if (checkbox) {
    const input = form.querySelector(`[data-weight="${checkbox.dataset.include}"]`);
    input.disabled = !checkbox.checked;
  }
  rememberDraft(form);
});
document.getElementById("pillars").addEventListener("submit", event => {
  const form = event.target.closest("form[data-formula]");
  if (!form) return;
  event.preventDefault();
  const pillar = pillars.find(item => item.id === form.dataset.formula);
  const weights = Array.from(form.querySelectorAll("[data-weight-row]"))
    .filter(row => row.querySelector("[data-include]").checked)
    .map(row => [row.dataset.weightRow, row.querySelector("[data-weight]").valueAsNumber / 100]);
  saveFormula(pillar, weights, `form[data-formula="${pillar.id}"] button[type="submit"]`);
});
document.addEventListener("click", event => {
  const link = event.target.closest("a[data-term]");
  if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  jumpToTerm(link.dataset.term);
});
searchInput.addEventListener("input", () => {
  renderDictionary();
  entriesElement.scrollTop = 0;
  announce(`${document.getElementById("term-count").textContent} match your search.`);
});
document.getElementById("clear-search").addEventListener("click", () => {
  searchInput.value = "";
  activeLetter = "";
  renderDictionary();
  entriesElement.scrollTop = 0;
  searchInput.focus();
  announce("Dictionary search cleared. All terms shown.");
});
alphabetElement.addEventListener("click", event => {
  const button = event.target.closest("button[data-letter]");
  if (!button || button.disabled) return;
  setActiveLetter(button.dataset.letter);
  const heading = document.getElementById(`letter-${activeLetter}`);
  scrollDictionaryTo(heading);
  announce(`Dictionary letter ${activeLetter}.`);
});
window.addEventListener("hashchange", () => {
  if (location.hash.startsWith("#term-")) jumpToTerm(location.hash.slice(6), false);
});
loadFormulas();
renderPillars();
renderDictionary();
if (location.hash.startsWith("#term-")) jumpToTerm(location.hash.slice(6), false);
