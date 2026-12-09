// ---------- Helpers ----------
const $ = id => document.getElementById(id);
const sum = a => a.reduce((s, x) => s + x, 0);
const fmt = n => Math.round(n).toLocaleString("en-US");
const pct = (part, total) => (total ? part / total * 100 : 0);

const PAGE_SIZE = 10;
let DATA = [], ROADS = [], HOURS = [], DAYS = [];
let currentRoad = "All", trendMode = "volume", page = 1, rowsNow = [];
let hourChart, vehicleChart, roadChart, trendChart;
let stats = { raw: 0, valid: 0, removed: 0 };

// ---------- Load and clean the CSV ----------
async function loadData() {
  const res = await fetch("data.csv");
  if (!res.ok) throw new Error("Could not load data.csv");
  const text = await res.text();
  const lines = text.trim().split(/\r?\n/);
  const head = lines[0].split(",").map(h => h.trim());
  const raw = lines.slice(1).map(l => {
    const c = l.split(",");
    const o = {};
    head.forEach((h, i) => (o[h] = (c[i] ?? "").trim()));
    return o;
  });
  stats.raw = raw.length;
  DATA = raw.map(r => ({
    road: r.road_name, location: r.location, date: r.date, time: r.time,
    vehicle: r.vehicle_type,
    volume: r.traffic_volume === "" ? NaN : Number(r.traffic_volume),
    speed: r.average_speed === "" ? NaN : Number(r.average_speed),
    accidents: r.accident_count === "" ? NaN : Number(r.accident_count)
  })).filter(d =>
    d.road && d.date && d.time && d.vehicle &&
    Number.isFinite(d.volume) && d.volume >= 0 &&
    Number.isFinite(d.speed) && d.speed > 0 && d.speed <= 200 &&
    Number.isInteger(d.accidents) && d.accidents >= 0
  );
  stats.valid = DATA.length;
  stats.removed = stats.raw - stats.valid;
  ROADS = [...new Set(DATA.map(d => d.road))];
  HOURS = [...new Set(DATA.map(d => d.time))].sort();
  DAYS = [...new Set(DATA.map(d => d.date))].sort();
  VEHICLES = [...new Set(DATA.map(d => d.vehicle))];
}
let VEHICLES = [];

const dayLabel = d => new Date(d + "T00:00:00").toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
const groupSum = (rows, keyFn, valFn) => {
  const m = new Map();
  rows.forEach(r => m.set(keyFn(r), (m.get(keyFn(r)) || 0) + valFn(r)));
  return m;
};
const weightedSpeed = rows => sum(rows.map(d => d.speed * d.volume)) / (sum(rows.map(d => d.volume)) || 1);

// ---------- Charts (created once, updated later) ----------
function makeCharts() {
  const title = text => ({ display: true, text });
  const axis = text => ({ display: true, title: { display: true, text } });
  const palette = ["#0e7c86", "#3d5a80", "#f2a33a", "#d1495b"];

  hourChart = new Chart($("hourChart"), { type: "bar",
    data: { labels: HOURS, datasets: [{ label: "Vehicles", data: [], backgroundColor: "#0e7c86" }] },
    options: { responsive: true, maintainAspectRatio: false,
      plugins: { title: title("Traffic volume by hour"), legend: { display: true } },
      scales: { x: axis("Hour of the day"), y: { beginAtZero: true, title: { display: true, text: "Vehicles" } } } } });

  vehicleChart = new Chart($("vehicleChart"), { type: "pie",
    data: { labels: VEHICLES, datasets: [{ data: [], backgroundColor: palette }] },
    options: { responsive: true, maintainAspectRatio: false,
      plugins: { title: title("Share of traffic by vehicle type (%)"), legend: { display: true, position: "bottom" } } } });

  roadChart = new Chart($("roadChart"), { type: "bar",
    data: { labels: ROADS, datasets: [{ label: "Accidents",
      data: ROADS.map(r => sum(DATA.filter(d => d.road === r).map(d => d.accidents))),
      backgroundColor: "#d1495b" }] },
    options: { responsive: true, maintainAspectRatio: false,
      plugins: { title: title("Total accidents per road"), legend: { display: true } },
      scales: { x: axis("Road"), y: { beginAtZero: true, title: { display: true, text: "Accidents" } } } } });

  trendChart = new Chart($("trendChart"), { type: "line",
    data: { labels: DAYS.map(dayLabel), datasets: [{ label: "Vehicles", data: [], borderColor: "#3d5a80",
      backgroundColor: "#3d5a80", tension: .25, pointRadius: 4 }] },
    options: { responsive: true, maintainAspectRatio: false,
      plugins: { title: title("Daily traffic trend"), legend: { display: true } },
      scales: { x: axis("Date (November 2026)"), y: { beginAtZero: true, title: { display: true, text: "Vehicles" } } } } });
}

// ---------- Render: filter, calculate, display, update ----------
function render(road) {
  currentRoad = road;
  const rows = road === "All" ? DATA : DATA.filter(d => d.road === road);
  rowsNow = rows;
  const scope = road === "All" ? "all roads" : road;

  // KPIs
  const byHour = groupSum(rows, d => d.time, d => d.volume);
  const hourVals = HOURS.map(h => byHour.get(h) || 0);
  const totalVol = sum(hourVals);
  const peakIdx = hourVals.indexOf(Math.max(...hourVals));
  const kpis = [
    ["Total traffic volume", fmt(totalVol)],
    ["Average speed", weightedSpeed(rows).toFixed(1) + " km/h"],
    ["Total accidents", fmt(sum(rows.map(d => d.accidents)))],
    ["Peak hour", HOURS[peakIdx]],
    ["Records", fmt(rows.length)]
  ];
  $("kpis").innerHTML = kpis.map(([l, v]) =>
    `<div class="col-6 col-md-4 col-xl"><div class="card kpi p-3 h-100"><small>${l}</small><div class="value">${v}</div></div></div>`).join("");

  // Chart 1: volume by hour
  hourChart.data.datasets[0].data = hourVals;
  hourChart.data.datasets[0].backgroundColor = HOURS.map((_, i) => (i === peakIdx ? "#f2a33a" : "#0e7c86"));
  const lowIdx = hourVals.indexOf(Math.min(...hourVals));
  $("hourText").textContent = `Finding (${scope}): traffic peaks at ${HOURS[peakIdx]} with ${fmt(hourVals[peakIdx])} vehicles ` +
    `(${pct(hourVals[peakIdx], totalVol).toFixed(1)}% of the total) and is lowest at ${HOURS[lowIdx]}. Source: simulated dataset.`;

  // Chart 2: vehicle distribution
  const byVeh = groupSum(rows, d => d.vehicle, d => d.volume);
  const vehVals = VEHICLES.map(v => +pct(byVeh.get(v) || 0, totalVol).toFixed(1));
  vehicleChart.data.datasets[0].data = vehVals;
  const topV = vehVals.indexOf(Math.max(...vehVals));
  $("vehicleText").textContent = `Finding (${scope}): ${VEHICLES[topV]} is the most common vehicle type with ${vehVals[topV]}% of the traffic. ` +
    `Source: simulated dataset.`;

  // Chart 3: accidents per road (all roads, selected road highlighted)
  roadChart.data.datasets[0].backgroundColor = ROADS.map(r => (road === "All" || r === road ? "#d1495b" : "#e6b9c0"));
  const accAll = roadChart.data.datasets[0].data;
  const hi = accAll.indexOf(Math.max(...accAll)), lo = accAll.indexOf(Math.min(...accAll));
  $("roadText").textContent = `Finding: ${ROADS[hi]} has the most accidents (${accAll[hi]}) and ${ROADS[lo]} the fewest (${accAll[lo]}). ` +
    `The chart always shows every road so they can be compared. Source: simulated dataset.`;

  updateTrend();
  page = 1;
  renderTable();
  $("recordInfo").textContent = `${fmt(stats.raw)} raw records, ${fmt(stats.removed)} removed during cleaning, ${fmt(stats.valid)} valid records used.`;
  [hourChart, vehicleChart, roadChart].forEach(c => c.update());
}

function updateTrend() {
  const rows = rowsNow;
  const scope = currentRoad === "All" ? "all roads" : currentRoad;
  let vals, label, ytitle;
  if (trendMode === "volume") {
    const m = groupSum(rows, d => d.date, d => d.volume);
    vals = DAYS.map(d => m.get(d) || 0);
    label = "Vehicles per day"; ytitle = "Vehicles";
    const hi = vals.indexOf(Math.max(...vals)), lo = vals.indexOf(Math.min(...vals));
    $("trendText").textContent = `Finding (${scope}): the busiest day is ${dayLabel(DAYS[hi])} (${fmt(vals[hi])} vehicles) and the quietest is ` +
      `${dayLabel(DAYS[lo])} (${fmt(vals[lo])}). Fridays show clearly lower traffic. Source: simulated dataset.`;
  } else {
    vals = DAYS.map(day => +weightedSpeed(rows.filter(d => d.date === day)).toFixed(1));
    label = "Average speed (km/h)"; ytitle = "km/h";
    const lo = vals.indexOf(Math.min(...vals)), hi = vals.indexOf(Math.max(...vals));
    $("trendText").textContent = `Finding (${scope}): traffic is slowest on ${dayLabel(DAYS[lo])} (${vals[lo]} km/h) and fastest on ` +
      `${dayLabel(DAYS[hi])} (${vals[hi]} km/h). Speed falls when volume rises. Source: simulated dataset.`;
  }
  trendChart.data.datasets[0].data = vals;
  trendChart.data.datasets[0].label = label;
  trendChart.options.scales.y.title.text = ytitle;
  trendChart.update();
}

// ---------- Table with pagination ----------
function renderTable() {
  const pages = Math.max(1, Math.ceil(rowsNow.length / PAGE_SIZE));
  page = Math.min(Math.max(page, 1), pages);
  const slice = rowsNow.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  $("tbody").innerHTML = slice.map(d =>
    `<tr><td>${d.road}</td><td>${d.location}</td><td>${d.date}</td><td>${d.time}</td><td>${d.vehicle}</td>` +
    `<td class="text-end">${fmt(d.volume)}</td><td class="text-end">${d.speed.toFixed(1)}</td><td class="text-end">${d.accidents}</td></tr>`).join("");
  $("pageInfo").textContent = `Page ${page} of ${pages} (${fmt(rowsNow.length)} records)`;
  $("prevBtn").disabled = page <= 1;
  $("nextBtn").disabled = page >= pages;
}

// ---------- Extra controls ----------
function setTrend(mode) {
  trendMode = mode;
  $("trendVolume").className = "btn " + (mode === "volume" ? "btn-primary" : "btn-outline-primary");
  $("trendSpeed").className = "btn " + (mode === "speed" ? "btn-primary" : "btn-outline-primary");
  $("trendVolume").setAttribute("aria-pressed", mode === "volume");
  $("trendSpeed").setAttribute("aria-pressed", mode === "speed");
  updateTrend();
}

function downloadCSV() {
  const head = "road_name,location,date,time,vehicle_type,traffic_volume,average_speed,accident_count";
  const body = rowsNow.map(d => [d.road, d.location, d.date, d.time, d.vehicle, d.volume, d.speed, d.accidents].join(","));
  const blob = new Blob([[head, ...body].join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "traffic_filtered.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}

// ---------- Start ----------
window.addEventListener("DOMContentLoaded", async () => {
  try {
    await loadData();
    ["All", ...ROADS].forEach(r => $("roadFilter").add(new Option(r === "All" ? "All roads" : r, r)));
    $("roadFilter").addEventListener("change", e => render(e.target.value));
    $("resetBtn").addEventListener("click", () => { $("roadFilter").value = "All"; render("All"); });
    $("downloadBtn").addEventListener("click", downloadCSV);
    $("trendVolume").addEventListener("click", () => setTrend("volume"));
    $("trendSpeed").addEventListener("click", () => setTrend("speed"));
    $("prevBtn").addEventListener("click", () => { page--; renderTable(); });
    $("nextBtn").addEventListener("click", () => { page++; renderTable(); });
    makeCharts();
    render("All");
  } catch (err) {
    const box = $("errorBox");
    box.textContent = "The data could not be loaded. Open the site with Live Server or GitHub Pages (not by double-clicking index.html). " + err.message;
    box.classList.remove("d-none");
  }
});
