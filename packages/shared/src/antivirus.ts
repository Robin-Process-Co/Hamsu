import { connect } from "net";

/**
 * Antivirus port (architecture.md §6). One client for every service that accepts files. A file
 * is released only after a `clean` verdict; what happens otherwise is the calling service's rule.
 */
export type ScanVerdict = { clean: true } | { clean: false };
export type AntivirusScanner = { scan(bytes: Buffer): Promise<ScanVerdict> };

/** clamd `INSTREAM` over TCP: length-prefixed chunks, closed by a zero-length chunk. */
export function clamdScanner(host: string, port: number, timeoutMs = 60000): AntivirusScanner {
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
