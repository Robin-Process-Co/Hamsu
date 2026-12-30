import { connect, type Socket } from "net";

/**
 * Antivirus port (architecture.md §6). One client for every service that accepts files. A file
 * is released only after a `clean` verdict; what happens otherwise is the calling service's rule.
 */
export type ScanVerdict = { clean: true } | { clean: false };
export type AntivirusScanner = { scan(bytes: Buffer): Promise<ScanVerdict> };

/** One question to clamd over TCP; its whole answer, or an error that names no content. */
function ask(host: string, port: number, timeoutMs: number, send: (socket: Socket) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port });
    const chunks: Buffer[] = [];
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      fn();
    };
    socket.setTimeout(timeoutMs, () => finish(() => reject(new Error("Antivirus scan timed out"))));
    socket.on("error", () => finish(() => reject(new Error("Antivirus scanner is unreachable"))));
    socket.on("connect", () => send(socket));
    socket.on("data", (data) => chunks.push(typeof data === "string" ? Buffer.from(data) : data));
    socket.on("end", () => finish(() => resolve(Buffer.concat(chunks).toString("utf8").replace(/\0/g, "").trim())));
  });
}

export type ScannerHealth = { engine: string; signatureVersion: number | null; signaturesAt: Date | null };

/** The version of clamd and of its signatures. Both signature values are null while it has no dated set. */
export async function clamdHealth(host: string, port: number, timeoutMs = 5000): Promise<ScannerHealth> {
  const answer = await ask(host, port, timeoutMs, (socket) => socket.write("zVERSION\0"));
  // "ClamAV 1.5.5/27800/Tue Dec 29 08:26:41 2026", in the time zone of the scanner, which is UTC.
  const match = /^ClamAV ([\w.-]+)(?:\/(\d+)\/(.+))?$/.exec(answer);
  if (!match) throw new Error("Antivirus scanner gave no version");
  const at = match[3] ? new Date(`${match[3]} UTC`) : null;
  const dated = at !== null && !Number.isNaN(at.getTime());
  return { engine: match[1], signatureVersion: dated ? Number(match[2]) : null, signaturesAt: dated ? at : null };
}

export type ScannerSettings = { host: string; port: number; maxSignatureAgeHours: number };

/** The scanner a service is told to use, or `null`. The signature age has no default: without a decided age there is no scanner. */
export function scannerSettings(env: NodeJS.ProcessEnv = process.env): ScannerSettings | null {
  const host = env.CLAMAV_HOST?.trim() ?? "";
  const port = Number(env.CLAMAV_PORT?.trim() || 3310);
  const maxSignatureAgeHours = Number(env.CLAMAV_MAX_SIGNATURE_AGE_HOURS?.trim() || 0);
  return host && Number.isInteger(port) && port > 0 && port < 65536 && maxSignatureAgeHours > 0 ? { host, port, maxSignatureAgeHours } : null;
}

const outOfDate = (signaturesAt: Date | null, maxHours: number) => !signaturesAt || Date.now() - signaturesAt.getTime() > maxHours * 3_600_000;

export type ScannerReport = {
  condition: "not_configured" | "unreachable" | "outdated" | "ready";
  engine: string | null;
  signatureVersion: number | null;
  signaturesAt: Date | null;
  maxSignatureAgeHours: number | null;
};

/** The condition of the scanner for an operator, by the same rule that decides whether it may judge a file. */
export async function scannerReport(settings: ScannerSettings | null, timeoutMs = 5000): Promise<ScannerReport> {
  const unknown = { engine: null, signatureVersion: null, signaturesAt: null, maxSignatureAgeHours: settings?.maxSignatureAgeHours ?? null };
  if (!settings) return { condition: "not_configured", ...unknown };
  try {
    const health = await clamdHealth(settings.host, settings.port, timeoutMs);
    return { condition: outOfDate(health.signaturesAt, settings.maxSignatureAgeHours) ? "outdated" : "ready", ...unknown, ...health };
  } catch {
    return { condition: "unreachable", ...unknown };
  }
}

/**
 * clamd `INSTREAM` over TCP: length-prefixed chunks, closed by a zero-length chunk. With `maxSignatureAgeHours`
 * a scanner whose signatures are older, or have no date, gives no verdict: it would call new malware clean.
 */
export function clamdScanner(host: string, port: number, timeoutMs = 60000, maxSignatureAgeHours?: number): AntivirusScanner {
  return {
    async scan(bytes) {
      if (maxSignatureAgeHours !== undefined) {
        const { signaturesAt } = await clamdHealth(host, port, timeoutMs);
        if (outOfDate(signaturesAt, maxSignatureAgeHours)) throw new Error("Antivirus signatures are out of date");
      }
      const answer = await ask(host, port, timeoutMs, (socket) => {
        socket.write("zINSTREAM\0");
        for (let offset = 0; offset < bytes.length; offset += 65536) {
          const part = bytes.subarray(offset, offset + 65536);
          const size = Buffer.alloc(4);
          size.writeUInt32BE(part.length);
          socket.write(size);
          socket.write(part);
        }
        socket.write(Buffer.alloc(4));
      });
      if (/^stream: OK$/.test(answer)) return { clean: true };
      // The signature name is not kept: it is not needed and may echo file content.
      if (/ FOUND$/.test(answer)) return { clean: false };
      throw new Error("Antivirus scanner gave no verdict");
    },
  };
}
