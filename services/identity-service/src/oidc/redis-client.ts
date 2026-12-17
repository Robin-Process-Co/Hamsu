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

class RedisConnection {
  private buf = Buffer.alloc(0);
  private waiters: Array<(reply: Reply) => void> = [];
  private failures: Array<(err: Error) => void> = [];

  constructor(private readonly socket: Socket) {
    socket.on("data", (chunk) => {
      this.buf = Buffer.concat([this.buf, Buffer.from(chunk)]);
      this.drain();
    });
    socket.on("error", (err) => {
      while (this.failures.length) this.failures.shift()?.(err);
    });
  }

  command(args: string[]): Promise<Reply> {
    return new Promise((resolve, reject) => {
      this.waiters.push(resolve);
      this.failures.push(reject);
      this.socket.write(encode(args));
      this.drain();
    });
  }

  end(): void {
    this.socket.end();
  }

  private drain(): void {
    while (this.waiters.length) {
      const parsed = readReply(this.buf);
      if (!parsed) return;
      this.buf = Buffer.from(parsed.rest);
      this.failures.shift();
      this.waiters.shift()?.(parsed.reply);
    }
  }
}

function readReply(buffer: Buffer): { reply: Reply; rest: Buffer } | null {
  if (buffer.length < 1) return null;
  const kind = String.fromCharCode(buffer[0]);
  const lineEnd = buffer.indexOf("\r\n");
  if (lineEnd < 0) return null;
  const line = buffer.subarray(1, lineEnd).toString("utf8");
  if (kind === "+" || kind === ":") {
    return { reply: line, rest: buffer.subarray(lineEnd + 2) };
  }
  if (kind === "-") {
    throw new Error("redis command rejected");
  }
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

/** One short-lived connection. Redis holds only temporary OIDC state. */
export async function redisCommand(args: string[]): Promise<Reply> {
  const raw = process.env.REDIS_URL;
  if (!raw) throw new Error("REDIS_URL missing");
  const url = new URL(raw);
  const socket = connect({ host: url.hostname, port: Number(url.port || 6379) });
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", () => resolve());
    socket.once("error", reject);
  });
  const redis = new RedisConnection(socket);
  try {
    if (url.password) {
      const auth = await redis.command(["AUTH", decodeURIComponent(url.password)]);
      if (auth !== "OK") throw new Error("redis auth rejected");
    }
    const db = url.pathname.replace("/", "");
    if (db) await redis.command(["SELECT", db]);
    return await redis.command(args);
  } finally {
    redis.end();
  }
}

const CONSUME_SCRIPT = `
local value = redis.call('GET', KEYS[1])
if not value then return false end
redis.call('DEL', KEYS[1])
return value
`;

export async function redisConsume(key: string): Promise<string | null> {
  return redisCommand(["EVAL", CONSUME_SCRIPT, "1", key]);
}
