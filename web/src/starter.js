// Curated starter dashboards. Specs are plain chart specs over the semantic model; users fork them on first edit.
const w = (id, title, spec, size = 6, fact = "airline_monthly") => ({ id, title, spec: { fact, ...spec }, w: size });
const r = (id, title, spec, size = 6) => w(id, title, spec, size, "route_monthly");
const ic = (id, title, spec, size = 6) => w(id, title, spec, size, "intl_airline_monthly");
const ik = (id, title, spec, size = 6) => w(id, title, spec, size, "intl_country_quarterly");
const ip = (id, title, spec, size = 6) => w(id, title, spec, size, "intl_citypair_quarterly");

const y = (id, title, spec, size = 6) => w(id, title, spec, size, "airline_yearly");
const f = (id, title, spec, size = 6) => w(id, title, spec, size, "fleet_yearly");

export const STARTERS = [
  {
    id: "overview", name: "Air traffic overview", starter: true, widgets: [
      w("kpi", "Headline numbers (selected filters)", { measures: ["pax", "departures", "pax_load_factor", "cargo_t"] }, 12),
      w("pax-fy", "Passengers by fiscal year and segment", { dimensions: ["fy", "segment"], measures: ["pax"], viz: "bar" }),
      w("pax-month", "Monthly passengers, domestic vs international", { dimensions: ["period", "segment"], measures: ["pax"] }),
      w("top-airlines", "Passengers by airline", { dimensions: ["airline"], measures: ["pax"], sort: { by: "pax", dir: "desc" }, limit: 12 }),
      w("plf-fy", "Passenger load factor by fiscal year", { dimensions: ["fy", "segment"], measures: ["pax_load_factor"], viz: "line" }),
    ],
  },
  {
    id: "airlines", name: "Airline comparison", starter: true, widgets: [
      w("top5-time", "Top 5 airlines – monthly passengers", { dimensions: ["period", "airline"], measures: ["pax"], top: { dim: "airline", measure: "pax", n: 5 } }, 12),
      w("plf-airline", "Passenger load factor by airline", { dimensions: ["airline"], measures: ["pax_load_factor"], sort: { by: "pax_load_factor", dir: "desc" }, limit: 12 }),
      w("ppd-airline", "Passengers per departure by airline", { dimensions: ["airline"], measures: ["pax_per_departure"], sort: { by: "pax_per_departure", dir: "desc" }, limit: 12 }),
      w("heat", "Passengers: airline × fiscal year", { dimensions: ["fy", "airline"], measures: ["pax"], top: { dim: "airline", measure: "pax", n: 10 }, viz: "heatmap" }, 12),
    ],
  },
  {
    id: "load", name: "Load factor trends", starter: true, widgets: [
      w("plf-line", "Passenger load factor – top 5 airlines (domestic)", { dimensions: ["period", "airline"], measures: ["pax_load_factor"], top: { dim: "airline", measure: "pax", n: 5 }, filters: [{ dim: "segment", op: "in", values: ["Domestic"] }] }, 12),
      w("plf-seg", "Load factor by month, domestic vs international", { dimensions: ["period", "segment"], measures: ["pax_load_factor"] }),
      w("cap", "Capacity (available seat-km) by fiscal year", { dimensions: ["fy"], measures: ["ask"], viz: "bar" }),
      w("tbl", "Fiscal-year summary table", { dimensions: ["fy", "segment"], measures: ["pax", "departures", "pax_load_factor", "pax_per_departure"], viz: "table" }, 12),
    ],
  },
  {
    id: "patterns", name: "Seasons & side by side", starter: true, widgets: [
      w("pt-season", "Domestic seasons: month × fiscal year", { dimensions: ["month", "fy"], measures: ["pax", "pax_load_factor", "departures"], filters: [{ dim: "segment", op: "in", values: ["Domestic"] }], viz: "surface3d" }, 12),
      w("pt-airlines", "Every airline side by side", { dimensions: ["period", "airline"], measures: ["pax", "pax_load_factor", "departures"], viz: "multiples" }, 12),
      r("pt-routes", "Busiest routes side by side", { dimensions: ["period", "route"], measures: ["route_pax", "route_freight_t"], top: { dim: "route", measure: "route_pax", n: 24 }, viz: "multiples" }, 12),
    ],
  },
  {
    id: "quadrants", name: "Who stands where", starter: true, widgets: [
      w("qd-airlines", "Airlines: load factor vs passenger growth, domestic, 2024-25 (dot size = passengers)", { dimensions: ["airline"], measures: ["pax_load_factor", "pax_growth", "pax"], filters: [{ dim: "segment", op: "in", values: ["Domestic"] }, { dim: "fy", op: "in", values: ["2024-25"] }], viz: "quadrant" }, 12),
      y("qd-efficiency", "Airlines: passengers per aircraft vs staff per aircraft, 2024-25", { dimensions: ["airline"], measures: ["pax_per_aircraft", "staff_per_aircraft", "aircraft"], filters: [{ dim: "fy", op: "in", values: ["2024-25"] }], viz: "quadrant" }, 12),
      r("qd-routes", "Routes: passengers vs freight, 2024-25, top 40 routes", { dimensions: ["route"], measures: ["route_pax", "route_freight_t"], filters: [{ dim: "fy", op: "in", values: ["2024-25"] }], top: { dim: "route", measure: "route_pax", n: 40 }, viz: "quadrant" }, 12),
    ],
  },
  {
    id: "business", name: "Fleet, staff & money", starter: true, widgets: [
      y("bz-profit", "Net profit or loss by airline (₹ crore)", { dimensions: ["fy", "airline"], measures: ["fin_net"], top: { dim: "airline", measure: "fin_revenue", n: 8 }, viz: "heatmap" }, 12),
      y("bz-aircraft", "Aircraft by airline, 31 March", { dimensions: ["fy", "airline"], measures: ["aircraft"], top: { dim: "airline", measure: "aircraft", n: 8 }, viz: "bar" }),
      w("bz-types", "Aircraft by type, all airlines", { dimensions: ["fy", "aircraft_type"], measures: ["fleet_aircraft"], top: { dim: "aircraft_type", measure: "fleet_aircraft", n: 8 }, viz: "bar" }, 6, "fleet_yearly"),
      y("bz-revexp", "Operating revenue and expenses, all airlines (₹ crore)", { dimensions: ["fy"], measures: ["fin_revenue", "fin_expense"], viz: "bar" }, 12),
      w("bz-costs", "Where the money goes (₹ crore)", { dimensions: ["fy", "finance_item"], measures: ["item_expense"], filters: [{ dim: "finance_side", op: "in", values: ["Expenses"] }], viz: "bar" }, 6, "finance_yearly"),
      w("bz-staff", "Employees by job", { dimensions: ["fy", "staff_category"], measures: ["employees"], viz: "bar" }, 6, "staff_yearly"),
      y("bz-unit", "Revenue and cost per seat-km, all airlines (₹)", { dimensions: ["fy"], measures: ["revenue_per_ask", "cost_per_ask"], viz: "line" }, 12),
      y("bz-table", "Airline by airline, latest year", { dimensions: ["airline"], measures: ["aircraft", "staff", "fin_revenue", "fin_net", "fin_margin", "pax_per_aircraft", "pax_per_employee", "staff_per_aircraft"], filters: [{ dim: "fy", op: "in", values: ["2024-25"] }], sort: { by: "fin_revenue", dir: "desc" }, viz: "table" }, 12),
    ],
  },
  {
    id: "fleet", name: "Fleet by airline", starter: true, widgets: [
      f("fl-kpi", "Fleet at a glance (selected filters)", { measures: ["fleet_aircraft", "fleet_acquired", "fleet_disposed", "hours_per_day"] }, 12),
      f("fl-mix", "Fleet mix: aircraft type by airline, latest year", { dimensions: ["airline", "aircraft_type"], measures: ["fleet_aircraft"], filters: [{ dim: "fy", op: "in", values: ["2024-25"] }], top: { dim: "airline", measure: "fleet_aircraft", n: 10 }, viz: "bar" }, 12),
      f("fl-tree-airline", "Fleet size by airline, latest year (box area = aircraft)", { dimensions: ["airline"], measures: ["fleet_aircraft", "fleet_acquired", "fleet_disposed"], filters: [{ dim: "fy", op: "in", values: ["2024-25"] }], viz: "treemap" }),
      f("fl-tree-type", "Fleet size by aircraft type, latest year (box area = aircraft)", { dimensions: ["aircraft_type"], measures: ["fleet_aircraft", "fleet_acquired", "fleet_disposed"], filters: [{ dim: "fy", op: "in", values: ["2024-25"] }], viz: "treemap" }),
      f("fl-growth", "Fleet growth by airline, 31 March", { dimensions: ["fy", "airline"], measures: ["fleet_aircraft"], top: { dim: "airline", measure: "fleet_aircraft", n: 6 }, viz: "line" }),
      f("fl-heat", "Aircraft type × airline, latest year", { dimensions: ["airline", "aircraft_type"], measures: ["fleet_aircraft"], filters: [{ dim: "fy", op: "in", values: ["2024-25"] }], top: { dim: "airline", measure: "fleet_aircraft", n: 10 }, viz: "heatmap" }),
      f("fl-churn", "Aircraft acquired and disposed of, all airlines", { dimensions: ["fy"], measures: ["fleet_acquired", "fleet_disposed"], viz: "bar" }),
      f("fl-hours", "Flying hours per aircraft per day, by airline", { dimensions: ["fy", "airline"], measures: ["hours_per_day"], top: { dim: "airline", measure: "fleet_aircraft", n: 6 }, viz: "line" }),
      f("fl-table", "Airline by aircraft type, latest year", { dimensions: ["airline", "aircraft_model"], measures: ["fleet_aircraft", "fleet_acquired", "fleet_disposed", "fleet_departures", "fleet_hours", "hours_per_day"], filters: [{ dim: "fy", op: "in", values: ["2024-25"] }], sort: { by: "fleet_aircraft", dir: "desc" }, viz: "table" }, 12),
    ],
  },
  {
    id: "routes", name: "Routes & airports", starter: true, widgets: [
      r("rt-kpi", "Domestic passengers on city pairs (selected filters)", { measures: ["route_pax", "route_freight_t", "route_mail_t"] }, 12),
      r("rt-top", "Busiest routes (both directions)", { dimensions: ["route"], measures: ["route_pax"], sort: { by: "route_pax", dir: "desc" }, limit: 15 }),
      r("rt-origin", "Busiest cities by departing passengers", { dimensions: ["origin_city"], measures: ["route_pax"], sort: { by: "route_pax", dir: "desc" }, limit: 15 }),
      r("rt-tree", "Every city by departing passengers (box area = passengers)", { dimensions: ["origin_city"], measures: ["route_pax"], viz: "treemap" }, 12),
      r("rt-trend", "Top 5 routes – monthly passengers", { dimensions: ["period", "route"], measures: ["route_pax"], top: { dim: "route", measure: "route_pax", n: 5 } }, 12),
      r("rt-heat", "Passengers: route × fiscal year (top 12 routes)", { dimensions: ["fy", "route"], measures: ["route_pax"], top: { dim: "route", measure: "route_pax", n: 12 }, viz: "heatmap" }, 12),
      r("rt-freight", "Freight by route (tonnes, 2018 onward)", { dimensions: ["route"], measures: ["route_freight_t"], sort: { by: "route_freight_t", dir: "desc" }, limit: 12 }),
      r("rt-tbl", "Top routes table", { dimensions: ["route"], measures: ["route_pax", "route_freight_t", "route_mail_t"], sort: { by: "route_pax", dir: "desc" }, limit: 25, viz: "table" }),
    ],
  },
  {
    id: "routes3d", name: "City to city in 3D", starter: true, widgets: [
      r("r3-blocks", "Origin city × destination city", { dimensions: ["origin_city", "destination_city"], measures: ["route_pax", "route_freight_t", "route_mail_t"], viz: "bar3d" }, 12),
      r("r3-map", "The same traffic on the map", { dimensions: ["origin_city", "destination_city"], measures: ["route_pax", "route_freight_t", "route_mail_t"], viz: "map3d" }, 12),
      r("r3-tbl", "Busiest city pairs, each direction", { dimensions: ["origin_city", "destination_city"], measures: ["route_pax", "route_freight_t", "route_mail_t"], sort: { by: "route_pax", dir: "desc" }, limit: 50, viz: "table" }, 12),
    ],
  },
  {
    id: "international", name: "International traffic", starter: true, widgets: [
      ic("in-kpi", "International passengers and freight (selected filters)", { measures: ["intl_pax", "intl_freight_t"] }, 12),
      ic("in-month", "Monthly passengers, to vs from India", { dimensions: ["period", "direction"], measures: ["intl_pax"] }, 12),
      ic("in-share", "Indian vs foreign carriers, by fiscal year", { dimensions: ["fy", "carrier_origin"], measures: ["intl_pax"], viz: "bar" }),
      ic("in-carriers", "Busiest carriers", { dimensions: ["carrier"], measures: ["intl_pax"], sort: { by: "intl_pax", dir: "desc" }, limit: 15 }),
      ik("in-countries", "Busiest countries", { dimensions: ["country"], measures: ["intl_pax"], sort: { by: "intl_pax", dir: "desc" }, limit: 15 }),
      ip("in-routes", "Busiest international routes", { dimensions: ["route"], measures: ["intl_pax"], sort: { by: "intl_pax", dir: "desc" }, limit: 15 }),
      ik("in-heat", "Passengers: country × fiscal year (top 12 countries)", { dimensions: ["fy", "country"], measures: ["intl_pax"], top: { dim: "country", measure: "intl_pax", n: 12 }, viz: "heatmap" }, 12),
      ik("in-freight", "Freight by country (tonnes)", { dimensions: ["country"], measures: ["intl_freight_t"], sort: { by: "intl_freight_t", dir: "desc" }, limit: 12 }),
      ic("in-tbl", "Carrier table", { dimensions: ["carrier"], measures: ["intl_pax", "intl_freight_t"], sort: { by: "intl_pax", dir: "desc" }, limit: 25, viz: "table" }),
    ],
  },
];
