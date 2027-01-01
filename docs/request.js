import { csvField, dateRange } from "./exchange.js";

const byId = id => document.getElementById(id);
const provider = byId("provider");
const first = byId("first");
const last = byId("last");
const error = byId("error");
const status = byId("status");
const preview = byId("preview");
const ranges = [];
const formatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
const pretty = date => formatter.format(new Date(date + "T00:00:00Z"));
const label = ({ start, end }) => start === end ? pretty(start) : `${pretty(start)} – ${pretty(end)}`;

function setupPeriod() {
  const params = new URLSearchParams(location.search);
  first.min = last.min = "1900-01-01";
  first.max = last.max = "2199-12-31";
  if (params.has("start") || params.has("end")) {
    if (params.getAll("start").length !== 1 || params.getAll("end").length !== 1 || !params.get("end")) {
      throw new Error("Include both dates in the schedule link.");
    }
    const period = dateRange(params.get("start"), params.get("end"));
    if (period.start < first.min || period.end > first.max) {
      throw new Error("Choose dates within 1900–2199.");
    }
    first.min = last.min = period.start;
    first.max = last.max = period.end;
    byId("period").textContent = label(period);
  }
  byId("entry").disabled = false;
}

try {
  setupPeriod();
} catch (e) {
  error.textContent = `Invalid schedule link. ${e.message} Ask your coordinator for a new link.`;
}

function updatePreview() {
  const name = provider.value.trim();
  // Keep provider names unambiguous in both the plain text and CSV importers.
  const invalid = /[\p{Cc}\p{Zl}\p{Zp}]|^[=+\-@＝＋－＠]|^\d{4}-\d{2}-\d{2}$/u.test(name);
  const message = invalid ? "Use your roster name without control characters or a leading formula sign." :
    !name ? "Enter your name as it appears on the schedule." : "";
  provider.setCustomValidity(message);
  error.textContent = invalid ? message : "";
  const pending = first.value || last.value || first.validity.badInput || last.validity.badInput;
  byId("clear-dates").hidden = !pending;
  byId("requests").hidden = !ranges.length;
  status.textContent = ranges.length && pending ? "Add or clear the new dates before sharing." : "";
  if (ranges.length && !name) error.textContent = message;
  preview.value = message ? "" : ranges.map(({ start, end }) =>
    `${name}: ${start}${start === end ? "" : " to " + end}`
  ).join("\n");
  for (const action of ["copy", "download", "email"]) {
    byId(action).disabled = !!pending || !preview.value;
  }
}

function renderRanges() {
  byId("ranges").replaceChildren(...ranges.map((range, index) => {
    const item = document.createElement("li");
    item.className = "row";
    item.textContent = label(range);
    const remove = document.createElement("button");
    remove.className = "btn";
    remove.type = "button";
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", "Remove " + label(range));
    remove.addEventListener("click", () => {
      ranges.splice(index, 1);
      renderRanges();
      first.focus();
      status.textContent = "Removed " + label(range) + ".";
    });
    item.append(remove);
    return item;
  }));
  updatePreview();
}

function clearDates() {
  first.value = last.value = "";
  first.focus();
  updatePreview();
}

byId("clear-dates").addEventListener("click", clearDates);
byId("request-form").addEventListener("input", updatePreview);
byId("request-form").addEventListener("submit", event => {
  event.preventDefault();
  updatePreview();
  if (!event.currentTarget.reportValidity()) return;
  try {
    const range = dateRange(first.value, last.value);
    if (ranges.some(other => other.start <= range.end && range.start <= other.end)) {
      error.textContent = "Some nights are already on the list. Remove the earlier entry or select different nights.";
      return;
    }
    ranges.push(range);
    ranges.sort((a, b) => a.start.localeCompare(b.start));
    clearDates();
    renderRanges();
    status.textContent = "Added " + label(range) + ".";
  } catch (e) {
    error.textContent = e.message;
  }
});

byId("copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(preview.value);
    status.textContent = "Copied. Paste the request into a message to your coordinator.";
  } catch {
    preview.focus();
    preview.select();
    status.textContent = "Copy the selected text to share it with your coordinator.";
  }
});

byId("download").addEventListener("click", () => {
  const rows = ranges.map(({ start, end }) => [provider.value.trim(), start, end].map(csvField).join(","));
  const csv = ["provider,start,end", ...rows, ""].join("\r\n");
  const file = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = "time-off.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

byId("email").addEventListener("click", () => {
  const body = encodeURIComponent(preview.value.replaceAll("\n", "\r\n"));
  status.textContent = "Check the dates and add your coordinator’s address in your mail app. If a draft doesn’t open, copy the text instead.";
  location.href = "mailto:?subject=Call%20schedule%20time%20off&body=" + body;
});
