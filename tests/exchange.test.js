import { test } from "node:test";
import assert from "node:assert/strict";
import { csvField, dailyCSV, parseRequests, scheduleCSV, scheduleICS, statsCSV } from "../docs/exchange.js";
import { presets, sample, validate } from "../docs/model.js";

const providers = [
  { name: "Dr Stone", id: "p1" },
  { name: 'Lee, "Jo"', id: "p2" },
];

test("import accepts quoted CSV, CRLF, optional end dates and a header", () => {
  const result = parseRequests(
    '\uFEFFProvider,Start,End\r\n"Lee, ""Jo""",2028-02-29,2028-03-01\r\n dr stone , 2027-12-02 ,\r\n',
    providers,
  );
  assert.deepEqual(result, {
    requests: [
      { provider: "p2", start: "2028-02-29", end: "2028-03-01" },
      { provider: "p1", start: "2027-12-02", end: "2027-12-02" },
    ],
    errors: [],
  });
});

test("import accepts spreadsheet and text rows, deduplicating identical requests", () => {
  const result = parseRequests(
    'provider\tstart\tend\nDr Stone\t2027-04-02\t2027-04-05\n' +
    'Dr Stone: 2027-04-02 to 2027-04-05\nDr Stone: 2027-04-06\n"Lee, ""Jo"""\t2027-04-06',
    providers,
  );
  assert.deepEqual(result, {
    requests: [
      { provider: "p1", start: "2027-04-02", end: "2027-04-05" },
      { provider: "p1", start: "2027-04-06", end: "2027-04-06" },
      { provider: "p2", start: "2027-04-06", end: "2027-04-06" },
    ],
    errors: [],
  });
});

test("CSV fields from the request form round trip with commas, colons and quotes", () => {
  const name = 'Lee, Jo: "on-call"';
  const csv = [name, "2028-02-29", "2028-03-01"].map(csvField).join(",");
  assert.deepEqual(parseRequests(csv, [{ id: "p", name }]), {
    requests: [{ provider: "p", start: "2028-02-29", end: "2028-03-01" }],
    errors: [],
  });
});

test("a selected provider supplies missing names for pasted dates and ranges", () => {
  assert.deepEqual(parseRequests(
    "2027-01-01\n2027-02-01 to 2027-02-03\n2027-04-01,2027-04-03\nDr Stone: 2027-01-01",
    providers, "p2",
  ), {
    requests: [
      { provider: "p2", start: "2027-01-01", end: "2027-01-01" },
      { provider: "p2", start: "2027-02-01", end: "2027-02-03" },
      { provider: "p2", start: "2027-04-01", end: "2027-04-03" },
      { provider: "p1", start: "2027-01-01", end: "2027-01-01" },
    ],
    errors: [],
  });
  assert.equal(parseRequests("2027-01-01", providers).errors.length, 1);
  assert.equal(parseRequests("2027-01-01", providers, "unknown").errors.length, 1);
});

test("invalid imports report line numbers without guessing dates or providers", () => {
  const rows = [
    "Provider,Start,End", "",
    "Dr Stone,2027-02-29", "Dr Stone: 2027-12-04 to 2027-12-03",
    "Someone Else: 2027-01-01", "Please give me March 13", "Dr Stone,03/04/2027",
    'Dr "Stone,2027-01-01', '"Dr Stone"x,2027-01-01', '"Dr Stone,2027-01-01',
    "Dr Stone,2027-01-01,2027-01-02,2027-01-03", "2027-02-00", ",2027-01-02",
  ];
  const { requests, errors } = parseRequests(rows.join("\n"), providers, "p1");
  assert.deepEqual(requests, []);
  assert.equal(errors.length, rows.length - 2);
  errors.forEach((error, i) => assert.ok(error.startsWith(`Line ${i + 3} `)));
  assert.equal(parseRequests("provider,start,end", providers).errors.length, 1);
  const ambiguous = [...providers, { name: "Dr STONE", id: "other" }];
  assert.equal(parseRequests("Dr Stone: 2027-04-02", ambiguous).errors.length, 1);
});

const card = {
  id: "weekend_1", type: "Weekend", provider: 'Lee, "Jo"', locked: true,
  start: "2027-12-29", end: "2027-12-31",
};

test("CSV quotes names and protects formula-like cells", () => {
  assert.equal(scheduleCSV([card, { ...card, type: "=1+2", provider: " @SUM(A1)", locked: false }]),
    'Start,End,Shift,Provider,Locked\r\n' +
    '"2027-12-29","2027-12-31","Weekend","Lee, ""Jo""","Yes"\r\n' +
    '"2027-12-29","2027-12-31","\'=1+2","\' @SUM(A1)","No"\r\n');
});

test("daily CSV includes leap day, clipped blocks, simultaneous calls and uncovered nights", () => {
  const plan = {
    ...sample(), start: "2028-02-28", end: "2028-03-03", minRest: 0, locks: {},
    providers: providers.map(p => ({ ...p, quotas: {} })),
    off: [{ provider: "p1", start: "2027-11-05", end: "2027-11-06" }],
    types: [
      { id: "long", name: "Primary", starts: [6], span: 4, sameRest: 0 },
      { id: "backup", name: '=Backup, "B"', starts: [1], span: 1, sameRest: 0 },
    ],
    blocks: [{ id: "friday", type: "backup", start: "2028-03-03", end: "2028-03-03", replace: [] }],
    assignments: { "long_2028-02-27": "p2", "backup_2028-02-29": "p1", custom_friday: "p2" },
  };
  const cards = validate(plan);
  assert.equal(dailyCSV(plan, cards), [
    '"Date","Day","Primary","\'=Backup, ""B"""',
    '"2028-02-28","Mon","Lee, ""Jo""",""',
    '"2028-02-29","Tue","Lee, ""Jo""","Dr Stone"',
    '"2028-03-01","Wed","Lee, ""Jo""",""',
    '"2028-03-02","Thu","",""',
    '"2028-03-03","Fri","","Lee, ""Jo"""',
    "",
  ].join("\r\n"));
  assert.throws(() => dailyCSV({ ...plan, assignments: {} }, cards), /incomplete/);
});

test("daily CSV keeps calendar dates in order over a daylight saving boundary", () => {
  const plan = {
    ...sample(), start: "2027-03-13", end: "2027-03-15", minRest: 0,
    types: presets.week.types, providers: providers.map(p => ({ ...p, quotas: {} })),
    locks: {}, off: [], assignments: { "week_2027-03-08": "p1", "week_2027-03-15": "p2" },
  };
  assert.equal(dailyCSV(plan, validate(plan)), [
    '"Date","Day","Full week"',
    '"2027-03-13","Sat","Dr Stone"',
    '"2027-03-14","Sun","Dr Stone"',
    '"2027-03-15","Mon","Lee, ""Jo"""',
    "",
  ].join("\r\n"));
});

test("stats CSV preserves zero gaps, leaves absent metrics blank, and uses the pooled team mean", () => {
  const types = [{ id: "main", name: "Week, A" }, { id: "other", name: "Backup" }];
  const stats = {
    providers: [
      { name: "Dr Stone", cards: 3, nights: 9, requests: 3, met: 2, breaks: 2, average: 2.5,
        min: 0, max: 5, byType: { other: 1, main: 2 } },
      { name: 'Lee, "Jo"', cards: 2, nights: 2, requests: 1, met: 0, breaks: 1, average: 0,
        min: 0, max: 0, byType: { main: 0, other: 2 } },
      { name: "@Example", cards: 1, nights: 1, requests: 0, met: 0, breaks: 0, average: null,
        min: null, byType: { main: 0, other: 1 } },
    ],
    team: { cards: 6, nights: 12, requests: 4, met: 2, breaks: 3, average: 5 / 3,
      min: 0, max: 5, byType: { main: 2, other: 4 } },
  };
  assert.equal(statsCSV({ types }, stats), [
    '"Provider","Cards","Nights","Time off requests","Requests met","Percent met",' +
      '"Breaks","Average days off","Minimum days off","Maximum days off","Cards - Week, A","Cards - Backup"',
    '"Dr Stone","3","9","3","2","66.7%","2","2.50","0","5","2","1"',
    '"Lee, ""Jo""","2","2","1","0","0.0%","1","0.00","0","0","0","2"',
    '"\'@Example","1","1","0","0","","0","","","","0","1"',
    '"Team total","6","12","4","2","50.0%","3","1.67","0","5","2","4"',
    "",
  ].join("\r\n"));
});

test("iCalendar uses one event per card with exclusive DTEND across year and DST boundaries", () => {
  const rows = [card, { ...card, id: "sun", start: "2027-03-14", end: "2027-03-14" }];
  const ics = scheduleICS(rows);
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 2);
  assert.match(ics, /DTSTAMP:\d{8}T\d{6}Z\r\n/);
  assert.match(ics, /DTSTART;VALUE=DATE:20271229\r\nDTEND;VALUE=DATE:20280101\r\n/);
  assert.match(ics, /DTSTART;VALUE=DATE:20270314\r\nDTEND;VALUE=DATE:20270315\r\n/);
  assert.match(ics, /END:VCALENDAR\r\n$/);
  assert.throws(() => scheduleICS([{ ...card, start: "2028-01-01" }]));
});

test("iCalendar escapes user text and folds UTF-8 content at 75 octets", () => {
  const name = "李🌻".repeat(30);
  const ics = scheduleICS([{
    ...card, id: "x\nATTENDEE:test", type: "Call; A,B",
    provider: name + "\\C\r\nEND:VEVENT",
  }]);
  for (const line of ics.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75);
  const unfolded = ics.replaceAll("\r\n ", "");
  assert.ok(unfolded.includes("SUMMARY:Call\\; A\\,B — " + name + "\\\\C\\nEND:VEVENT\r\n"));
  assert.equal(unfolded.split("\r\nEND:VEVENT").length, 2);
  assert.ok(!unfolded.includes("\nATTENDEE:"));
});
