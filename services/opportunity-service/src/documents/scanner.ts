import { connect } from "net";

/**
 * Antivirus port (architecture.md §6, Decision D-148). A file is released only after a
 * `clean` verdict; anything else, including an unreachable scanner, leaves it in quarantine.
 */
export type ScanVerdict = { clean: true } | { clean: false };
export type DocumentScanner = { scan(bytes: Buffer): Promise<ScanVerdict> };

/** clamd `INSTREAM` over TCP: length-prefixed chunks, closed by a zero-length chunk. */
export function clamdScanner(host: string, port: number, timeoutMs = 60000): DocumentScanner {
  return {
    scan: (bytes) =>
      new Promise<ScanVerdict>((resolve, reject) => {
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
        socket.on("connect", () => {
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
        socket.on("data", (data) => chunks.push(typeof data === "string" ? Buffer.from(data) : data));
        socket.on("end", () =>
          finish(() => {
            const answer = Buffer.concat(chunks).toString("utf8").replace(/\0/g, "").trim();
            if (/^stream: OK$/.test(answer)) resolve({ clean: true });
            // The signature name is not kept: it is not needed and may echo file content.
            else if (/ FOUND$/.test(answer)) resolve({ clean: false });
            else reject(new Error("Antivirus scanner gave no verdict"));
          }),
        );
      }),
  };
}

let current: DocumentScanner | null | undefined;

/** `null` when no scanner is configured; documents then stay quarantined. */
export function documentScanner(): DocumentScanner | null {
  if (current === undefined) {
    const host = process.env.CLAMAV_HOST?.trim();
    const port = Number(process.env.CLAMAV_PORT || 3310);
    current = host && Number.isInteger(port) && port > 0 && port < 65536 ? clamdScanner(host, port) : null;
  }
  return current;
}

/** Test seam; `undefined` returns to the environment configuration. */
export function setDocumentScanner(next: DocumentScanner | null | undefined): void {
  current = next;
}
