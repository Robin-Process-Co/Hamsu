// Disposable SMTP sink for synthetic sign-in tests: accepts mail, keeps only the last message in
// /tmp/sink-mail.txt inside its own container, and never relays anything.

const net = require("net");
const fs = require("fs");
let count = 0;
const server = net.createServer((socket) => {
  socket.on("error", () => {});
  socket.write("220 sink ESMTP\r\n");
  let mode = "cmd";
  let auth = null;
  let buf = "";
  socket.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    while (true) {
      if (mode === "data") {
        const end = buf.indexOf("\r\n.\r\n");
        if (end < 0) return;
        const data = buf.slice(0, end);
        buf = buf.slice(end + 5);
        fs.writeFileSync("/tmp/sink-mail.txt", data);
        count += 1;
        console.log("accepted", count, "bytes", data.length);
        socket.write("250 queued\r\n");
        mode = "cmd";
        continue;
      }
      const nl = buf.indexOf("\r\n");
      if (nl < 0) return;
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 2);
      const cmd = line.toUpperCase();
      if (cmd.startsWith("EHLO") || cmd.startsWith("HELO")) {
        auth = null;
        socket.write("250-sink\r\n250 AUTH LOGIN\r\n");
      } else if (cmd.startsWith("AUTH LOGIN")) {
        auth = "user";
        socket.write("334 VXNlcm5hbWU6\r\n");
      } else if (cmd.startsWith("AUTH PLAIN")) {
        auth = null;
        socket.write("235 ok\r\n");
      } else if (auth === "user") {
        auth = "pass";
        socket.write("334 UGFzc3dvcmQ6\r\n");
      } else if (auth === "pass") {
        auth = null;
        socket.write("235 ok\r\n");
      } else if (cmd === "DATA") {
        mode = "data";
        socket.write("354 go\r\n");
      } else if (cmd.startsWith("QUIT")) {
        socket.write("221 bye\r\n");
        socket.end();
      } else {
        socket.write("250 ok\r\n");
      }
    }
  });
});
server.on("error", (err) => {
  console.error("listen_error", err.code || "error");
  process.exit(1);
});
server.listen(25, "0.0.0.0");
