import { connect, type Socket } from "net";
import { URL } from "url";

type Reply = string | null;

function encode(args: string[]): Buffer {
  const chunks: Buffer[] = [Buffer.from(`*${args.length}\r\n`)];
  for (const arg of args) {
    const value = Buffer.from(arg);
    chunks.push(Buffer.from(`$${value.length}\r\n`), value, Buffer.from("\r\n"));
  }
  return Buffer.concat(chunks);
}

function readReply(buffer: Buffer): { reply: Reply; rest: Buffer } | null {
  if (buffer.length < 1) return null;
  const kind = String.fromCharCode(buffer[0]);
  const lineEnd = buffer.indexOf("\r\n");
  if (lineEnd < 0) return null;
  const line = buffer.subarray(1, lineEnd).toString("utf8");
  if (kind === "+" || kind === ":") return { reply: line, rest: buffer.subarray(lineEnd + 2) };
  // A server that is starting or busy answers with an error too: that is an outage, not a refusal of the command.
  if (kind === "-") throw new Error(/^(LOADING|BUSY|TRYAGAIN|CLUSTERDOWN|MASTERDOWN)\b/.test(line) ? "redis not ready" : "redis command rejected");
  if (kind === "$") {
    const length = Number(line);
    if (length < 0) return { reply: null, rest: buffer.subarray(lineEnd + 2) };
    const start = lineEnd + 2;
    if (buffer.length < start + length + 2) return null;
    return {
      reply: buffer.subarray(start, start + length).toString("utf8"),
      rest: buffer.subarray(start + length + 2),
    };
  }
  throw new Error("redis reply type is unsupported");
}

function exchange(socket: Socket, args: string[], timeoutMs: number): Promise<Reply> {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    const timer = setTimeout(() => finish(new Error("redis timeout")), timeoutMs);
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      try {
        const parsed = readReply(buf);
        if (parsed) finish(null, parsed.reply);
      } catch (err) {
        finish(err as Error);
      }
    };
    const onError = (err: Error) => finish(err);
    const onClose = () => finish(new Error("redis connection closed"));
    function finish(err: Error | null, reply: Reply = null) {
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
      if (err) reject(err);
      else resolve(reply);
    }
    socket.on("data", onData);
    socket.on("error", onError);
    socket.on("close", onClose);
    socket.write(encode(args));
  });
}

/**
 * One short-lived Redis connection per command, the same approach identity-service uses.
 * Any failure throws; callers decide how to fail closed.
 */
export async function redisCommand(args: string[]): Promise<Reply> {
  const raw = process.env.REDIS_URL;
  if (!raw) throw new Error("REDIS_URL missing");
  const url = new URL(raw);
  const timeoutMs = Number(process.env.REDIS_TIMEOUT_MS || 2000);
  const socket = connect({ host: url.hostname, port: Number(url.port || 6379) });
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("redis connect timeout")), timeoutMs);
      socket.once("connect", () => {
        clearTimeout(timer);
        resolve();
      });
      socket.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    if (url.password) {
      const auth = await exchange(socket, ["AUTH", decodeURIComponent(url.password)], timeoutMs);
      if (auth !== "OK") throw new Error("redis auth rejected");
    }
    const db = url.pathname.replace("/", "");
    if (db) await exchange(socket, ["SELECT", db], timeoutMs);
    return await exchange(socket, args, timeoutMs);
  } finally {
    socket.destroy();
  }
}
