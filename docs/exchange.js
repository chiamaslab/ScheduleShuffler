import { date, day, days, weekday } from "./model.js";

// Each request covers whole call nights, including both endpoints.
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

function validDate(value) {
  if (!isoDate.test(value) || value.startsWith("0000")) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.valueOf()) && date.toISOString().startsWith(value);
}

export function dateRange(start, end = "") {
  if (!validDate(start) || (end && !validDate(end))) {
    throw new Error("Use valid dates in YYYY-MM-DD format.");
  }
  if (end && end < start) throw new Error("End date is before start date.");
  return { start, end: end || start };
}

// One record per line. A quoted field may contain delimiters and doubled quotes.
function fields(line) {
  const separator = line.includes("\t") ? "\t" : ",";
  const result = [];
  let offset = 0;
  while (offset <= line.length) {
    while (line[offset] === " ") offset++;
    let value = "";
    if (line[offset] === '"') {
      offset++;
      while (true) {
        if (offset === line.length) throw new Error("Unclosed quote.");
        const char = line[offset++];
        if (char !== '"') value += char;
        else if (line[offset] === '"') {
          value += '"';
          offset++;
        } else break;
      }
      while (line[offset] === " ") offset++;
      if (offset < line.length && line[offset] !== separator) {
        throw new Error("Unexpected text after closing quote.");
      }
    } else {
      while (offset < line.length && line[offset] !== separator) {
        if (line[offset] === '"') throw new Error("Unexpected quote.");
        value += line[offset++];
      }
    }
    result.push(value.trim());
    offset++;
  }
  return result;
}

const normalize = name => name.trim().normalize().toLowerCase();

export function parseRequests(text, providers, defaultProviderId = "") {
  const names = new Map();
  for (const { id, name } of providers) {
    const key = normalize(name);
    names.set(key, names.has(key) ? null : id);
  }
  const requests = [];
  const errors = [];
  const seen = new Set();
  let first = true;
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n?|\n/);
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    const mayBeHeader = first;
    first = false;
    try {
      let name;
      let dates;
      const separator = line.lastIndexOf(":");
      if (separator >= 0 && separator > line.lastIndexOf(",") && !line.includes("\t")) {
        name = line.slice(0, separator).trim();
        dates = [line.slice(separator + 1).trim()];
      } else {
        dates = fields(line);
        if (mayBeHeader && /^(?:(?:provider|name),)?(?:date|start(?:,end)?)$/.test(
          dates.map(normalize).join(",")
        )) continue;
        if (!isoDate.test(dates[0]) && dates.length >= 2) name = dates.shift();
      }
      if (dates.length === 1) dates = dates[0].split(/\s+to\s+/i);
      if (dates.length > 2) {
        throw new Error("Use one request per line. Quote names containing commas.");
      }
      let provider = defaultProviderId;
      if (name !== undefined) {
        provider = names.get(normalize(name));
        if (!name || provider === undefined) throw new Error("Unknown or missing provider name.");
        if (provider === null) throw new Error("More than one provider matches that name.");
      } else if (!providers.some(p => p.id === provider)) {
        throw new Error("Select a provider or include a name on this line.");
      }
      const range = dateRange(...dates);
      const key = JSON.stringify([provider, range.start, range.end]);
      if (!seen.has(key)) requests.push({ provider, ...range });
      seen.add(key);
    } catch (error) {
      errors.push(`Line ${index + 1} — ${error.message}`);
    }
  }
  if (!requests.length && !errors.length) errors.push("Enter at least one request.");
  return { requests, errors };
}

export function csvField(value) {
  // Quotation alone does not stop spreadsheets from interpreting formulas.
  let text = String(value);
  if (/^[\t\r\n]|^\s*[=+\-@＝＋－＠]/u.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function scheduleCSV(rows) {
  const lines = ["Start,End,Shift,Provider,Locked"];
  for (const { start, end, type, provider, locked } of rows) {
    lines.push([start, end, type, provider, locked ? "Yes" : "No"].map(csvField).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}

function tableCSV(rows) {
  return rows.map(row => row.map(value => csvField(value ?? "")).join(",")).join("\r\n") + "\r\n";
}

// Expand each audited card into its call nights. A blank cell means that
// service has no shift on that date. Parallel services get separate columns.
export function dailyCSV(plan, cards) {
  const first = day(plan.start);
  const columns = new Map(plan.types.map((type, i) => [type.id, i + 2]));
  const names = new Map(plan.providers.map(p => [p.id, p.name]));
  const rows = Array.from({ length: day(plan.end) - first + 1 }, (_, i) => [
    date(first + i), days[weekday(first + i)], ...plan.types.map(() => ""),
  ]);
  for (const card of cards) {
    const provider = names.get(plan.assignments[card.id]);
    if (!provider) throw new Error("The schedule is incomplete.");
    const end = day(card.end);
    for (let n = day(card.start); n <= end; n++) {
      rows[n - first][columns.get(card.type)] = provider;
    }
  }
  return tableCSV([["Date", "Day", ...plan.types.map(t => t.name)], ...rows]);
}

// Numeric zero is meaningful for adjacent shifts. Leave missing samples
// blank and report the pooled team statistics supplied by the calculator.
export function statsCSV(plan, stats) {
  const header = [
    "Provider", "Cards", "Nights", "Time off requests", "Requests met", "Percent met",
    "Breaks", "Average days off", "Minimum days off", "Maximum days off",
    ...plan.types.map(t => "Cards - " + t.name),
  ];
  const values = (name, row) => [
    name, row.cards, row.nights, row.requests, row.met,
    row.requests > 0 && row.met != null ? (100 * row.met / row.requests).toFixed(1) + "%" : "",
    row.breaks, row.average == null ? "" : row.average.toFixed(2), row.min, row.max,
    ...plan.types.map(t => row.byType?.[t.id]),
  ];
  return tableCSV([
    header, ...stats.providers.map(p => values(p.name, p)), values("Team total", stats.team),
  ]);
}

function calendarText(text) {
  return text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replace(/[\\;,]/g, "\\$&").replace(/\r\n?|\n/g, "\\n");
}

// A continuation line starts with a space, which counts toward its 75 octets.
function fold(line) {
  let output = "";
  let length = 0;
  for (const char of line) {
    const code = char.codePointAt(0);
    const bytes = code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
    if (length + bytes > 75) {
      output += "\r\n ";
      length = 1;
    }
    output += char;
    length += bytes;
  }
  return output;
}

export function scheduleICS(rows) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//ScheduleShuffler//On-call//EN"];
  for (const { id, start, end, type, provider } of rows) {
    const range = dateRange(start, end);
    // Date-only DTEND is exclusive. UTC arithmetic avoids DST and local date shifts.
    const next = new Date(range.end + "T00:00:00Z");
    next.setUTCDate(next.getUTCDate() + 1);
    if (next.getUTCFullYear() > 9999) throw new Error("Calendar end date is out of range.");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${start}-${encodeURIComponent(id)}@scheduleshuffler.local`,
      "DTSTAMP:" + stamp,
      "DTSTART;VALUE=DATE:" + start.replaceAll("-", ""),
      "DTEND;VALUE=DATE:" + next.toISOString().slice(0, 10).replaceAll("-", ""),
      "SUMMARY:" + calendarText(`${type} — ${provider}`),
      "TRANSP:TRANSPARENT",
      "END:VEVENT"
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
