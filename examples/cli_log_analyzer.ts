import { fixedOffset, formatIso } from "vein:time";
import { gzipSync, gunzipSync, utf8Decode } from "vein:zlib";

class LogRecord {
  tsMs: number;
  level: string;
  status: number;
  latencyMs: number;
  redactedMsg: string;
  dupTag: boolean;
  tags: string[];

  constructor(
    tsMs: number,
    level: string,
    status: number,
    latencyMs: number,
    redactedMsg: string,
    dupTag: boolean,
    tags: string[],
  ) {
    this.tsMs = tsMs;
    this.level = level;
    this.status = status;
    this.latencyMs = latencyMs;
    this.redactedMsg = redactedMsg;
    this.dupTag = dupTag;
    this.tags = tags;
  }
}

class AnalyzerReport {
  tzOffsetSecs: number;
  totalLines: number;
  matchedLines: number;
  errorCount: number;
  dupTagCount: number;
  avgLatencyMs: number;
  firstIso: string;
  lastIso: string;
  gzipBytes: number;
  roundTripOk: boolean;
  entries: LogRecord[];

  constructor(
    tzOffsetSecs: number,
    totalLines: number,
    matchedLines: number,
    errorCount: number,
    dupTagCount: number,
    avgLatencyMs: number,
    firstIso: string,
    lastIso: string,
    gzipBytes: number,
    roundTripOk: boolean,
    entries: LogRecord[],
  ) {
    this.tzOffsetSecs = tzOffsetSecs;
    this.totalLines = totalLines;
    this.matchedLines = matchedLines;
    this.errorCount = errorCount;
    this.dupTagCount = dupTagCount;
    this.avgLatencyMs = avgLatencyMs;
    this.firstIso = firstIso;
    this.lastIso = lastIso;
    this.gzipBytes = gzipBytes;
    this.roundTripOk = roundTripOk;
    this.entries = entries;
  }
}

const SAMPLE_LOGS = [
  "1700000001000|INFO|ip=10.20.30.40 status=200 ms=12 region=us_east tag=ok_ok msg=boot😀ready",
  "1700000005500|WARN|ip=192.168.1.9 status=429 ms=88 region=eu_west tag=rate_limit msg=slow_peer",
  "1700000009250|ERROR|ip=172.16.0.5 status=503 ms=240 region=ap_south tag=retry_retry msg=upstream_down",
  "1700000014750|INFO|ip=10.20.30.41 status=201 ms=19 region=us_east tag=create_item msg=persisted",
].join("\n");

function parseArgs(argv: string[]): { tzOffset: number; filterPat: string } {
  let tzOffset = 28800;
  let filterPat = ".";
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--tz-offset" && i + 1 < argv.length) {
      tzOffset = Number(argv[i + 1]);
      i += 1;
    } else if (a === "--filter" && i + 1 < argv.length) {
      filterPat = argv[i + 1];
      i += 1;
    }
  }
  return { tzOffset, filterPat };
}

function analyzeLogs(raw: string, tzOffsetSecs: number, filterPat: string): AnalyzerReport {
  const filterRe = new RegExp(filterPat, "u");
  const statusRe = /status=(\d{3})(?=\s+ms=)/u;
  const msRe = /ms=(\d+)(?=\s+region=)/u;
  const dupTagRe = /\b([a-z]{2,})_\1\b/iu;
  const kvRe = /([a-z]+)=([^\s]+)/gu;
  const ipRe = /\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/gu;

  const lines = raw.split(/\r?\n/u);
  const entries: LogRecord[] = [];
  let errorCount = 0;
  let dupTagCount = 0;
  let latencySum = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!filterRe.test(line)) {
      continue;
    }
    const parts = line.split(/\|/u);
    if (parts.length < 3) {
      continue;
    }
    const tsMs = Number(parts[0]);
    const level = parts[1];
    const body = parts[2];

    const stM = statusRe.exec(body);
    const status = stM !== null ? Number(stM[1]) : 0;
    const msM = msRe.exec(body);
    const latencyMs = msM !== null ? Number(msM[1]) : 0;
    const dupTag = dupTagRe.test(body);

    const tags: string[] = [];
    for (const m of body.matchAll(kvRe)) {
      if (m[1] === "region" || m[1] === "tag") {
        tags.push(`${m[1]}:${m[2]}`);
      }
    }

    const redacted = body.replace(ipRe, (_full, a, _b, _c, d) => `${a}.x.x.${d}`);
    if (status >= 500 || level === "ERROR") {
      errorCount += 1;
    }
    if (dupTag) {
      dupTagCount += 1;
    }
    latencySum += latencyMs;
    entries.push(new LogRecord(tsMs, level, status, latencyMs, redacted, dupTag, tags));
  }

  const tz = fixedOffset(tzOffsetSecs, "LOCAL");
  const firstIso = entries.length > 0 ? formatIso(tz, entries[0].tsMs) : "";
  const lastIso = entries.length > 0 ? formatIso(tz, entries[entries.length - 1].tsMs) : "";
  const avgLatency = entries.length > 0 ? Math.round((latencySum / entries.length) * 100) / 100 : 0;

  const payloadJson = JSON.stringify(entries);
  const gz = gzipSync(payloadJson);
  const roundTrip = utf8Decode(gunzipSync(gz)) === payloadJson;

  return new AnalyzerReport(
    tzOffsetSecs,
    lines.length,
    entries.length,
    errorCount,
    dupTagCount,
    avgLatency,
    firstIso,
    lastIso,
    gz.length,
    roundTrip,
    entries,
  );
}

const cfg = parseArgs(process.argv);
const report = analyzeLogs(SAMPLE_LOGS, cfg.tzOffset, cfg.filterPat);
console.log(JSON.stringify(report));
